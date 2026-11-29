import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import express from 'express';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { BEYOND_FEATURES, readBeyondPolicy, beyondAccess, rolloutBucket } from '../server/beyond/policy.js';
import { applyBeyondMigrations, rollbackBeyondMigrations, beyondSchemaReady } from '../server/beyond/migrations.js';
import { createHubStore, validateLayout, HUB_LIMITS } from '../server/beyond/layouts.js';
import { registerBeyond } from '../server/beyond/routes.js';

function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE users(id INTEGER PRIMARY KEY,coins INTEGER NOT NULL DEFAULT 100);
    CREATE TABLE chats(id INTEGER PRIMARY KEY);
    CREATE TABLE chat_members(user_id INTEGER REFERENCES users(id),chat_id INTEGER REFERENCES chats(id),PRIMARY KEY(user_id,chat_id));
    CREATE TABLE media(name TEXT PRIMARY KEY);
    INSERT INTO users VALUES(1,980950),(2,7); INSERT INTO chats VALUES(1),(2);
    INSERT INTO chat_members VALUES(1,1),(2,2); INSERT INTO media VALUES('existing-user-file');`);
  return db;
}
const expectCode = (fn, code) => assert.throws(fn, e => e.code === code);
const input = store => ({ name: 'Моя раскладка', version: 0, layout: store.defaults() });

test('flags are closed by default; global switch, beta access and emergency stop dominate test/rollout grants', () => {
  const features = Object.fromEntries(Object.keys(BEYOND_FEATURES).map(k => [k, true]));
  const args = { userId: 1, betaAccess: true, features, policy: readBeyondPolicy({}) };
  assert.equal(beyondAccess('limo_hub_enabled', args), false);
  args.policy = readBeyondPolicy({ BEYOND_SCHEMA_ENABLED: '1', BEYOND_TEST_USER_IDS: '1,abc,-1,2.2,9007199254740992' });
  assert.deepEqual([...args.policy.userIds], [1]);
  assert.equal(beyondAccess('limo_hub_enabled', args), true);
  assert.equal(beyondAccess('limo_hub_enabled', { ...args, betaAccess: false }), false);
  assert.equal(beyondAccess('limo_hub_enabled', { ...args, features: {} }), false);
  assert.equal(beyondAccess('toString', args), false);
  assert.equal(beyondAccess('limo_hub_enabled', { ...args, policy: { ...args.policy, disabled: true } }), false);
  const policy = readBeyondPolicy({ BEYOND_SCHEMA_ENABLED: '1', BEYOND_ROLLOUT_PERCENT: '100' });
  assert.equal(beyondAccess('limo_dev_enabled', { ...args, policy, userId: 73 }), true);
  assert.equal(rolloutBucket(73), rolloutBucket(73));
  assert.equal(readBeyondPolicy({ BEYOND_ROLLOUT_PERCENT: 'NaN' }).percent, 0);
  assert.equal(beyondAccess('limo_hub_enabled', { ...args, userId: NaN }), false);
});

test('migration is idempotent and reversible without changing old balances/media; refuses data loss and drift', () => {
  const db = fixture();
  try {
    assert.equal(beyondSchemaReady(db), false);
    assert.deepEqual(applyBeyondMigrations(db), { applied: true, version: 2 });
    assert.deepEqual(applyBeyondMigrations(db), { applied: false, version: 2 });
    const store = createHubStore(db);
    store.save(1, 'home', input(store));
    assert.throws(() => rollbackBeyondMigrations(db), /beyond_rollback_has_data/);
    assert.equal(store.list(1).length, 1);
    store.remove(1, 'home', 1);
    assert.equal(rollbackBeyondMigrations(db).rolledBack, true);
    assert.equal(db.prepare('SELECT coins FROM users WHERE id=1').get().coins, 980950);
    assert.equal(db.prepare('SELECT count(*) n FROM media').get().n, 1);
    applyBeyondMigrations(db);
    db.prepare("UPDATE beyond_migrations SET checksum='changed'").run();
    assert.throws(() => applyBeyondMigrations(db), /beyond_migration_mismatch/);
    assert.throws(() => rollbackBeyondMigrations(db), /beyond_migration_mismatch/);
  } finally { db.close(); }
});

test('layout isolation, conflict prevention, schema validation and operational limits', () => {
  const db = fixture(); applyBeyondMigrations(db); const store = createHubStore(db, () => 1000);
  try {
    const saved = store.save(1, 'home', input(store));
    assert.equal(saved.version, 1); assert.equal(saved.updatedAt, 1000);
    assert.equal(store.get(2, 'home'), null); assert.deepEqual(store.list(2), []);
    const conflict = () => store.save(1, 'home', input(store));
    expectCode(conflict, 'hub_conflict'); assert.equal(store.get(1, 'home').version, 1);
    store.save(2, 'home', { ...input(store), name: 'Other account' });
    assert.equal(store.get(1, 'home').name, 'Моя раскладка');
    expectCode(() => store.remove(1, 'home', 0), 'hub_conflict');
    for (const type of ['__proto__', 'constructor', 'missing', ['messages']]) expectCode(() => validateLayout({ widgets: [{ id: 'x', type, width: 1, height: 1, settings: {} }] }), 'hub_bad_widget');
    expectCode(() => store.save(1, 'bad', { ...input(store), version: Number.MAX_SAFE_INTEGER }), 'hub_bad_version');
    const bad = input(store); bad.layout.widgets[0].settings = { limit: 500 }; expectCode(() => store.save(1, 'bad', bad), 'hub_bad_setting');
    const duplicate = input(store); duplicate.layout.widgets.push(duplicate.layout.widgets[0]); expectCode(() => store.save(1, 'bad', duplicate), 'hub_bad_widget');
    const privateNote = { name: 'Secret', version: 0, layout: { widgets: [{ id: 'note', type: 'notes', width: 1, height: 1, settings: { chatId: 2 } }] } };
    expectCode(() => store.save(1, 'bad', privateNote), 'hub_chat_unavailable');
    assert.equal(store.get(1, 'bad'), null);
    for (let i = 1; i < HUB_LIMITS.layouts; i++) store.save(1, `layout-${i}`, input(store));
    expectCode(() => store.save(1, 'overflow', input(store)), 'hub_layout_limit');
    store.save(1, 'home', { ...input(store), version: 1 }); // edits remain possible at limit
  } finally { db.close(); }
});

test('preferences are account-scoped, default to old chats, reject foreign layouts/chats, and use CAS', () => {
  const db = fixture(); applyBeyondMigrations(db); const store = createHubStore(db);
  try {
    assert.deepEqual(store.preferences(1), { startScreen: 'chats', activeLayout: null, lastChatId: null, version: 0 });
    store.save(1, 'home', input(store));
    const prefs = { startScreen: 'hub', activeLayout: 'home', lastChatId: 1, version: 0 };
    assert.equal(store.savePreferences(1, prefs).version, 1);
    expectCode(() => store.savePreferences(1, prefs), 'hub_conflict');
    expectCode(() => store.savePreferences(2, prefs), 'hub_not_found');
    expectCode(() => store.savePreferences(1, { ...prefs, version: 1, lastChatId: 2 }), 'hub_chat_unavailable');
    expectCode(() => store.savePreferences(1, { ...prefs, version: 1, startScreen: 'last_space' }), 'hub_bad_preferences');
    expectCode(() => store.remove(1, 'home', 1), 'hub_layout_active');
    db.exec('DELETE FROM chat_members WHERE user_id=1');
    assert.equal(store.preferences(1).lastChatId, null);
    assert.equal(store.preferences(2).startScreen, 'chats');
    store.savePreferences(1, { startScreen: 'chats', activeLayout: null, lastChatId: null, version: 1 });
    store.remove(1, 'home', 1);
    assert.throws(() => rollbackBeyondMigrations(db), /beyond_rollback_has_data/);
    db.exec('DELETE FROM beyond_hub_preferences');
    rollbackBeyondMigrations(db);
  } finally { db.close(); }
});

test('HTTP routes gate every request, isolate conflicts/events, and announce missing UI/modules honestly', async () => {
  const db = fixture(); applyBeyondMigrations(db);
  const features = { limo_hub_enabled: true }, events = [];
  let beta = true, familyPaused = false;
  const policy = readBeyondPolicy({ BEYOND_SCHEMA_ENABLED: '1', BEYOND_TEST_USER_IDS: '1,2' });
  const app = express(); app.use(express.json());
  app.use((req, res, next) => {
    if (!['1', '2'].includes(req.headers['x-test-user'])) return res.status(401).json({ error: 'unauthorized' });
    req.user = { id: Number(req.headers['x-test-user']) }; req.session = { id: 1 };
    if (familyPaused) return res.status(403).json({ error: 'family_restricted' });
    next();
  });
  registerBeyond(app, { db, policy, platform: () => ({ features }), betaGrant: () => beta, emitToUser: (...args) => events.push(args) });
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  const request = async (method, url, body, uid = '1') => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers: { 'x-test-user': uid, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: res.status, body: await res.json(), cache: res.headers.get('cache-control') };
  };
  try {
    const status = await request('GET', '/beyond/status');
    assert.equal(status.body.modules.hub.interfaceAvailable, false);
    assert.equal(status.body.modules.translate.available, false); assert.equal(status.cache, 'no-store');
    assert.equal((await request('GET', '/beyond/hub/layouts', undefined, '')).status, 401);
    const body = { name: 'Home', version: 0, layout: createHubStore(db).defaults() };
    assert.equal((await request('PUT', '/beyond/hub/layouts/home', body)).status, 200);
    assert.equal((await request('PUT', '/beyond/hub/layouts/home', body)).status, 409);
    assert.equal((await request('GET', '/beyond/hub/layouts', undefined, '2')).body.layouts.length, 0);
    assert.deepEqual(events, [[1, 'hub:changed', { scope: 'settings' }]]);
    for (const [method, url, body] of [['GET', '/beyond/hub/layouts'], ['PUT', '/beyond/hub/layouts/home', {}], ['DELETE', '/beyond/hub/layouts/home', { version: 1 }], ['GET', '/beyond/hub/preferences'], ['PUT', '/beyond/hub/preferences', {}]]) {
      features.limo_hub_enabled = false; assert.equal((await request(method, url, body)).status, 403);
      features.limo_hub_enabled = true;
    }
    beta = false; assert.equal((await request('GET', '/beyond/hub/layouts')).status, 403); beta = true;
    familyPaused = true; assert.equal((await request('GET', '/beyond/hub/layouts')).body.error, 'family_restricted'); familyPaused = false;
    assert.equal((await request('GET', '/beyond/hub/layouts')).body.layouts.length, 1);
  } finally { await new Promise(resolve => server.close(resolve)); db.close(); }
});


test('layouts survive reopening the file and a stale second device cannot overwrite them', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'limo-hub-persistence-'));
  const filename = path.join(directory, 'test.db');
  let first, second;
  try {
    first = new DatabaseSync(filename);
    first.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; CREATE TABLE users(id INTEGER PRIMARY KEY); CREATE TABLE chats(id INTEGER PRIMARY KEY); CREATE TABLE chat_members(user_id INTEGER,chat_id INTEGER); INSERT INTO users VALUES(1);');
    applyBeyondMigrations(first);
    const a = createHubStore(first); a.save(1, 'home', input(a));
    second = new DatabaseSync(filename); second.exec('PRAGMA foreign_keys=ON;');
    const b = createHubStore(second), stale = b.get(1, 'home');
    a.save(1, 'home', { ...input(a), version: 1, name: 'New device edit' });
    expectCode(() => b.save(1, 'home', { name: stale.name, layout: stale.layout, version: stale.version }), 'hub_conflict');
    first.close(); first = null; second.close(); second = new DatabaseSync(filename);
    assert.equal(createHubStore(second).get(1, 'home').name, 'New device edit');
    assert.equal(createHubStore(second).get(1, 'home').version, 2);
    assert.equal(beyondSchemaReady(second), true);
  } finally { first?.close(); second?.close(); rmSync(directory, { recursive: true, force: true }); }
});

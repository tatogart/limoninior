import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('upload cleanup only removes stale temporary upload fragments', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'limo-cleanup-'));
  process.env.DATA_DIR = root;
  const { db } = await import('../server/db.js');
  const { cleanTemporaryUploads } = await import('../server/housekeeping.js');
  try {
    const tmp = path.join(root, 'tmp');
    fs.mkdirSync(tmp);
    const stale = path.join(tmp, 'a'.repeat(32));
    const current = path.join(tmp, 'b'.repeat(32));
    const media = path.join(root, 'media', 'c'.repeat(32));
    const unknown = path.join(tmp, 'draft.tmp');
    const alias = path.join(tmp, 'd'.repeat(32));
    const linked = path.join(tmp, 'e'.repeat(32));
    for (const file of [stale, current, media, unknown]) fs.writeFileSync(file, 'data');
    fs.symlinkSync(media, alias);
    fs.linkSync(media, linked);
    const old = new Date(Date.now() - 48 * 3600000);
    for (const file of [stale, media, unknown]) fs.utimesSync(file, old, old);
    assert.deepEqual(cleanTemporaryUploads({ dryRun: true }), { removed: 1, bytes: 4 });
    assert.ok(fs.existsSync(stale));
    assert.deepEqual(cleanTemporaryUploads(), { removed: 1, bytes: 4 });
    assert.equal(fs.existsSync(stale), false);
    for (const file of [current, media, unknown, alias, linked]) assert.equal(fs.readFileSync(file, 'utf8'), 'data');
    assert.deepEqual(cleanTemporaryUploads(), { removed: 0, bytes: 0 });
  } finally {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

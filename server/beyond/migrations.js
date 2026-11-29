import { createHash } from 'node:crypto';

const up = `
CREATE TABLE beyond_hub_layouts (
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 id TEXT NOT NULL,
 name TEXT NOT NULL,
 layout TEXT NOT NULL,
 version INTEGER NOT NULL CHECK(version > 0),
 updated_at INTEGER NOT NULL,
 PRIMARY KEY(user_id,id)
) WITHOUT ROWID;
CREATE INDEX beyond_hub_layouts_recent ON beyond_hub_layouts(user_id,updated_at DESC);
CREATE TABLE beyond_hub_preferences (
 user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 start_screen TEXT NOT NULL DEFAULT 'chats' CHECK(start_screen IN ('chats','hub','last_chat')),
 active_layout TEXT,
 last_chat_id INTEGER REFERENCES chats(id) ON DELETE SET NULL,
 version INTEGER NOT NULL CHECK(version > 0),
 updated_at INTEGER NOT NULL,
 FOREIGN KEY(user_id,active_layout) REFERENCES beyond_hub_layouts(user_id,id)
);
`;
const checksum = createHash('sha256').update(up).digest('hex');
export const BEYOND_MIGRATION = Object.freeze({ version: 1, checksum });

function transaction(db, callback) {
  db.exec('BEGIN IMMEDIATE');
  try { const result = callback(); db.exec('COMMIT'); return result; }
  catch (error) { db.exec('ROLLBACK'); throw error; }
}
function ledger(db) {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='beyond_migrations'").get();
}
function verify(db) {
  if (!ledger(db)) return false;
  const rows = db.prepare('SELECT version,checksum FROM beyond_migrations ORDER BY version').all();
  if (rows.some(r => r.version !== 1 || r.checksum !== checksum)) throw new Error('beyond_migration_mismatch');
  return rows.length === 1;
}
export function beyondSchemaReady(db) { return verify(db); }
export function applyBeyondMigrations(db) {
  return transaction(db, () => {
    if (verify(db)) return { applied: false, version: 1 };
    db.exec('CREATE TABLE IF NOT EXISTS beyond_migrations(version INTEGER PRIMARY KEY,checksum TEXT NOT NULL,applied_at INTEGER NOT NULL)');
    db.exec(up);
    db.prepare('INSERT INTO beyond_migrations VALUES(?,?,?)').run(1, checksum, Date.now());
    return { applied: true, version: 1 };
  });
}
// Data-preserving rollback: nonempty schemas must be retained and disabled, never silently dropped.
export function rollbackBeyondMigrations(db) {
  return transaction(db, () => {
    if (!verify(db)) return { rolledBack: false };
    for (const table of ['beyond_hub_layouts', 'beyond_hub_preferences']) {
      if (db.prepare(`SELECT 1 FROM ${table} LIMIT 1`).get()) throw new Error('beyond_rollback_has_data');
    }
    db.exec('DROP TABLE beyond_hub_preferences; DROP TABLE beyond_hub_layouts; DROP TABLE beyond_migrations;');
    return { rolledBack: true };
  });
}

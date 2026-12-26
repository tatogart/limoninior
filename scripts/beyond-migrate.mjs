import path from 'node:path';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { applyBeyondMigrations, rollbackBeyondMigrations, beyondSchemaReady } from '../server/beyond/migrations.js';

const [action, filename] = process.argv.slice(2);
if (!['status', 'up', 'down'].includes(action) || !filename || !path.isAbsolute(filename) || !fs.statSync(filename, { throwIfNoEntry: false })?.isFile()) {
  console.error('Usage: node scripts/beyond-migrate.mjs status|up|down /absolute/path/to/existing-test-copy.db');
  process.exitCode = 1;
} else {
  const db = new DatabaseSync(filename, { readOnly: action === 'status' });
  try {
    db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
    const result = action === 'up' ? applyBeyondMigrations(db) : action === 'down' ? rollbackBeyondMigrations(db) : { ready: beyondSchemaReady(db) };
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error(error.message); process.exitCode = 1;
  } finally { db.close(); }
}

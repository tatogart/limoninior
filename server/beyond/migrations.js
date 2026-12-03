import { TRANSLATE_SCHEMA } from './translate-schema.js';
import { DEV_SCHEMA,DEV_SDK_SCHEMA } from './dev-schema.js';
import { CLOUD_SCHEMA } from './cloud-schema.js';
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
const translateChecksum=createHash('sha256').update(TRANSLATE_SCHEMA).digest('hex');
const devChecksum=createHash('sha256').update(DEV_SCHEMA+DEV_SDK_SCHEMA).digest('hex');
const cloudChecksum=createHash('sha256').update(CLOUD_SCHEMA).digest('hex');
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
  if (!ledger(db)) return 0;
  const rows=db.prepare('SELECT version,checksum FROM beyond_migrations ORDER BY version').all();
  const checksums=[checksum,cloudChecksum,devChecksum,translateChecksum];
  if(rows.some((r,i)=>r.version!==i+1||r.checksum!==checksums[i]))throw new Error('beyond_migration_mismatch');
  return rows.length;
}
export function beyondSchemaReady(db,required=1){return verify(db)>=required;}
export function applyBeyondMigrations(db){
 return transaction(db,()=>{
  const current=verify(db);
  if(current===4)return {applied:false,version:4};
  db.exec('CREATE TABLE IF NOT EXISTS beyond_migrations(version INTEGER PRIMARY KEY,checksum TEXT NOT NULL,applied_at INTEGER NOT NULL)');
  for(const [index,sql] of [up,CLOUD_SCHEMA,DEV_SCHEMA+DEV_SDK_SCHEMA,TRANSLATE_SCHEMA].entries())if(index>=current){
   db.exec(sql);db.prepare('INSERT INTO beyond_migrations VALUES(?,?,?)').run(index+1,[checksum,cloudChecksum,devChecksum,translateChecksum][index],Date.now());
  }
  return {applied:true,version:4};
 });
}
// Data-preserving rollback: nonempty schemas must be retained and disabled, never silently dropped.
export function rollbackBeyondMigrations(db) {
  return transaction(db, () => {
    if (!verify(db)) return { rolledBack: false };
    for (const table of ['beyond_hub_layouts', 'beyond_hub_preferences',...(verify(db)>=2?['beyond_cloud_files','beyond_cloud_objects','beyond_cloud_audit']:[]),...(verify(db)>=3?['beyond_dev_projects']:[]),...(verify(db)>=4?['beyond_translate_settings','beyond_translate_chats','beyond_translate_cache']:[])]) {
      if (db.prepare(`SELECT 1 FROM ${table} LIMIT 1`).get()) throw new Error('beyond_rollback_has_data');
    }
    if(verify(db)>=4)db.exec('DROP TABLE beyond_translate_cache; DROP TABLE beyond_translate_chats; DROP TABLE beyond_translate_settings;');
    if(verify(db)>=3)db.exec('DROP TABLE beyond_dev_settings; DROP TABLE beyond_dev_sessions; DROP TABLE beyond_dev_consents; DROP TABLE beyond_dev_deliveries; DROP TABLE beyond_dev_webhooks; DROP TABLE beyond_dev_reviews; DROP TABLE beyond_dev_versions; DROP TABLE beyond_dev_metrics; DROP TABLE beyond_dev_keys; DROP TABLE beyond_dev_projects;');
    if(verify(db)>=2)db.exec('DROP TABLE beyond_cloud_grants; DROP TABLE beyond_cloud_versions; DROP TABLE beyond_cloud_audit; DROP TABLE beyond_cloud_files; DROP TABLE beyond_cloud_objects;');
    db.exec('DROP TABLE beyond_hub_preferences; DROP TABLE beyond_hub_layouts; DROP TABLE beyond_migrations;');
    return { rolledBack: true };
  });
}

export const TRANSLATE_SCHEMA=`
CREATE TABLE beyond_translate_settings(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,target TEXT NOT NULL DEFAULT 'en',excluded TEXT NOT NULL DEFAULT '[]',auto_direct INTEGER NOT NULL DEFAULT 0,auto_groups INTEGER NOT NULL DEFAULT 0,auto_channels INTEGER NOT NULL DEFAULT 0,provider_id TEXT NOT NULL DEFAULT '',consent_at INTEGER,revision INTEGER NOT NULL DEFAULT 1);
CREATE TABLE beyond_translate_chats(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,auto INTEGER,target TEXT,revision INTEGER NOT NULL DEFAULT 1,PRIMARY KEY(user_id,chat_id));
CREATE TABLE beyond_translate_cache(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,target TEXT NOT NULL,source_hash TEXT NOT NULL,provider_id TEXT NOT NULL,translated TEXT NOT NULL,source_lang TEXT NOT NULL,expires_at INTEGER NOT NULL,created_at INTEGER NOT NULL,PRIMARY KEY(user_id,message_id,target,source_hash,provider_id));
CREATE INDEX beyond_translate_cache_expiry ON beyond_translate_cache(user_id,created_at);
`;

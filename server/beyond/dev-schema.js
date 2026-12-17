export const DEV_SCHEMA=`
CREATE TABLE beyond_dev_projects(
 id TEXT PRIMARY KEY,owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 bot_id INTEGER UNIQUE REFERENCES bots(user_id) ON DELETE SET NULL,
 kind TEXT NOT NULL CHECK(kind IN ('bot','miniapp','integration')),name TEXT NOT NULL,description TEXT NOT NULL DEFAULT '',
 url TEXT NOT NULL DEFAULT '',origins TEXT NOT NULL DEFAULT '[]',scopes TEXT NOT NULL DEFAULT '[]',
 status TEXT NOT NULL DEFAULT 'draft',rejection TEXT NOT NULL DEFAULT '',revision INTEGER NOT NULL DEFAULT 1,
 created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
CREATE INDEX beyond_dev_owner ON beyond_dev_projects(owner_id,updated_at DESC);
CREATE TABLE beyond_dev_keys(
 id TEXT PRIMARY KEY,project_id TEXT NOT NULL REFERENCES beyond_dev_projects(id) ON DELETE CASCADE,
 hash TEXT NOT NULL UNIQUE,label TEXT NOT NULL,scopes TEXT NOT NULL,created_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,last_used INTEGER,revoked_at INTEGER);
CREATE TABLE beyond_dev_metrics(
 project_id TEXT NOT NULL REFERENCES beyond_dev_projects(id) ON DELETE CASCADE,day TEXT NOT NULL,
 requests INTEGER NOT NULL DEFAULT 0,errors INTEGER NOT NULL DEFAULT 0,limited INTEGER NOT NULL DEFAULT 0,total_ms REAL NOT NULL DEFAULT 0,
 PRIMARY KEY(project_id,day));
CREATE TABLE beyond_dev_versions(
 id TEXT PRIMARY KEY,project_id TEXT NOT NULL REFERENCES beyond_dev_projects(id) ON DELETE CASCADE,
 version TEXT NOT NULL,url TEXT NOT NULL,notes TEXT NOT NULL,created_at INTEGER NOT NULL,UNIQUE(project_id,version));
CREATE TABLE beyond_dev_webhooks(
 id TEXT PRIMARY KEY,project_id TEXT NOT NULL UNIQUE REFERENCES beyond_dev_projects(id) ON DELETE CASCADE,
 url TEXT NOT NULL,secret TEXT NOT NULL,events TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL);
CREATE TABLE beyond_dev_deliveries(
 id TEXT PRIMARY KEY,webhook_id TEXT NOT NULL REFERENCES beyond_dev_webhooks(id) ON DELETE CASCADE,
 bot_id INTEGER REFERENCES bots(user_id) ON DELETE CASCADE,chat_id INTEGER REFERENCES chats(id) ON DELETE CASCADE,
 payload TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',attempts INTEGER NOT NULL DEFAULT 0,next_at INTEGER NOT NULL,
 response_status INTEGER,error TEXT NOT NULL DEFAULT '',created_at INTEGER NOT NULL);
CREATE INDEX beyond_dev_delivery_queue ON beyond_dev_deliveries(status,next_at);
CREATE TABLE beyond_dev_reviews(
 id INTEGER PRIMARY KEY,project_id TEXT NOT NULL REFERENCES beyond_dev_projects(id) ON DELETE CASCADE,
 actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,status TEXT NOT NULL,reason TEXT NOT NULL,created_at INTEGER NOT NULL);
`;
export const DEV_SDK_SCHEMA=`
CREATE TABLE beyond_dev_consents(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,project_id TEXT NOT NULL REFERENCES beyond_dev_projects(id) ON DELETE CASCADE,scopes TEXT NOT NULL,revision INTEGER NOT NULL,created_at INTEGER NOT NULL,PRIMARY KEY(user_id,project_id));
CREATE TABLE beyond_dev_sessions(hash TEXT PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,project_id TEXT NOT NULL REFERENCES beyond_dev_projects(id) ON DELETE CASCADE,scopes TEXT NOT NULL,revision INTEGER NOT NULL,expires_at INTEGER NOT NULL,parent_session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE);
CREATE INDEX beyond_dev_sessions_expiry ON beyond_dev_sessions(expires_at);
CREATE TABLE beyond_dev_settings(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,project_id TEXT NOT NULL REFERENCES beyond_dev_projects(id) ON DELETE CASCADE,key TEXT NOT NULL,value TEXT NOT NULL,version INTEGER NOT NULL DEFAULT 1,PRIMARY KEY(user_id,project_id,key));
`;

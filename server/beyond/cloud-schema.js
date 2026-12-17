export const CLOUD_SCHEMA=`
CREATE TABLE beyond_cloud_objects(
 id TEXT PRIMARY KEY,backend TEXT NOT NULL CHECK(backend IN ('cloud','media')),filename TEXT NOT NULL,
 mime TEXT NOT NULL,size INTEGER NOT NULL CHECK(size>=0),created_at INTEGER NOT NULL,UNIQUE(backend,filename));
CREATE TABLE beyond_cloud_files(
 id TEXT PRIMARY KEY,owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 parent_id TEXT REFERENCES beyond_cloud_files(id),name TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('file','folder')),
 object_id TEXT REFERENCES beyond_cloud_objects(id),favorite INTEGER NOT NULL DEFAULT 0,
 source_message_id INTEGER REFERENCES messages(id) ON DELETE SET NULL,
 deleted_at INTEGER,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,revision INTEGER NOT NULL DEFAULT 1);
CREATE INDEX beyond_cloud_owner ON beyond_cloud_files(owner_id,parent_id,deleted_at,updated_at DESC);
CREATE INDEX beyond_cloud_object_refs ON beyond_cloud_files(object_id);
CREATE TABLE beyond_cloud_versions(
 file_id TEXT NOT NULL REFERENCES beyond_cloud_files(id) ON DELETE CASCADE,version INTEGER NOT NULL,
 object_id TEXT NOT NULL REFERENCES beyond_cloud_objects(id),created_at INTEGER NOT NULL,PRIMARY KEY(file_id,version));
CREATE INDEX beyond_cloud_version_refs ON beyond_cloud_versions(object_id);
CREATE TABLE beyond_cloud_grants(
 id TEXT PRIMARY KEY,file_id TEXT NOT NULL REFERENCES beyond_cloud_files(id) ON DELETE CASCADE,
 user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,chat_id INTEGER REFERENCES chats(id) ON DELETE CASCADE,
 role TEXT NOT NULL CHECK(role IN ('read','write')),expires_at INTEGER,
 CHECK((user_id IS NULL)<>(chat_id IS NULL)));
CREATE INDEX beyond_cloud_grants_file ON beyond_cloud_grants(file_id);
CREATE TABLE beyond_cloud_audit(
 id INTEGER PRIMARY KEY,owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,file_id TEXT,action TEXT NOT NULL,created_at INTEGER NOT NULL);
`;

export const memoryTables=['memory_runtime_registry','memory_settings','memory_jobs','memory_source_map','memory_write_records','memory_recall_logs','memory_clearance','memory_intents'];
const role="role_id TEXT NOT NULL REFERENCES memory_runtime_registry(role_id)";
export const memorySchema=`
CREATE TABLE IF NOT EXISTS memory_runtime_registry(
  role_id TEXT PRIMARY KEY, kind TEXT NOT NULL DEFAULT 'char' CHECK(kind='char'),
  space TEXT NOT NULL UNIQUE, archived INTEGER NOT NULL DEFAULT 0, FOREIGN KEY(kind,role_id) REFERENCES profiles(kind,id)
) STRICT;
CREATE TABLE IF NOT EXISTS memory_clearance(
  ${role}, bucket TEXT NOT NULL, digest TEXT NOT NULL, decision TEXT NOT NULL CHECK(decision IN ('local','native','excluded')),
  PRIMARY KEY(role_id,bucket)
) STRICT;
CREATE TABLE IF NOT EXISTS memory_intents(
  ${role}, fingerprint TEXT NOT NULL, nonce TEXT NOT NULL UNIQUE, PRIMARY KEY(role_id,fingerprint)
) STRICT;
CREATE TABLE IF NOT EXISTS memory_settings(
  ${role} PRIMARY KEY, value TEXT NOT NULL CHECK(json_valid(value))
) STRICT;
CREATE TABLE IF NOT EXISTS memory_jobs(
  ${role}, id TEXT NOT NULL, mode TEXT NOT NULL, state TEXT NOT NULL,
  created INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, retry_at INTEGER NOT NULL DEFAULT 0, candidates TEXT, PRIMARY KEY(role_id,id)
) STRICT;
CREATE TABLE IF NOT EXISTS memory_source_map(
  ${role}, job TEXT NOT NULL, message TEXT NOT NULL, revision INTEGER NOT NULL,
  PRIMARY KEY(role_id,job,message), FOREIGN KEY(role_id,job) REFERENCES memory_jobs(role_id,id),
  FOREIGN KEY(role_id,message) REFERENCES messages(role_id,id)
) STRICT;
CREATE INDEX IF NOT EXISTS memory_message_source ON memory_source_map(role_id,message);
CREATE TABLE IF NOT EXISTS memory_write_records(
  ${role}, job TEXT NOT NULL, fingerprint TEXT NOT NULL, bucket TEXT NOT NULL, sources TEXT NOT NULL CHECK(json_valid(sources)),
  PRIMARY KEY(role_id,job,fingerprint), FOREIGN KEY(role_id,job) REFERENCES memory_jobs(role_id,id)
) STRICT;
CREATE INDEX IF NOT EXISTS memory_duplicate ON memory_write_records(role_id,fingerprint);
CREATE INDEX IF NOT EXISTS memory_receipt ON memory_write_records(role_id,bucket);
CREATE TABLE IF NOT EXISTS memory_recall_logs(
  ${role}, attempt TEXT NOT NULL, turn TEXT NOT NULL, message TEXT NOT NULL, created INTEGER NOT NULL,
  injected TEXT NOT NULL, tokens INTEGER NOT NULL, PRIMARY KEY(role_id,attempt),
  FOREIGN KEY(role_id,message) REFERENCES messages(role_id,id)
) STRICT;`;

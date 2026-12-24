export const memoryTables=['memory_runtime_registry','memory_settings','memory_jobs','memory_source_map','memory_write_records','memory_recall_logs','memory_clearance','memory_intents',
  'memory_facts','memory_edges','memory_versions','memory_stages','memory_concerns','memory_visible_sources',
  'memory_catalog','memory_materials','memory_rebuilds','memory_transfers'];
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
CREATE TABLE IF NOT EXISTS memory_catalog(
  ${role}, bucket TEXT NOT NULL, folder TEXT NOT NULL, tags TEXT NOT NULL CHECK(json_valid(tags)),
  locked INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(role_id,bucket)
) STRICT;
CREATE TABLE IF NOT EXISTS memory_materials(
  ${role}, id TEXT NOT NULL, kind TEXT NOT NULL, value TEXT NOT NULL CHECK(json_valid(value)),
  PRIMARY KEY(role_id,id)
) STRICT;
CREATE TABLE IF NOT EXISTS memory_rebuilds(
  ${role}, id TEXT NOT NULL, created INTEGER NOT NULL, plan TEXT NOT NULL CHECK(json_valid(plan)),
  PRIMARY KEY(role_id,id)
) STRICT;
CREATE TABLE IF NOT EXISTS memory_transfers(
  ${role}, id TEXT NOT NULL, created INTEGER NOT NULL, manifest TEXT NOT NULL CHECK(json_valid(manifest)),
  PRIMARY KEY(role_id,id)
) STRICT;
CREATE TABLE IF NOT EXISTS memory_facts(
  ${role}, bucket TEXT NOT NULL, digest TEXT NOT NULL, details TEXT NOT NULL CHECK(json_valid(details)),
  origin TEXT NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY(role_id,bucket)
) STRICT;
CREATE TABLE IF NOT EXISTS memory_edges(
  ${role}, id TEXT NOT NULL, source TEXT NOT NULL, target TEXT NOT NULL, type TEXT NOT NULL,
  weight REAL NOT NULL CHECK(weight BETWEEN 0 AND 1), description TEXT NOT NULL,
  source_digest TEXT NOT NULL, target_digest TEXT NOT NULL, origin TEXT NOT NULL, created INTEGER NOT NULL,
  PRIMARY KEY(role_id,id), UNIQUE(role_id,source,target,type), CHECK(source<>target)
) STRICT;
CREATE INDEX IF NOT EXISTS memory_edge_target ON memory_edges(role_id,target,type);
CREATE TABLE IF NOT EXISTS memory_versions(
  ${role}, bucket TEXT NOT NULL, id TEXT NOT NULL, previous TEXT NOT NULL CHECK(json_valid(previous)),
  origin TEXT NOT NULL, changed INTEGER NOT NULL, PRIMARY KEY(role_id,bucket,id)
) STRICT;
CREATE TABLE IF NOT EXISTS memory_stages(
  ${role} PRIMARY KEY, value TEXT NOT NULL CHECK(json_valid(value))
) STRICT;
CREATE TABLE IF NOT EXISTS memory_visible_sources(
  ${role}, bucket TEXT NOT NULL, digest TEXT NOT NULL, PRIMARY KEY(role_id,bucket)
) STRICT;
CREATE TABLE IF NOT EXISTS memory_concerns(
  ${role}, topic TEXT NOT NULL, attempt TEXT NOT NULL, turn TEXT NOT NULL, offered INTEGER NOT NULL, asked INTEGER,
  PRIMARY KEY(role_id,topic)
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

// Only the live writer installs this connection-local trigger. Its changes
// are journaled as data, so replay must not apply the transition a second time.
export const maintainEvidence=`
CREATE TEMP TRIGGER IF NOT EXISTS memory_metadata_revision AFTER UPDATE OF revision ON main.messages
WHEN OLD.id=NEW.id AND OLD.role_id=NEW.role_id AND NEW.revision=OLD.revision+1
  AND OLD.author=NEW.author AND OLD.attempt_id IS NEW.attempt_id AND OLD.turn_id IS NEW.turn_id
  AND OLD.replaces_attempt IS NEW.replaces_attempt AND OLD.replaced_by_attempt IS NULL AND NEW.replaced_by_attempt IS NULL
  AND OLD.deleted=0 AND NEW.deleted=0 AND OLD.source_ordinal IS NEW.source_ordinal
  AND OLD.payload<>NEW.payload
  AND json_remove(OLD.payload,'$.reaction','$.aiReaction','$.remembered')=json_remove(NEW.payload,'$.reaction','$.aiReaction','$.remembered')
BEGIN
  UPDATE memory_source_map SET revision=NEW.revision
    WHERE role_id=OLD.role_id AND message=OLD.id AND revision=OLD.revision
      AND EXISTS (SELECT 1 FROM memory_write_records r JOIN memory_jobs j ON r.role_id=j.role_id AND r.job=j.id
        WHERE r.role_id=OLD.role_id AND r.job=memory_source_map.job AND j.state='done'
        AND OLD.id IN (SELECT value FROM json_each(r.sources)));
END;`;

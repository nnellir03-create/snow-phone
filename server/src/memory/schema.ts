export const memoryTables=['memory_runtime_registry','memory_settings','memory_jobs','memory_source_map','memory_write_records','memory_recall_logs','memory_clearance','memory_intents',
  'memory_detached_receipts','memory_facts','memory_edges','memory_versions','memory_stages','memory_stage_revisions','memory_concerns','memory_visible_sources',
  'memory_catalog','memory_materials','memory_rebuilds','memory_transfers','memory_detached_replies'];
// Keep only the identity of an obsolete response. A user can edit a message
// before the memory service is enabled, so install this on the conversation
// writer too. Recovery replays the row changes, never the temporary triggers.
const replyTable=`CREATE TABLE IF NOT EXISTS memory_detached_replies(
  role_id TEXT NOT NULL, message TEXT NOT NULL, PRIMARY KEY(role_id,message)
) STRICT;`;
export const trackReplyEdits=`${replyTable}
CREATE TEMP TRIGGER IF NOT EXISTS memory_parent_edit AFTER UPDATE OF payload ON main.messages
WHEN OLD.author='user' AND OLD.turn_id IS NOT NULL
  AND json_extract(OLD.payload,'$.text') IS NOT json_extract(NEW.payload,'$.text')
BEGIN
  INSERT OR IGNORE INTO memory_detached_replies(role_id,message)
    SELECT role_id,id FROM messages WHERE role_id=OLD.role_id AND turn_id=OLD.turn_id
      AND author IN ('char','assistant') AND deleted=0 AND replaced_by_attempt IS NULL;
END;
CREATE TEMP TRIGGER IF NOT EXISTS memory_fresh_reply AFTER UPDATE OF attempt_id ON main.messages
WHEN OLD.author IN ('char','assistant') AND NEW.attempt_id IS NOT NULL AND OLD.attempt_id IS NOT NEW.attempt_id
  AND json_extract(OLD.payload,'$.text') IS NOT json_extract(NEW.payload,'$.text')
BEGIN
  DELETE FROM memory_detached_replies WHERE role_id=NEW.role_id AND message=NEW.id;
END;`;
const role="role_id TEXT NOT NULL REFERENCES memory_runtime_registry(role_id)";
export const memorySchema=`
${replyTable}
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
CREATE TABLE IF NOT EXISTS memory_stage_revisions(
  ${role}, message TEXT NOT NULL, first_revision INTEGER NOT NULL, last_revision INTEGER NOT NULL,
  PRIMARY KEY(role_id,message), CHECK(first_revision<last_revision)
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
CREATE TABLE IF NOT EXISTS memory_detached_receipts(
  ${role}, job TEXT NOT NULL, fingerprint TEXT NOT NULL, PRIMARY KEY(role_id,job,fingerprint),
  FOREIGN KEY(role_id,job,fingerprint) REFERENCES memory_write_records(role_id,job,fingerprint)
) STRICT;
CREATE TABLE IF NOT EXISTS memory_recall_logs(
  ${role}, attempt TEXT NOT NULL, turn TEXT NOT NULL, message TEXT NOT NULL, created INTEGER NOT NULL,
  injected TEXT NOT NULL, tokens INTEGER NOT NULL, PRIMARY KEY(role_id,attempt),
  FOREIGN KEY(role_id,message) REFERENCES messages(role_id,id)
) STRICT;
-- A read-only check may run before a writer has been constructed.
CREATE TEMP VIEW IF NOT EXISTS memory_live_receipts AS
  SELECT r.* FROM main.memory_write_records r WHERE NOT EXISTS(
    SELECT 1 FROM main.memory_detached_receipts d WHERE d.role_id=r.role_id AND d.job=r.job AND d.fingerprint=r.fingerprint
  );
CREATE TEMP VIEW IF NOT EXISTS memory_isolated_sources AS
  SELECT r.role_id,origin.value AS message,s.revision FROM main.memory_write_records r
    JOIN main.memory_jobs j ON j.role_id=r.role_id AND j.id=r.job AND j.mode!='sense'
    JOIN json_each(r.sources) origin
    LEFT JOIN main.memory_source_map s ON s.role_id=r.role_id AND s.job=r.job AND s.message=origin.value
    LEFT JOIN main.memory_detached_receipts d ON d.role_id=r.role_id AND d.job=r.job AND d.fingerprint=r.fingerprint
    WHERE s.message IS NULL OR d.job IS NOT NULL;`;

// Letter-only stores have no messages table. Only the live writer needs
// the parent index and this connection-local trigger. The trigger's changes
// are journaled as data, so replay must not apply the transition a second time.
export const maintainEvidence=`
CREATE INDEX IF NOT EXISTS memory_turn_parent ON messages(role_id,turn_id) WHERE author='user' AND turn_id IS NOT NULL;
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
      AND EXISTS (SELECT 1 FROM memory_live_receipts r JOIN memory_jobs j ON r.role_id=j.role_id AND r.job=j.id
        WHERE r.role_id=OLD.role_id AND r.job=memory_source_map.job
        AND (j.state='done' OR (j.mode='history' AND j.state='undone' AND EXISTS (
          SELECT 1 FROM memory_clearance c WHERE c.role_id=r.role_id AND c.bucket=r.bucket AND c.decision='native')))
        AND OLD.id IN (SELECT value FROM json_each(r.sources)));
  -- One contiguous run of metadata updates proves equivalence, including while
  -- a model request is in flight. Any intervening change starts a new run.
  INSERT INTO memory_stage_revisions(role_id,message,first_revision,last_revision)
    SELECT OLD.role_id,OLD.id,OLD.revision,NEW.revision
    WHERE EXISTS (SELECT 1 FROM memory_settings WHERE role_id=OLD.role_id AND json_extract(value,'$.stage.enabled')=1)
       OR EXISTS (SELECT 1 FROM memory_stages WHERE role_id=OLD.role_id)
    ON CONFLICT(role_id,message) DO UPDATE SET
      first_revision=CASE WHEN last_revision=OLD.revision THEN first_revision ELSE OLD.revision END,
      last_revision=NEW.revision;
END;`;

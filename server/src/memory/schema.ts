export const memoryTables=['memory_runtime_registry','memory_settings','memory_space_policy','memory_space_clock','memory_jobs','memory_job_origins','memory_source_map','memory_write_records','memory_recall_logs','memory_recall_diagnostics','memory_clearance','memory_intents',
  'memory_detached_receipts','memory_facts','memory_edges','memory_versions','memory_stages','memory_stage_revisions','memory_concerns','memory_visible_sources',
  'memory_catalog','memory_materials','memory_rebuilds','memory_transfers','memory_detached_replies','memory_candidates','memory_schedule','memory_native_jobs',
  'memory_space_admin','memory_maintenance','memory_tool_reviews','memory_spaces','memory_bindings','memory_space_sources','memory_space_transfers','memory_space_jobs','memory_entities','memory_chunks','memory_vectors','memory_relations','memory_space_edges','memory_letters','memory_folders'];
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
const standaloneTables=`
CREATE TABLE IF NOT EXISTS memory_letters(
  role_id TEXT,space TEXT,id TEXT,value TEXT NOT NULL,PRIMARY KEY(role_id,space,id)
) STRICT;
CREATE TABLE IF NOT EXISTS memory_schedule(
  space TEXT PRIMARY KEY REFERENCES memory_runtime_registry(space), ${role}, due INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS memory_clearance(
  ${role}, bucket TEXT NOT NULL, digest TEXT NOT NULL, decision TEXT NOT NULL CHECK(decision IN ('local','native','excluded')),
  PRIMARY KEY(role_id,bucket)
) STRICT;
CREATE TABLE IF NOT EXISTS memory_catalog(
  ${role}, bucket TEXT NOT NULL, folder TEXT NOT NULL, tags TEXT NOT NULL CHECK(json_valid(tags)),
  locked INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(role_id,bucket)
) STRICT;
CREATE TABLE IF NOT EXISTS memory_materials(
  ${role}, id TEXT NOT NULL, kind TEXT NOT NULL, value TEXT NOT NULL CHECK(json_valid(value)),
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
CREATE TABLE IF NOT EXISTS memory_visible_sources(
  ${role}, bucket TEXT NOT NULL, digest TEXT NOT NULL, PRIMARY KEY(role_id,bucket)
) STRICT;
`;
// Candidate ownership is deliberately broader than read permission. An
// unmarked legacy history item must still be protected after losing a grant.
// A confirmed owner note, quote, extraction or another step's output is not
// that item, even if an old receipt happens to name the same bucket.
export const historyTarget=`entity.kind='written'
  AND NOT coalesce(json_extract(entity.value,'$.quote'),0)
  AND NOT coalesce(json_extract(entity.value,'$.extracted'),0)
  AND ('material-'||json_extract(entity.value,'$.noteRequest')) IS NOT entity.id
  AND (json_type(entity.value,'$.historyJob') IS NULL OR json_extract(entity.value,'$.historyJob')=r.job)
  AND NOT EXISTS (SELECT 1 FROM memory_rebuilds p,json_each(p.plan,'$.steps') s
    WHERE p.role_id=r.role_id AND json_extract(s.value,'$.job')=r.job
      AND json_type(s.value,'$.outputs') IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM json_each(s.value,'$.outputs') out WHERE json_extract(out.value,'$.id')=entity.id))`;
export const historyPlan=`EXISTS (SELECT 1 FROM memory_rebuilds plan,json_each(plan.plan,'$.steps') step
  WHERE plan.role_id=r.role_id AND json_extract(plan.plan,'$.space')=entity.space
    AND json_extract(step.value,'$.job')=r.job AND (
      (json_type(step.value,'$.outputs') IS NULL AND json_type(entity.value,'$.historyJob') IS NULL)
      OR EXISTS (SELECT 1 FROM json_each(step.value,'$.outputs') out
        WHERE json_extract(out.value,'$.id')=entity.id AND json_extract(out.value,'$.sources')=json(r.sources))))`;

export function schemaForMemory(account:boolean){return `
-- Shared rows belong to the account (NULL role_id). Clearing a character
-- removes its binding and private rows without destroying another user's space.
CREATE TABLE IF NOT EXISTS memory_spaces(
  id TEXT PRIMARY KEY,role_id TEXT,name TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 0,
  markdown TEXT NOT NULL DEFAULT '',automatic INTEGER NOT NULL DEFAULT 0,locked INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS memory_active_space ON memory_spaces(active) WHERE active=1;
CREATE TABLE IF NOT EXISTS memory_space_admin(
  space TEXT PRIMARY KEY,role_id TEXT,revision INTEGER NOT NULL,retired INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS memory_maintenance(
  role_id TEXT NOT NULL, space TEXT NOT NULL, bucket TEXT NOT NULL, version INTEGER NOT NULL, fingerprint TEXT NOT NULL,
  job TEXT, state TEXT, touched INTEGER NOT NULL DEFAULT 0, tries INTEGER NOT NULL DEFAULT 0, required_bytes INTEGER NOT NULL DEFAULT 0, link_only INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(role_id,space,bucket)
) STRICT;
CREATE INDEX IF NOT EXISTS memory_maintenance_match ON memory_maintenance(role_id,space,fingerprint,bucket);
CREATE TABLE IF NOT EXISTS memory_tool_reviews(
  id TEXT PRIMARY KEY,role_id TEXT NOT NULL,space TEXT NOT NULL,created INTEGER NOT NULL,value TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS memory_bindings(role_id TEXT PRIMARY KEY, fixed TEXT) STRICT;
CREATE TABLE IF NOT EXISTS memory_space_policy(
  space TEXT PRIMARY KEY,role_id TEXT,revision INTEGER NOT NULL,value TEXT NOT NULL CHECK(json_valid(value))
) STRICT;
CREATE TABLE IF NOT EXISTS memory_space_clock(
  space TEXT NOT NULL,role_id TEXT NOT NULL,due INTEGER NOT NULL,PRIMARY KEY(space,role_id)
) STRICT;
CREATE TABLE IF NOT EXISTS memory_space_sources(
  role_id TEXT,message TEXT,space TEXT NOT NULL,PRIMARY KEY(role_id,message)
) STRICT;
CREATE TABLE IF NOT EXISTS memory_space_transfers(
  space TEXT,id TEXT,created INTEGER NOT NULL,manifest TEXT NOT NULL CHECK(json_valid(manifest)),
  role_id TEXT,PRIMARY KEY(space,id)
) STRICT;
CREATE TABLE IF NOT EXISTS memory_space_jobs(
  role_id TEXT,job TEXT,space TEXT NOT NULL,PRIMARY KEY(role_id,job)
) STRICT;
CREATE TABLE IF NOT EXISTS memory_entities(
  id TEXT PRIMARY KEY,role_id TEXT,space TEXT NOT NULL,kind TEXT NOT NULL,value TEXT NOT NULL,
  folder TEXT NOT NULL DEFAULT '',tags TEXT NOT NULL DEFAULT '[]'
) STRICT;
CREATE INDEX IF NOT EXISTS memory_entity_space ON memory_entities(space);
CREATE TABLE IF NOT EXISTS memory_folders(
  space TEXT,path TEXT,role_id TEXT,PRIMARY KEY(space,path)
) STRICT;
CREATE TABLE IF NOT EXISTS memory_chunks(
  entity TEXT,ordinal INTEGER,role_id TEXT,version INTEGER NOT NULL,paragraph INTEGER NOT NULL,
  start INTEGER NOT NULL,end INTEGER NOT NULL,PRIMARY KEY(entity,ordinal)
) STRICT;
CREATE TABLE IF NOT EXISTS memory_vectors(
  entity TEXT,ordinal INTEGER,role_id TEXT,fingerprint TEXT NOT NULL,vector TEXT NOT NULL,PRIMARY KEY(entity,ordinal)
) STRICT;
CREATE TABLE IF NOT EXISTS memory_relations(
  source TEXT,target TEXT,role_id TEXT,PRIMARY KEY(source,target)
) STRICT;
CREATE TABLE IF NOT EXISTS memory_space_edges(
  source TEXT,target TEXT,role_id TEXT,type TEXT NOT NULL,weight REAL NOT NULL,description TEXT NOT NULL,
  PRIMARY KEY(source,target),FOREIGN KEY(source,target) REFERENCES memory_relations(source,target) ON DELETE CASCADE
) STRICT;
${replyTable}
CREATE TABLE IF NOT EXISTS memory_runtime_registry(
  role_id TEXT PRIMARY KEY, kind TEXT NOT NULL DEFAULT 'char' CHECK(kind='char'),
  space TEXT NOT NULL UNIQUE, ${account?'':'archived INTEGER NOT NULL DEFAULT 0,'} FOREIGN KEY(kind,role_id) REFERENCES profiles(kind,id)
) STRICT;
${account?'CREATE TEMP VIEW IF NOT EXISTS account_memory_scope AS SELECT role_id FROM main.memory_runtime_registry;':standaloneTables}
CREATE TABLE IF NOT EXISTS memory_candidates(
  space TEXT NOT NULL REFERENCES memory_runtime_registry(space), ${role}, message TEXT NOT NULL,
  revision INTEGER NOT NULL, selected INTEGER NOT NULL, stamp INTEGER NOT NULL,
  PRIMARY KEY(space,role_id,message), FOREIGN KEY(role_id,message) REFERENCES messages(role_id,id)
) STRICT;
CREATE TABLE IF NOT EXISTS memory_intents(
  ${role}, fingerprint TEXT NOT NULL, nonce TEXT NOT NULL UNIQUE, PRIMARY KEY(role_id,fingerprint)
) STRICT;
CREATE TABLE IF NOT EXISTS memory_settings(
  ${role} PRIMARY KEY, value TEXT NOT NULL CHECK(json_valid(value))
) STRICT;
CREATE TABLE IF NOT EXISTS memory_rebuilds(
  ${role}, id TEXT NOT NULL, created INTEGER NOT NULL, plan TEXT NOT NULL CHECK(json_valid(plan)),
  PRIMARY KEY(role_id,id)
) STRICT;
CREATE TABLE IF NOT EXISTS memory_stages(
  ${role} PRIMARY KEY, value TEXT NOT NULL CHECK(json_valid(value))
) STRICT;
CREATE TABLE IF NOT EXISTS memory_stage_revisions(
  ${role}, message TEXT NOT NULL, first_revision INTEGER NOT NULL, last_revision INTEGER NOT NULL,
  PRIMARY KEY(role_id,message), CHECK(first_revision<last_revision)
) STRICT;
CREATE TABLE IF NOT EXISTS memory_concerns(
  ${role}, topic TEXT NOT NULL, attempt TEXT NOT NULL, turn TEXT NOT NULL, offered INTEGER NOT NULL, asked INTEGER,
  PRIMARY KEY(role_id,topic)
) STRICT;
CREATE TABLE IF NOT EXISTS memory_jobs(
  ${role}, id TEXT NOT NULL, mode TEXT NOT NULL, state TEXT NOT NULL,
  created INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, retry_at INTEGER NOT NULL DEFAULT 0, candidates TEXT, PRIMARY KEY(role_id,id)
) STRICT;
CREATE TABLE IF NOT EXISTS memory_job_origins(
  ${role}, job TEXT NOT NULL, mode TEXT NOT NULL, source_versions TEXT NOT NULL CHECK(json_valid(source_versions)),
  PRIMARY KEY(role_id,job), FOREIGN KEY(role_id,job) REFERENCES memory_jobs(role_id,id)
) STRICT;
CREATE TEMP VIEW IF NOT EXISTS memory_current_jobs AS
  SELECT j.*,b.space AS destination FROM main.memory_jobs j
  JOIN main.memory_job_origins o ON o.role_id=j.role_id AND o.job=j.id AND o.mode=j.mode
  JOIN main.memory_space_jobs b ON b.role_id=j.role_id AND b.job=j.id
  WHERE (j.mode='sense' AND EXISTS(SELECT 1 FROM main.memory_intents i
    WHERE i.role_id=j.role_id AND i.nonce=j.id AND i.fingerprint=json_extract(o.source_versions,'$[0]')))
  OR (j.mode!='sense' AND json_array_length(o.source_versions)>0
    AND NOT EXISTS (SELECT 1 FROM main.memory_source_map sm
      LEFT JOIN main.memory_space_sources grant_row ON grant_row.role_id=sm.role_id AND grant_row.message=sm.message
      WHERE sm.role_id=j.role_id AND sm.job=j.id AND coalesce(grant_row.space,'private:'||sm.role_id)<>b.space)
    AND (j.state IN ('done','undone') OR o.source_versions=(SELECT json_group_array(json_array(message,revision) ORDER BY message)
      FROM main.memory_source_map m WHERE m.role_id=j.role_id AND m.job=j.id)));
CREATE TABLE IF NOT EXISTS memory_native_jobs(
  ${role}, job TEXT NOT NULL, PRIMARY KEY(role_id,job),
  FOREIGN KEY(role_id,job) REFERENCES memory_jobs(role_id,id)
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
CREATE TABLE IF NOT EXISTS memory_recall_diagnostics(
  role_id TEXT NOT NULL, attempt TEXT NOT NULL, space TEXT NOT NULL,
  data TEXT NOT NULL CHECK(json_valid(data)), PRIMARY KEY(role_id,attempt),
  FOREIGN KEY(role_id,attempt) REFERENCES memory_recall_logs(role_id,attempt) ON DELETE CASCADE
) STRICT;
-- A read-only check may run before a writer has been constructed.
${account?'DROP VIEW IF EXISTS temp.memory_live_receipts;':''}
CREATE TEMP VIEW IF NOT EXISTS memory_live_receipts AS
  SELECT r.* FROM main.memory_write_records r
    ${account?`JOIN memory_current_jobs proof ON proof.role_id=r.role_id AND proof.id=r.job
      JOIN main.memory_entities entity ON entity.id=r.bucket AND entity.space=proof.destination
        AND (entity.role_id IS NULL OR entity.role_id=r.role_id)
        AND CASE WHEN json_extract(entity.value,'$.quote')=1 THEN
          proof.mode='manual' AND proof.state='done' AND entity.role_id=r.role_id
          AND json_array_length(r.sources)=1 AND EXISTS (
            SELECT 1 FROM main.memory_job_origins origin
            JOIN main.memory_source_map sm ON sm.role_id=origin.role_id AND sm.job=origin.job
              AND sm.message=json_extract(origin.source_versions,'$[0][0]')
              AND sm.revision>=json_extract(origin.source_versions,'$[0][1]')
            WHERE origin.role_id=r.role_id AND origin.job=r.job AND json_array_length(origin.source_versions)=1
              AND sm.message=json_extract(r.sources,'$[0]')
              -- Either immutable direction may attest an older save. When
              -- both are present they must agree. Text is never a capability.
              AND (json_extract(entity.value,'$.quoteJob')=r.job OR
                   json_extract(origin.source_versions,'$[0][2]')=entity.id)
              AND (json_type(entity.value,'$.quoteJob') IS NULL OR json_extract(entity.value,'$.quoteJob')=r.job)
              AND (json_type(origin.source_versions,'$[0][2]') IS NULL OR json_extract(origin.source_versions,'$[0][2]')=entity.id))
        WHEN proof.mode='history' THEN proof.state IN ('done','undone') AND ${historyTarget} AND ${historyPlan}
          AND (json_extract(entity.value,'$.history')=1 OR EXISTS (
            SELECT 1 FROM memory_rebuilds p,json_each(p.plan,'$.steps') s,json_each(s.value,'$.outputs') o
            WHERE p.role_id=r.role_id AND json_extract(p.plan,'$.space')=entity.space
              AND json_extract(s.value,'$.job')=r.job AND json_extract(o.value,'$.id')=entity.id
              AND json_extract(o.value,'$.sources')=json(r.sources)))
        ELSE proof.mode!='manual' AND json_type(entity.value,'$.noteRequest') IS NULL
          AND json_type(entity.value,'$.historyJob') IS NULL AND NOT coalesce(json_extract(entity.value,'$.history'),0) END`:''}
    WHERE NOT EXISTS(
    SELECT 1 FROM main.memory_detached_receipts d WHERE d.role_id=r.role_id AND d.job=r.job AND d.fingerprint=r.fingerprint
  );
CREATE TEMP VIEW IF NOT EXISTS memory_isolated_sources AS
  SELECT r.role_id,origin.value AS message,s.revision FROM main.memory_write_records r
    JOIN main.memory_jobs j ON j.role_id=r.role_id AND j.id=r.job AND j.mode!='sense'
    JOIN json_each(r.sources) origin
    LEFT JOIN main.memory_source_map s ON s.role_id=r.role_id AND s.job=r.job AND s.message=origin.value
    LEFT JOIN main.memory_detached_receipts d ON d.role_id=r.role_id AND d.job=r.job AND d.fingerprint=r.fingerprint
    WHERE s.message IS NULL OR d.job IS NOT NULL;`;}
export const memorySchema=schemaForMemory(false);

// Letter-only stores have no messages table. Only the live writer needs
// the parent index and this connection-local trigger. The trigger's changes
// are journaled as data, so replay must not apply the transition a second time.
export const evidenceSchema=(account:boolean)=>`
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
        -- The account receipt view already requires a proven job and its source space.
        -- An undone batch may retain a locked, edited or linked entry. Use
        -- its original binding, never the role's current space or another store.
        AND (j.state='done' OR (j.mode='history' AND j.state='undone' AND CASE
          WHEN EXISTS (SELECT 1 FROM memory_space_jobs b WHERE b.role_id=r.role_id AND b.job=r.job)
          THEN EXISTS (
            SELECT 1 FROM memory_space_jobs b JOIN memory_entities e ON e.space=b.space AND e.id=r.bucket
            WHERE b.role_id=r.role_id AND b.job=r.job AND (e.role_id IS NULL OR e.role_id=r.role_id)
              AND e.kind='written' AND json_extract(e.value,'$.authorized')=1 AND json_extract(e.value,'$.archived')=0)
          ELSE ${account?'0':`EXISTS (SELECT 1 FROM memory_clearance c
            WHERE c.role_id=r.role_id AND c.bucket=r.bucket AND c.decision='native')`}
        END))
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
export const maintainEvidence=evidenceSchema(false);

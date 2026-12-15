export const conversationMigration=`
ALTER TABLE imports ADD COLUMN conversation_summary TEXT CHECK(conversation_summary IS NULL OR json_valid(conversation_summary));
CREATE TABLE messages (
  id TEXT PRIMARY KEY, role_id TEXT NOT NULL, role_kind TEXT NOT NULL DEFAULT 'char' CHECK(role_kind='char'),
  ordinal INTEGER NOT NULL, bubble INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL CHECK(revision>0),
  deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1)), replaced_by_attempt TEXT, replaces_attempt TEXT,
  author TEXT, turn_id TEXT, attempt_id TEXT, source_ordinal INTEGER, legacy_id TEXT,
  payload TEXT NOT NULL CHECK(json_valid(payload)),
  created_at ANY GENERATED ALWAYS AS (json_extract(payload,'$.createdAt')) VIRTUAL,
  UNIQUE(role_id,id), FOREIGN KEY(role_kind,role_id) REFERENCES profiles(kind,id)
) STRICT;
CREATE INDEX messages_history ON messages(role_id,deleted,ordinal,bubble,id);
CREATE INDEX messages_attempt ON messages(role_id,attempt_id,deleted);
CREATE TABLE call_sessions (
  id TEXT PRIMARY KEY, role_id TEXT NOT NULL, role_kind TEXT NOT NULL DEFAULT 'char' CHECK(role_kind='char'),
  ordinal INTEGER NOT NULL, revision INTEGER NOT NULL CHECK(revision>0),
  end_message_id TEXT, source_ordinal INTEGER, legacy_id TEXT,
  payload TEXT NOT NULL CHECK(json_valid(payload)),
  started_at ANY GENERATED ALWAYS AS (json_extract(payload,'$.startedAt')) VIRTUAL,
  ended_at ANY GENERATED ALWAYS AS (json_extract(payload,'$.endedAt')) VIRTUAL,
  duration_seconds ANY GENERATED ALWAYS AS (json_extract(payload,'$.durationSeconds')) VIRTUAL,
  UNIQUE(role_id,id), FOREIGN KEY(role_kind,role_id) REFERENCES profiles(kind,id),
  FOREIGN KEY(role_id,end_message_id) REFERENCES messages(role_id,id)
) STRICT;
CREATE INDEX calls_history ON call_sessions(role_id,ordinal,id);
CREATE TABLE call_turns (
  call_id TEXT NOT NULL REFERENCES call_sessions(id), id TEXT NOT NULL,
  ordinal INTEGER NOT NULL, legacy_id TEXT, payload TEXT NOT NULL CHECK(json_valid(payload)),
  author ANY GENERATED ALWAYS AS (json_extract(payload,'$.author')) VIRTUAL,
  created_at ANY GENERATED ALWAYS AS (json_extract(payload,'$.createdAt')) VIRTUAL,
  PRIMARY KEY(call_id,id), UNIQUE(call_id,ordinal)
) STRICT;
CREATE TABLE memory_links (
  role_id TEXT NOT NULL, message_id TEXT, call_id TEXT, call_turn_id TEXT,
  CHECK((message_id IS NOT NULL AND call_id IS NULL AND call_turn_id IS NULL)
     OR (message_id IS NULL AND call_id IS NOT NULL AND call_turn_id IS NOT NULL)),
  FOREIGN KEY(role_id,message_id) REFERENCES messages(role_id,id),
  FOREIGN KEY(role_id,call_id) REFERENCES call_sessions(role_id,id),
  FOREIGN KEY(call_id,call_turn_id) REFERENCES call_turns(call_id,id)
) STRICT;
CREATE UNIQUE INDEX memory_message ON memory_links(role_id,message_id) WHERE message_id IS NOT NULL;
CREATE UNIQUE INDEX memory_turn ON memory_links(role_id,call_id,call_turn_id) WHERE call_turn_id IS NOT NULL;
`;

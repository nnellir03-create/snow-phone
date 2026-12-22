// Optional account module. Its journal is replayed with the rest of the business archive.
export const amberTables=['amber_state','amber_settings','amber_sessions','amber_events','amber_operations'];
export const amberSchema=`
  CREATE TABLE IF NOT EXISTS amber_state(
    role TEXT PRIMARY KEY, version INTEGER NOT NULL, payload TEXT NOT NULL CHECK(json_valid(payload))
  ) STRICT;
  CREATE TABLE IF NOT EXISTS amber_settings(
    role TEXT PRIMARY KEY, version INTEGER NOT NULL, payload TEXT NOT NULL CHECK(json_valid(payload))
  ) STRICT;
  CREATE TABLE IF NOT EXISTS amber_sessions(
    id TEXT PRIMARY KEY, role TEXT NOT NULL, started INTEGER NOT NULL, ended INTEGER,
    initial REAL NOT NULL, final REAL, first_ordinal INTEGER NOT NULL, last_ordinal INTEGER
  ) STRICT;
  CREATE INDEX IF NOT EXISTS amber_recent ON amber_sessions(role,started);
  CREATE UNIQUE INDEX IF NOT EXISTS amber_active ON amber_sessions(role) WHERE ended IS NULL;
  CREATE TABLE IF NOT EXISTS amber_events(
    id TEXT PRIMARY KEY, role TEXT NOT NULL, session_id TEXT REFERENCES amber_sessions(id),
    at INTEGER NOT NULL, payload TEXT NOT NULL CHECK(json_valid(payload))
  ) STRICT;
  CREATE INDEX IF NOT EXISTS amber_timeline ON amber_events(role,session_id,at);
  CREATE TABLE IF NOT EXISTS amber_operations(
    id TEXT PRIMARY KEY, role TEXT NOT NULL, digest TEXT NOT NULL, card_id TEXT
  ) STRICT;`;

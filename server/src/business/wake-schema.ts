export const wakeTables=['wake_control','wake_runs'];
export const wakeSchema=`
CREATE TABLE IF NOT EXISTS wake_control(role TEXT PRIMARY KEY,payload TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS wake_runs(
 role TEXT NOT NULL REFERENCES wake_control(role), token TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('sent','unknown','skip','failed','discarded','saved')),
 attempted INTEGER NOT NULL, message_id TEXT NOT NULL UNIQUE, snapshot TEXT NOT NULL,
 PRIMARY KEY(role,token)
) STRICT;`;

export const dailyTables=['daily_control','daily_runs'];
export const dailySchema=`
CREATE TABLE IF NOT EXISTS daily_control(
  kind TEXT PRIMARY KEY CHECK(kind IN ('schedule','diary')),
  owner TEXT NOT NULL CHECK(owner IN ('server','browser','paused')),
  zone TEXT NOT NULL, epoch TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS daily_runs(
  role TEXT NOT NULL, kind TEXT NOT NULL REFERENCES daily_control(kind), day TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('ready','sent','done','unknown')),
  failures INTEGER NOT NULL CHECK(failures BETWEEN 0 AND 3),
  token TEXT, fingerprint TEXT, epoch TEXT, retry_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(role,kind,day)
) STRICT;`;

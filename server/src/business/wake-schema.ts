export const wakeTables=['wake_control','wake_runs','wake_guard','wake_cost'];
export const wakeSchema=`
CREATE TABLE IF NOT EXISTS wake_control(role TEXT PRIMARY KEY,payload TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS wake_runs(
 role TEXT NOT NULL REFERENCES wake_control(role), token TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('sent','unknown','skip','failed','discarded','saved')),
 attempted INTEGER NOT NULL, message_id TEXT NOT NULL UNIQUE, snapshot TEXT NOT NULL,
 PRIMARY KEY(role,token)
) STRICT;
CREATE TABLE IF NOT EXISTS wake_guard(
 id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
 epoch INTEGER NOT NULL, failures INTEGER NOT NULL, high INTEGER NOT NULL, zone TEXT NOT NULL,
 boundary INTEGER NOT NULL, period INTEGER NOT NULL, next_send INTEGER NOT NULL, policy TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS wake_cost(
 token TEXT PRIMARY KEY, role TEXT NOT NULL, period INTEGER NOT NULL, protocol TEXT NOT NULL,
 model TEXT NOT NULL, provider TEXT NOT NULL, bytes INTEGER NOT NULL,
 reserved INTEGER NOT NULL, charged INTEGER NOT NULL, input INTEGER, output INTEGER,
 FOREIGN KEY(role,token) REFERENCES wake_runs(role,token)
) STRICT;
CREATE INDEX IF NOT EXISTS wake_cost_period ON wake_cost(period,role);
CREATE UNIQUE INDEX IF NOT EXISTS wake_single_flight ON wake_runs(state) WHERE state='sent';
`;

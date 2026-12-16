export const wakeTables=['wake_control','wake_runs','wake_guard','wake_cost','wake_events','wake_states','wake_receipts'];
export const wakeSchema=`
CREATE TABLE IF NOT EXISTS wake_receipts(
 id TEXT PRIMARY KEY,content TEXT NOT NULL,source TEXT NOT NULL,kind TEXT NOT NULL,
 received INTEGER NOT NULL,activity TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS wake_received ON wake_receipts(received);
CREATE TABLE IF NOT EXISTS wake_states(
 object TEXT PRIMARY KEY,seq INTEGER NOT NULL,at INTEGER NOT NULL,active INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS wake_events(
 id TEXT PRIMARY KEY,activity TEXT NOT NULL,source TEXT NOT NULL,kind TEXT NOT NULL,
 role TEXT NOT NULL,grant_hash TEXT NOT NULL,deadline INTEGER NOT NULL,due INTEGER NOT NULL,
 state TEXT NOT NULL,revision INTEGER NOT NULL,token TEXT UNIQUE NOT NULL,size INTEGER NOT NULL,version INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS wake_activity ON wake_events(activity,deadline);
CREATE INDEX IF NOT EXISTS wake_due ON wake_events(state,deadline);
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

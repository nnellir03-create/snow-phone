const entry=`
  id TEXT NOT NULL, role_id TEXT,
  role_kind TEXT NOT NULL DEFAULT 'char' CHECK(role_kind='char'),
  ordinal INTEGER NOT NULL, revision INTEGER NOT NULL CHECK(revision>0),
  deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1)),
  legacy_id TEXT CHECK(legacy_id IS NULL OR json_valid(legacy_id)),
  payload TEXT NOT NULL CHECK(json_valid(payload))
`;
const roleReference='FOREIGN KEY(role_kind,role_id) REFERENCES profiles(kind,id)';

export const lifeMigration=`
ALTER TABLE imports ADD COLUMN life_summary TEXT CHECK(life_summary IS NULL OR json_valid(life_summary));
CREATE TABLE role_diaries (
  ${entry}, local_day ANY GENERATED ALWAYS AS (json_extract(payload,'$.day')) VIRTUAL,
  PRIMARY KEY(role_id,id), CHECK(role_id IS NOT NULL), ${roleReference}
) STRICT;
CREATE INDEX life_diary_role ON role_diaries(role_id,deleted,ordinal,id);
CREATE INDEX life_diary_day ON role_diaries(role_id,local_day,deleted);
CREATE TABLE role_schedules (
  ${entry}, PRIMARY KEY(id), UNIQUE(role_id), CHECK(role_id IS NOT NULL AND role_id=id), ${roleReference}
) STRICT;
CREATE TABLE calendar_events (
  ${entry}, local_day ANY GENERATED ALWAYS AS (json_extract(payload,'$.date')) VIRTUAL,
  PRIMARY KEY(id), ${roleReference}
) STRICT;
CREATE INDEX life_calendar_role ON calendar_events(role_id,deleted,local_day,ordinal,id);
CREATE TABLE desktop_notes (
  ${entry}, PRIMARY KEY(id), CHECK(role_id IS NOT NULL), ${roleReference}
) STRICT;
CREATE INDEX life_notes_role ON desktop_notes(role_id,deleted,ordinal,id);
CREATE TABLE app_records (
  ${entry},
  domain TEXT NOT NULL CHECK(domain IN ('relationship-date','habit-checkin','habit-wakeup','desktop-note-plan','daily-attempt')),
  PRIMARY KEY(domain,id),
  CHECK((domain IN ('relationship-date','habit-checkin') AND role_id IS NULL)
     OR (domain IN ('habit-wakeup','desktop-note-plan','daily-attempt') AND role_id IS NOT NULL)), ${roleReference}
) STRICT;
CREATE INDEX life_app_role ON app_records(domain,role_id,deleted,ordinal,id);
`;

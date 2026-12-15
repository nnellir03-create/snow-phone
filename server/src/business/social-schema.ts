export const socialMigration=`
ALTER TABLE imports ADD COLUMN social_summary TEXT CHECK(social_summary IS NULL OR json_valid(social_summary));
CREATE TABLE moments (
  id TEXT PRIMARY KEY, role_id TEXT, role_kind TEXT NOT NULL DEFAULT 'char' CHECK(role_kind='char'),
  ordinal INTEGER NOT NULL, revision INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1)),
  legacy_id TEXT, payload TEXT NOT NULL CHECK(json_valid(payload)),
  FOREIGN KEY(role_kind,role_id) REFERENCES profiles(kind,id)
) STRICT;
CREATE INDEX social_moment_order ON moments(deleted,ordinal,id);
CREATE INDEX social_moment_role ON moments(role_id,deleted,ordinal);
CREATE TABLE moment_comments (
  moment_id TEXT NOT NULL REFERENCES moments(id), id TEXT NOT NULL, parent_id TEXT, role_id TEXT,
  role_kind TEXT NOT NULL DEFAULT 'char' CHECK(role_kind='char'),
  ordinal INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1)),
  legacy_id TEXT, payload TEXT NOT NULL CHECK(json_valid(payload)),
  PRIMARY KEY(moment_id,id),
  FOREIGN KEY(moment_id,parent_id) REFERENCES moment_comments(moment_id,id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY(role_kind,role_id) REFERENCES profiles(kind,id)
) STRICT;
CREATE INDEX social_comment_order ON moment_comments(moment_id,deleted,ordinal,id);
CREATE INDEX social_comment_parent ON moment_comments(moment_id,parent_id);
CREATE TABLE forum_actors (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('self','char','people')),
  role_id TEXT, role_kind TEXT NOT NULL DEFAULT 'char' CHECK(role_kind='char'),
  ordinal INTEGER NOT NULL, payload TEXT NOT NULL CHECK(json_valid(payload)),
  FOREIGN KEY(role_kind,role_id) REFERENCES profiles(kind,id)
) STRICT;
CREATE TABLE forum_posts (
  id TEXT PRIMARY KEY, author_ref TEXT, actor_id TEXT REFERENCES forum_actors(id), parent_id TEXT, repost_id TEXT,
  ordinal INTEGER NOT NULL, legacy_id TEXT, payload TEXT NOT NULL CHECK(json_valid(payload)),
  FOREIGN KEY(parent_id) REFERENCES forum_posts(id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY(repost_id) REFERENCES forum_posts(id) DEFERRABLE INITIALLY DEFERRED
) STRICT;
CREATE INDEX social_forum_posts ON forum_posts(ordinal,id);
CREATE INDEX social_forum_author ON forum_posts(author_ref,ordinal);
CREATE INDEX social_forum_parent ON forum_posts(parent_id);
CREATE TABLE forum_edges (
  owner_ref TEXT NOT NULL, owner_id TEXT REFERENCES forum_actors(id),
  kind TEXT NOT NULL CHECK(kind IN ('following','likes','reposts','votes')),
  target_ref TEXT NOT NULL, target_actor_id TEXT REFERENCES forum_actors(id), target_post_id TEXT REFERENCES forum_posts(id),
  ordinal INTEGER NOT NULL, payload TEXT NOT NULL CHECK(json_valid(payload)),
  ambiguous INTEGER NOT NULL DEFAULT 0 CHECK(ambiguous IN (0,1)),
  PRIMARY KEY(owner_ref,kind,ordinal)
) STRICT;
CREATE INDEX social_forum_edge_target ON forum_edges(target_post_id,target_actor_id);
ALTER TABLE app_records RENAME TO e24_app_records_before;
CREATE TABLE app_records (
  id TEXT NOT NULL, role_id TEXT, role_kind TEXT NOT NULL DEFAULT 'char' CHECK(role_kind='char'),
  ordinal INTEGER NOT NULL, revision INTEGER NOT NULL CHECK(revision>0),
  deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1)),
  legacy_id TEXT CHECK(legacy_id IS NULL OR json_valid(legacy_id)),
  payload TEXT NOT NULL CHECK(json_valid(payload)),
  domain TEXT NOT NULL CHECK(domain IN ('relationship-date','habit-checkin','habit-wakeup','desktop-note-plan','daily-attempt',
    'couple','keepsake','social-settings','forum-meta','reel-save')),
  source_message_id TEXT,
  PRIMARY KEY(domain,id),
  CHECK((domain IN ('relationship-date','habit-checkin','social-settings','forum-meta','reel-save') AND role_id IS NULL) OR
    (domain IN ('habit-wakeup','desktop-note-plan','daily-attempt','couple','keepsake') AND role_id IS NOT NULL)),
  CHECK(source_message_id IS NULL OR domain='keepsake'),
  FOREIGN KEY(role_kind,role_id) REFERENCES profiles(kind,id),
  FOREIGN KEY(role_id,source_message_id) REFERENCES messages(role_id,id)
) STRICT;
INSERT INTO app_records(id,role_id,role_kind,ordinal,revision,deleted,legacy_id,payload,domain)
  SELECT id,role_id,role_kind,ordinal,revision,deleted,legacy_id,payload,domain FROM e24_app_records_before;
DROP TABLE e24_app_records_before;
CREATE INDEX life_app_role ON app_records(domain,role_id,deleted,ordinal,id);
`;

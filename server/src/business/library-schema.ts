export const libraryMigration=`
ALTER TABLE imports ADD COLUMN library_summary TEXT CHECK(library_summary IS NULL OR json_valid(library_summary));
CREATE TABLE media_objects (
  id TEXT PRIMARY KEY, sha256 TEXT NOT NULL CHECK(length(sha256)=64),
  mime TEXT NOT NULL, bytes INTEGER NOT NULL CHECK(bytes>0),
  UNIQUE(sha256,mime)
) STRICT;
CREATE TABLE books (
  id TEXT PRIMARY KEY, revision INTEGER NOT NULL CHECK(revision>0), ordinal INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1)), payload TEXT NOT NULL CHECK(json_valid(payload))
) STRICT;
CREATE TABLE book_versions (
  book_id TEXT NOT NULL REFERENCES books(id), id TEXT NOT NULL,
  object_id TEXT NOT NULL REFERENCES media_objects(id), utf16_length INTEGER NOT NULL,
  PRIMARY KEY(book_id,id)
) STRICT;
CREATE TABLE reading_states (
  book_id TEXT PRIMARY KEY, version_id TEXT NOT NULL, char_id TEXT, role_kind TEXT NOT NULL DEFAULT 'char' CHECK(role_kind='char'),
  payload TEXT NOT NULL CHECK(json_valid(payload)),
  FOREIGN KEY(book_id,version_id) REFERENCES book_versions(book_id,id),
  FOREIGN KEY(role_kind,char_id) REFERENCES profiles(kind,id)
) STRICT;
CREATE TABLE reading_discussions (
  book_id TEXT NOT NULL REFERENCES reading_states(book_id) ON DELETE CASCADE,
  ordinal INTEGER NOT NULL, payload TEXT NOT NULL CHECK(json_valid(payload)),
  PRIMARY KEY(book_id,ordinal)
) STRICT;
CREATE TABLE library_archive (
  id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('model-output','annotation')),
  role_id TEXT, role_kind TEXT NOT NULL DEFAULT 'char' CHECK(role_kind='char'),
  payload TEXT NOT NULL CHECK(json_valid(payload)), FOREIGN KEY(role_kind,role_id) REFERENCES profiles(kind,id)
) STRICT;
CREATE INDEX library_archive_scope ON library_archive(kind,role_id,ordinal);
CREATE TABLE media_references (
  id TEXT PRIMARY KEY, owner_kind TEXT NOT NULL, owner_id TEXT NOT NULL, owner_sub TEXT NOT NULL DEFAULT '',
  field TEXT NOT NULL CHECK(json_valid(field)),
  role_id TEXT, role_kind TEXT NOT NULL DEFAULT 'char' CHECK(role_kind='char'),
  revision INTEGER NOT NULL CHECK(revision>0), state TEXT NOT NULL CHECK(state IN ('published','unavailable','deleted')),
  object_id TEXT REFERENCES media_objects(id), reason TEXT,
  prior_objects TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(prior_objects)),
  UNIQUE(owner_kind,owner_id,owner_sub,field),
  CHECK(state<>'published' OR object_id IS NOT NULL),
  FOREIGN KEY(role_kind,role_id) REFERENCES profiles(kind,id)
) STRICT;
CREATE INDEX library_reference_owner ON media_references(owner_kind,owner_id,owner_sub,state);
CREATE INDEX library_reference_objects ON media_references(object_id);
`;

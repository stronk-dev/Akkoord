-- First-cut schema (DESIGN.md §7).
-- Timestamps are unix seconds. Tokens are stored only as SHA-256 hashes.

CREATE TABLE workspaces (
  id         INTEGER PRIMARY KEY,
  name       TEXT    NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE members (
  id           INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  display_name TEXT    NOT NULL,
  created_at   INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX members_workspace ON members(workspace_id);

CREATE TABLE invites (
  token_hash   BLOB    PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  created_by   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at   INTEGER NOT NULL DEFAULT (unixepoch()),
  expires_at   INTEGER,
  max_uses     INTEGER,
  uses         INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;

CREATE TABLE sessions (
  token_hash   BLOB    PRIMARY KEY,
  member_id    INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  created_at   INTEGER NOT NULL DEFAULT (unixepoch()),
  last_seen_at INTEGER NOT NULL DEFAULT (unixepoch())
) WITHOUT ROWID;
CREATE INDEX sessions_member ON sessions(member_id);

CREATE TABLE voicing_sheets (
  id           INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name         TEXT    NOT NULL,
  body_json    TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(body_json)),
  rev          INTEGER NOT NULL DEFAULT 1, -- optimistic concurrency: save must name current rev
  created_at   INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at   INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX voicing_sheets_workspace ON voicing_sheets(workspace_id);

-- title/key/capo are a cache of the head revision's metadata, written in the
-- same transaction as the revision. The revision body is the source of truth.
CREATE TABLE songs (
  id               INTEGER PRIMARY KEY,
  workspace_id     INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  title            TEXT    NOT NULL DEFAULT '',
  key              TEXT    NOT NULL DEFAULT '',
  capo             INTEGER NOT NULL DEFAULT 0,
  voicing_sheet_id INTEGER REFERENCES voicing_sheets(id) ON DELETE SET NULL,
  head_revision_id INTEGER REFERENCES revisions(id),
  created_at       INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX songs_workspace ON songs(workspace_id);

CREATE TABLE revisions (
  id         INTEGER PRIMARY KEY,
  song_id    INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  parent_id  INTEGER REFERENCES revisions(id),
  author_id  INTEGER REFERENCES members(id) ON DELETE SET NULL,
  body       TEXT    NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX revisions_song ON revisions(song_id, id);

CREATE TABLE setlists (
  id           INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name         TEXT    NOT NULL,
  body_json    TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(body_json)),
  rev          INTEGER NOT NULL DEFAULT 1,
  created_at   INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at   INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX setlists_workspace ON setlists(workspace_id);

CREATE TABLE share_links (
  token_hash   BLOB    PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind         TEXT    NOT NULL CHECK (kind IN ('song', 'voicing_sheet', 'setlist')),
  target_id    INTEGER NOT NULL,
  rights       TEXT    NOT NULL CHECK (rights IN ('view', 'edit', 'public-scat')),
  created_by   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at   INTEGER NOT NULL DEFAULT (unixepoch()),
  expires_at   INTEGER
) WITHOUT ROWID;
CREATE INDEX share_links_target ON share_links(kind, target_id);

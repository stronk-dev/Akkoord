-- Planner: availability per member per day part, roles, events, calendar feed.
-- No answer = no availability row.
CREATE TABLE availability (
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  member_id    INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  day          TEXT    NOT NULL, -- YYYY-MM-DD
  part         TEXT    NOT NULL CHECK (part IN ('middag', 'avond')),
  answer       TEXT    NOT NULL CHECK (answer IN ('kan', 'misschien', 'niet')),
  updated_at   INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (member_id, day, part)
) WITHOUT ROWID;
CREATE INDEX availability_day ON availability(workspace_id, day);

CREATE TABLE member_roles (
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  role      TEXT    NOT NULL,
  PRIMARY KEY (member_id, role)
) WITHOUT ROWID;

-- Roles that must be covered by someone who can for a day part to be "green".
CREATE TABLE required_roles (
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  role         TEXT    NOT NULL,
  PRIMARY KEY (workspace_id, role)
) WITHOUT ROWID;

CREATE TABLE events (
  id           INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  day          TEXT    NOT NULL,
  part         TEXT    NOT NULL CHECK (part IN ('middag', 'avond')),
  kind         TEXT    NOT NULL CHECK (kind IN ('repetitie', 'optreden')),
  start        TEXT, -- HH:MM
  place        TEXT    NOT NULL DEFAULT '',
  note         TEXT    NOT NULL DEFAULT '',
  setlist_id   INTEGER REFERENCES setlists(id) ON DELETE SET NULL,
  created_by   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  updated_by   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  rev          INTEGER NOT NULL DEFAULT 1,
  created_at   INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at   INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX events_day ON events(workspace_id, day);

-- Secret .ics subscription URL per band; only the hash is stored.
CREATE TABLE calendar_feeds (
  token_hash   BLOB    PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  created_by   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at   INTEGER NOT NULL DEFAULT (unixepoch())
) WITHOUT ROWID;
CREATE INDEX calendar_feeds_workspace ON calendar_feeds(workspace_id);

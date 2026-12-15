-- One conversation model (DESIGN §10). Every discussion in the app is a
-- conversation with messages: band channels (Algemeen, Kroeg), Overleg
-- subject threads and add/drop proposals, a song's (section's) discussion,
-- agenda-item notes, a recording's discussion (its timed comments are the
-- messages that carry a position), and the channels of a space shared between
-- bands. threads/comments/thread_reads/thread_votes (0015) and
-- recording_comments (0016) move in here and are dropped.
--
-- Audience (scope), checked in one place in the store (CanSeeConversation),
-- tier-aware (members.tier comes later; today everyone is a "lid"):
--   band     lid + invaller of workspace_id (a recording anchor: whoever may see the recording)
--   internal lid only (proposals; channels the band marks internal)
--   aanhang  lid + invaller + aanhang (the "Aanhang" channel)
--   private  the members listed in conversation_members (same band)
--   space    lid + invaller of every band in space_id (workspace_id is NULL)

-- ---------- bands meeting bands ----------

-- A shared space: bands on this server talking without a WhatsApp group.
CREATE TABLE spaces (
  id            INTEGER PRIMARY KEY,
  name          TEXT    NOT NULL,
  created_by_ws INTEGER REFERENCES workspaces(id) ON DELETE SET NULL,
  created_by    INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at    INTEGER NOT NULL -- unix ms
);

-- The bands in a space; accepted_by is the member who accepted on behalf of
-- the band (the creator for the creating band). The name is kept for when the
-- member is gone.
CREATE TABLE space_bands (
  space_id      INTEGER NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  workspace_id  INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  accepted_by   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  accepted_name TEXT    NOT NULL DEFAULT '',
  joined_at     INTEGER NOT NULL, -- unix ms
  PRIMARY KEY (space_id, workspace_id)
) WITHOUT ROWID;
CREATE INDEX space_bands_ws ON space_bands(workspace_id);

-- Single-use invite links for another band (token stored as SHA-256).
CREATE TABLE space_invites (
  id         INTEGER PRIMARY KEY,
  space_id   INTEGER NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  token_hash BLOB    NOT NULL UNIQUE,
  created_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL, -- unix ms
  expires_at INTEGER NOT NULL, -- unix ms
  used_by_ws INTEGER REFERENCES workspaces(id) ON DELETE SET NULL,
  used_at    INTEGER
);

-- Something a band explicitly shared into a space: the only way band data
-- crosses bands. Cards in space messages point here, never at the band row.
-- seed: random, the scat seed of a shared song (never shown to anyone).
CREATE TABLE space_items (
  id           INTEGER PRIMARY KEY,
  space_id     INTEGER NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind         TEXT    NOT NULL CHECK (kind IN ('song', 'setlist', 'event', 'recording')),
  ref_id       INTEGER NOT NULL,
  chapter      TEXT    NOT NULL DEFAULT '',
  seed         TEXT    NOT NULL,
  shared_by    INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at   INTEGER NOT NULL -- unix ms
);
CREATE INDEX space_items_space ON space_items(space_id);

-- Opt-in directory entry. Off until a member switches it on.
CREATE TABLE band_profiles (
  workspace_id INTEGER PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  listed       INTEGER NOT NULL DEFAULT 0,
  city         TEXT    NOT NULL DEFAULT '',
  style        TEXT    NOT NULL DEFAULT '',
  about        TEXT    NOT NULL DEFAULT '',
  updated_at   INTEGER NOT NULL
);

-- A request from one band to another, from the directory. Accepting makes a space.
CREATE TABLE band_connections (
  id           INTEGER PRIMARY KEY,
  from_ws      INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  to_ws        INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  requested_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
  note         TEXT    NOT NULL DEFAULT '',
  state        TEXT    NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'accepted', 'declined')),
  decided_by   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at   INTEGER NOT NULL, -- unix ms
  decided_at   INTEGER,
  space_id     INTEGER REFERENCES spaces(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX band_connections_open ON band_connections(from_ws, to_ws) WHERE state = 'pending';
CREATE INDEX band_connections_to ON band_connections(to_ws, state);

-- workspace_id blocked blocked_ws: no requests, invites or directory listing either way.
CREATE TABLE band_blocks (
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  blocked_ws   INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  created_by   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at   INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, blocked_ws)
) WITHOUT ROWID;

-- ---------- conversations ----------

CREATE TABLE conversations (
  id            INTEGER PRIMARY KEY,
  scope         TEXT    NOT NULL DEFAULT 'band' CHECK (scope IN ('band', 'internal', 'aanhang', 'private', 'space')),
  workspace_id  INTEGER REFERENCES workspaces(id) ON DELETE CASCADE,
  space_id      INTEGER REFERENCES spaces(id) ON DELETE CASCADE,
  kind          TEXT    NOT NULL DEFAULT 'topic' CHECK (kind IN ('channel', 'topic', 'add', 'drop')),
  title         TEXT    NOT NULL,
  -- Optional anchor.
  song_id       INTEGER REFERENCES songs(id) ON DELETE CASCADE,
  section       TEXT    NOT NULL DEFAULT '',
  setlist_id    INTEGER REFERENCES setlists(id) ON DELETE SET NULL,
  event_id      INTEGER REFERENCES events(id) ON DELETE SET NULL,
  item          TEXT    NOT NULL DEFAULT '', -- the agenda item whose notes this collects
  recording_id  INTEGER REFERENCES recordings(id) ON DELETE CASCADE,
  space_item_id INTEGER REFERENCES space_items(id) ON DELETE CASCADE,
  -- Proposals to add a song.
  artist        TEXT    NOT NULL DEFAULT '',
  link          TEXT    NOT NULL DEFAULT '',
  created_by    INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at    INTEGER NOT NULL, -- unix ms
  last_at       INTEGER NOT NULL, -- unix ms: newest message, or the creation
  closed_at     INTEGER,          -- proposals
  closed_by     INTEGER REFERENCES members(id) ON DELETE SET NULL,
  outcome       TEXT CHECK (outcome IN ('applied', 'closed')),
  archived_at   INTEGER,          -- channels
  CHECK ((scope = 'space') = (space_id IS NOT NULL)),
  CHECK ((scope = 'space') = (workspace_id IS NULL)),
  CHECK (scope != 'space' OR (song_id IS NULL AND setlist_id IS NULL AND event_id IS NULL AND recording_id IS NULL)),
  CHECK (scope = 'space' OR space_item_id IS NULL),
  -- Anything anchored to band material (songs carry lyrics) is for lid/invaller at most.
  CHECK (scope != 'aanhang' OR (song_id IS NULL AND setlist_id IS NULL AND event_id IS NULL AND recording_id IS NULL))
);
CREATE INDEX conversations_ws ON conversations(workspace_id, last_at);
CREATE INDEX conversations_space ON conversations(space_id, last_at);
CREATE INDEX conversations_song ON conversations(song_id);
CREATE UNIQUE INDEX conversations_item ON conversations(event_id, item) WHERE item != '';
CREATE UNIQUE INDEX conversations_recording ON conversations(recording_id) WHERE recording_id IS NOT NULL;
CREATE UNIQUE INDEX conversations_space_item ON conversations(space_item_id) WHERE space_item_id IS NOT NULL;

-- Scope private: who is in it.
CREATE TABLE conversation_members (
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  member_id       INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  PRIMARY KEY (conversation_id, member_id)
) WITHOUT ROWID;

-- A message. workspace_id is the author's band (in a space, bands mix).
-- parent_id: a reply (one level: a reply to a reply points at the root).
-- at/at_end: a position inside the anchor (a recording: seconds; end for a range).
-- card_json: a live reference ({"kind":"song","id":3}; in a space {"kind":"song","item":7}),
-- resolved for the viewer at read time, never a copy.
-- event_id/item: an agenda note's rehearsal and item. deleted: blanked (kept for its replies).
CREATE TABLE messages (
  id              INTEGER PRIMARY KEY,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  workspace_id    INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  author_id       INTEGER REFERENCES members(id) ON DELETE SET NULL,
  parent_id       INTEGER REFERENCES messages(id) ON DELETE SET NULL,
  body            TEXT    NOT NULL,
  card_json       TEXT    NOT NULL DEFAULT '',
  at              REAL,
  at_end          REAL,
  section         TEXT    NOT NULL DEFAULT '',
  event_id        INTEGER REFERENCES events(id) ON DELETE SET NULL,
  item            TEXT    NOT NULL DEFAULT '',
  promoted_rev    INTEGER,
  deleted         INTEGER NOT NULL DEFAULT 0,
  created_at      INTEGER NOT NULL, -- unix ms
  edited_at       INTEGER,          -- unix ms
  updated_at      INTEGER NOT NULL  -- unix ms: any change (edit, delete, reaction), for live sync
);
CREATE INDEX messages_conv ON messages(conversation_id, id);
CREATE INDEX messages_updated ON messages(conversation_id, updated_at);
CREATE INDEX messages_event ON messages(event_id);
CREATE INDEX messages_parent ON messages(parent_id) WHERE parent_id IS NOT NULL;

-- Reactions: a small fixed set of keys (validated by the server).
CREATE TABLE message_reactions (
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  member_id  INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  reaction   TEXT    NOT NULL,
  at         INTEGER NOT NULL,
  PRIMARY KEY (message_id, member_id, reaction)
) WITHOUT ROWID;

CREATE TABLE conversation_reads (
  member_id       INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  seen_at         INTEGER NOT NULL, -- unix ms
  PRIMARY KEY (member_id, conversation_id)
) WITHOUT ROWID;

CREATE TABLE conversation_votes (
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  member_id       INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  choice          TEXT    NOT NULL CHECK (choice IN ('ja', 'nee', 'neutraal')),
  at              INTEGER NOT NULL,
  PRIMARY KEY (conversation_id, member_id)
) WITHOUT ROWID;

-- In-app notices (no push, no email): mentions, replies to you, items shared
-- into a space, connection requests, a band joining a space.
CREATE TABLE notices (
  id              INTEGER PRIMARY KEY,
  member_id       INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  kind            TEXT    NOT NULL CHECK (kind IN ('mention', 'reply', 'share', 'connect', 'space')),
  conversation_id INTEGER REFERENCES conversations(id) ON DELETE CASCADE,
  message_id      INTEGER REFERENCES messages(id) ON DELETE CASCADE,
  connection_id   INTEGER REFERENCES band_connections(id) ON DELETE CASCADE,
  space_id        INTEGER REFERENCES spaces(id) ON DELETE CASCADE,
  by_member       INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at      INTEGER NOT NULL, -- unix ms
  read_at         INTEGER
);
CREATE INDEX notices_member ON notices(member_id, id);

-- ---------- move the old tables in ----------

INSERT INTO conversations(id, scope, workspace_id, kind, title, song_id, section, setlist_id, event_id, item, artist, link,
    created_by, created_at, last_at, closed_at, closed_by, outcome)
  SELECT id, CASE WHEN kind = 'topic' THEN 'band' ELSE 'internal' END, workspace_id, kind, title, song_id, section, setlist_id, event_id, item, artist, link,
    created_by, created_at, last_at, closed_at, closed_by, outcome FROM threads;

INSERT INTO messages(id, conversation_id, workspace_id, author_id, body, section, event_id, item, promoted_rev, created_at, edited_at, updated_at)
  SELECT id, thread_id, workspace_id, author_id, body, section, event_id, item, promoted_rev, created_at, edited_at, coalesce(edited_at, created_at)
  FROM comments WHERE thread_id IS NOT NULL;

INSERT INTO conversation_reads(member_id, conversation_id, seen_at) SELECT member_id, thread_id, seen_at FROM thread_reads;
INSERT INTO conversation_votes(conversation_id, member_id, choice, at) SELECT thread_id, member_id, choice, at FROM thread_votes;

-- A recording's timed comments become the messages (with a position) of the
-- recording's conversation. Ids are offset past the old comments so they
-- cannot collide; replies keep pointing at their (offset) parent.
INSERT INTO conversations(scope, workspace_id, kind, title, recording_id, created_by, created_at, last_at)
  SELECT 'band', r.workspace_id, 'topic', r.name, r.id, r.uploaded_by, r.created_at * 1000,
    (SELECT max(c.created_at) * 1000 FROM recording_comments c WHERE c.recording_id = r.id)
  FROM recordings r WHERE EXISTS (SELECT 1 FROM recording_comments c WHERE c.recording_id = r.id);

INSERT INTO messages(id, conversation_id, workspace_id, author_id, parent_id, body, at, deleted, created_at, edited_at, updated_at)
  SELECT (SELECT coalesce(max(id), 0) FROM comments) + c.id, v.id, c.workspace_id, c.member_id,
    CASE WHEN c.parent_id IS NULL THEN NULL ELSE (SELECT coalesce(max(id), 0) FROM comments) + c.parent_id END,
    c.body, c.at, c.deleted, c.created_at * 1000,
    CASE WHEN c.updated_at > c.created_at + 5 THEN c.updated_at * 1000 END, c.updated_at * 1000
  FROM recording_comments c JOIN conversations v ON v.recording_id = c.recording_id
  ORDER BY c.parent_id IS NOT NULL, c.id;

-- Every band starts with three channels: Algemeen and Kroeg (the band),
-- Aanhang (the band and its aanhang: partners, crew).
INSERT INTO conversations(scope, workspace_id, kind, title, created_at, last_at)
  SELECT t.scope, w.id, 'channel', t.title, CAST(unixepoch('subsec') * 1000 AS INTEGER), CAST(unixepoch('subsec') * 1000 AS INTEGER)
  FROM workspaces w, (SELECT 1 AS n, 'Algemeen' AS title, 'band' AS scope UNION ALL SELECT 2, 'Kroeg', 'band' UNION ALL SELECT 3, 'Aanhang', 'aanhang') t
  ORDER BY w.id, t.n;

DROP TRIGGER events_drop_topic_threads;
CREATE TRIGGER events_drop_topic_conversations BEFORE DELETE ON events BEGIN
  DELETE FROM conversations WHERE event_id = old.id AND item != '' AND song_id IS NULL;
END;

DROP TABLE thread_votes;
DROP TABLE thread_reads;
DROP TABLE comments;
DROP TABLE threads;
DROP TABLE recording_comments;

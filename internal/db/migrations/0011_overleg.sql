-- Overleg: rehearsal agendas, song threads (comments) and polls. Band-only.
-- None of this is song text: notes only enter a song through a normal save.

-- One agenda per planner event (a rehearsal). Body is validated JSON owned by
-- the server package: {"current": "<item id>", "items": [...]}; rev as for setlists.
CREATE TABLE agendas (
  event_id     INTEGER PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  body_json    TEXT    NOT NULL CHECK (json_valid(body_json)),
  rev          INTEGER NOT NULL DEFAULT 1,
  updated_by   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  updated_at   INTEGER NOT NULL DEFAULT (unixepoch())
);

-- Comments on a song (optionally one section) and notes on an agenda item.
-- A note on a song item is both: it shows in the rehearsal and in the song's thread.
CREATE TABLE comments (
  id           INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  song_id      INTEGER REFERENCES songs(id) ON DELETE CASCADE,
  section      TEXT    NOT NULL DEFAULT '',
  event_id     INTEGER REFERENCES events(id) ON DELETE SET NULL,
  item         TEXT    NOT NULL DEFAULT '', -- agenda item id
  author_id    INTEGER REFERENCES members(id) ON DELETE SET NULL,
  body         TEXT    NOT NULL,
  promoted_rev INTEGER, -- the song revision that took this note in as "> ..."
  created_at   INTEGER NOT NULL, -- unix ms
  edited_at    INTEGER           -- unix ms
);
CREATE INDEX comments_song ON comments(song_id, created_at);
CREATE INDEX comments_event ON comments(event_id);
-- A topic note (no song) has no home once its rehearsal is gone.
CREATE TRIGGER events_drop_topic_notes BEFORE DELETE ON events BEGIN
  DELETE FROM comments WHERE event_id = old.id AND song_id IS NULL;
END;

-- Per member, per song: when the thread was last read (unix ms).
CREATE TABLE comment_reads (
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  song_id   INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  seen_at   INTEGER NOT NULL,
  PRIMARY KEY (member_id, song_id)
) WITHOUT ROWID;

-- Polls: a question with options, on a song or on its own. One vote per member.
-- Closes when the quorum is reached (meerderheid: one option has more than half
-- of the members; iedereen: every member voted), at the deadline, or by hand.
-- options_json: [{"label": "...", "status": "oefenen"?}]; a status option moves
-- the song in the funnel when it wins (applied_at records that it was done).
CREATE TABLE polls (
  id           INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  song_id      INTEGER REFERENCES songs(id) ON DELETE CASCADE,
  question     TEXT    NOT NULL,
  options_json TEXT    NOT NULL CHECK (json_valid(options_json)),
  quorum       TEXT    NOT NULL CHECK (quorum IN ('meerderheid', 'iedereen')),
  deadline     INTEGER, -- unix seconds
  created_by   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at   INTEGER NOT NULL DEFAULT (unixepoch()),
  closed_at    INTEGER,
  closed_by    TEXT, -- 'quorum' | 'deadline' | 'hand'
  result       INTEGER, -- winning option index; NULL when closed without a winner
  applied_at   INTEGER
);
CREATE INDEX polls_workspace ON polls(workspace_id, closed_at);
CREATE INDEX polls_song ON polls(song_id);

CREATE TABLE poll_votes (
  poll_id   INTEGER NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  choice    INTEGER NOT NULL,
  at        INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (poll_id, member_id)
) WITHOUT ROWID;

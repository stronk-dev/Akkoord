-- Practice: personal ratings ("hoe ging het?") and chord-change drill scores,
-- plus the scheduling state per member x song x section. Section '' is the
-- whole song. Everything here is private to the member who practised.
CREATE TABLE practice_log (
  id           INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  member_id    INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  song_id      INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  section      TEXT    NOT NULL DEFAULT '',
  kind         TEXT    NOT NULL CHECK (kind IN ('rating', 'drill')),
  rating       INTEGER CHECK (rating BETWEEN 1 AND 4), -- 1 opnieuw, 2 moeilijk, 3 goed, 4 makkelijk
  change       TEXT    NOT NULL DEFAULT '', -- drill: "Am>F"
  bpm          INTEGER NOT NULL DEFAULT 0,
  count        INTEGER NOT NULL DEFAULT 0, -- drill: clean changes counted
  seconds      INTEGER NOT NULL DEFAULT 0, -- drill length, or practice time for a rating
  at           INTEGER NOT NULL -- unix seconds
);
CREATE INDEX practice_log_member ON practice_log(member_id, at);

CREATE TABLE practice_items (
  member_id    INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  song_id      INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  section      TEXT    NOT NULL DEFAULT '',
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  due          INTEGER NOT NULL, -- unix seconds
  interval     REAL    NOT NULL, -- days
  ease         REAL    NOT NULL,
  reps         INTEGER NOT NULL DEFAULT 0, -- successful reviews in a row
  lapses       INTEGER NOT NULL DEFAULT 0,
  last_at      INTEGER NOT NULL,
  last_rating  INTEGER NOT NULL,
  PRIMARY KEY (member_id, song_id, section)
) WITHOUT ROWID;

-- Played log ("Gespeeld"): what the band actually played, when and where.
-- Each entry is a frozen snapshot: song titles, head revision ids and the
-- per-gig transpose/capo are copied in, so later edits to songs or setlists
-- never rewrite history. Songs are soft-deleted, so song_id keeps pointing.
CREATE TABLE played (
  id           INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  day          TEXT    NOT NULL, -- YYYY-MM-DD
  kind         TEXT    NOT NULL CHECK (kind IN ('optreden', 'repetitie')),
  place        TEXT    NOT NULL DEFAULT '',
  note         TEXT    NOT NULL DEFAULT '',
  setlist_id   INTEGER REFERENCES setlists(id) ON DELETE SET NULL,
  setlist_name TEXT    NOT NULL DEFAULT '', -- frozen
  event_id     INTEGER REFERENCES events(id) ON DELETE SET NULL,
  created_by   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  rev          INTEGER NOT NULL DEFAULT 1,
  created_at   INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at   INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX played_day ON played(workspace_id, day);

CREATE TABLE played_songs (
  played_id   INTEGER NOT NULL REFERENCES played(id) ON DELETE CASCADE,
  pos         INTEGER NOT NULL,
  song_id     INTEGER NOT NULL,
  revision_id INTEGER, -- the song's head revision when it was logged
  title       TEXT    NOT NULL,
  artist      TEXT    NOT NULL DEFAULT '',
  key         TEXT    NOT NULL DEFAULT '',
  transpose   INTEGER NOT NULL DEFAULT 0,
  capo        INTEGER, -- NULL: the song's own capo
  encore      INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (played_id, pos)
) WITHOUT ROWID;
CREATE INDEX played_songs_song ON played_songs(song_id);

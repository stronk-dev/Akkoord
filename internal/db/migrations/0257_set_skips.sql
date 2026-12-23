-- Songs skipped tonight on Podium (S55). Overslaan (E90, changed by S43)
-- skips a song for one night and leaves the standing set as it is; the
-- stage tells the band which songs of a set it skipped on which session
-- day, so Gespeeld afterwards does not propose them as played and a gig
-- whose set held them does not make them Klaar. An undo deletes the row.
-- A band child through its set: deleting the set deletes its skips.
CREATE TABLE set_skips (
  setlist_id INTEGER NOT NULL REFERENCES setlists(id) ON DELETE CASCADE,
  day        TEXT    NOT NULL, -- YYYY-MM-DD, the session day (until 04:00 the evening before)
  song_id    INTEGER NOT NULL,
  at         INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (setlist_id, day, song_id)
) WITHOUT ROWID;

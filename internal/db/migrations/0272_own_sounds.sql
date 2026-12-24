-- A keys player's own sound per band cue (W80, DESIGN §4 "Part cues"): the
-- band writes the sound it wants in the song text ("> Toetsen: orgel"); the
-- patch number or name on the player's own keyboard is personal, like the
-- private pen (§4d) and Bekijken (song_views): only its member sees it, it is
-- never part of the song, its revisions, the band export or a print for
-- someone else. cue is the band's word as soundKey() keeps it (lower case,
-- single spaces), so the patch follows the word wherever the text puts it.
CREATE TABLE own_sounds (
  member_id  INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  song_id    INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  cue        TEXT    NOT NULL CHECK (length(cue) BETWEEN 1 AND 40),
  patch      TEXT    NOT NULL CHECK (length(patch) BETWEEN 1 AND 40),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (member_id, song_id, cue)
) WITHOUT ROWID;
CREATE INDEX own_sounds_song ON own_sounds(song_id);

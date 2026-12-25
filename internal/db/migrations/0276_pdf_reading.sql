-- A PDF as a member's reading view of a song (M29, DESIGN §13, UX §4b3):
-- a lid who reads from an arranger's PDF (horns, keys, a stand-in's own
-- chart) picks one of the song's PDF attachments as how they read that song
-- on Podium and in the set. Personal like song_views: only its member sees
-- it, the song text stays the band's source for everyone else, and it never
-- travels with a band move. Removing the attachment removes the choice.
CREATE TABLE song_readings (
  member_id  INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  song_id    INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  file_id    INTEGER NOT NULL REFERENCES song_files(id) ON DELETE CASCADE,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (member_id, song_id)
) WITHOUT ROWID;
CREATE INDEX song_readings_song ON song_readings(song_id);
CREATE INDEX song_readings_file ON song_readings(file_id);
-- Vervangen (M30): a corrected PDF takes the attachment's place. rev counts
-- the replacements, so a device that kept the old pages fetches the new ones
-- and the member's own pen knows the pages changed.
ALTER TABLE song_files ADD COLUMN rev INTEGER NOT NULL DEFAULT 1;

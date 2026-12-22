-- Band labels on a song and the facts the repertoire filters read (E87;
-- DESIGN §4 "Labels and filters"). A label is the band's own word for a
-- song ("vloervuller", "rustig", "jaren 80"): band data beside the song,
-- like its status, never in the song text, so setting one makes no
-- revision. fold is the label in lower case with single spaces, unique per
-- song; tag keeps the band's spelling. A label exists only on songs: one
-- nobody uses any more is simply gone.
CREATE TABLE song_tags (
 song_id INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
 fold TEXT NOT NULL,
 tag TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 PRIMARY KEY (song_id, fold)
) WITHOUT ROWID;
CREATE INDEX song_tags_fold ON song_tags(fold);

-- Tempo (bpm, whole) and length (seconds) of the head revision, cached
-- like key and capo for the list; 0 when the text has none. Filled for
-- existing songs by the migration's backfill (internal/db/songfacts.go).
ALTER TABLE songs ADD COLUMN tempo INTEGER NOT NULL DEFAULT 0;
ALTER TABLE songs ADD COLUMN duration INTEGER NOT NULL DEFAULT 0;

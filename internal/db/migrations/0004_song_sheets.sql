-- A song's own grepenset (chord -> grip, optionally per section) is a voicing
-- sheet tied to the song; loose sheets (song_id NULL) are "collecties".
ALTER TABLE voicing_sheets ADD COLUMN song_id INTEGER REFERENCES songs(id) ON DELETE CASCADE;
-- Band workflow, mirroring the band's folders.
ALTER TABLE songs ADD COLUMN status TEXT NOT NULL DEFAULT 'uitzoeken'
  CHECK (status IN ('uitzoeken', 'suggestie', 'oefenen', 'klaar'));

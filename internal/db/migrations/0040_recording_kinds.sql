-- Loose recordings and song tracks ("Sporen", docs/TRACKS.md, DESIGN §9).
-- A recording is no longer always a session: a member can upload a take made
-- at home, or a track that belongs to a song.
--
-- kind        session (default: every recording so far, a night's recorder
--             file or a take published from one) | home (a take of ours, made
--             at home) | original (the source track) | backing (instrumental) |
--             karaoke | stem (one part of a song: bass, drums, vocals).
-- song_id     the song a loose recording or track belongs to (NULL for a
--             session: its chapters link songs). The server keeps the loose
--             recording's chapters on this song.
-- stem_group  stems that belong together share this key (8-16 [a-z0-9]);
-- stem_label  names the part ("Bas", "Drums").
-- own_work    the "eigen werk" tick: the band made it. Only own work may ever
--             leave the band (spaces, a public profile, another band's copy
--             of the song). original, backing and karaoke never do, whatever
--             the tick (other artists' tracks stay inside the band, like lyrics).
--
-- Everything else (upload, chunks, proxies, peaks, privacy: private until
-- shared with the band) is the recordings pipeline as it is.
ALTER TABLE recordings ADD COLUMN kind TEXT NOT NULL DEFAULT 'session'
  CHECK (kind IN ('session', 'home', 'original', 'backing', 'karaoke', 'stem'));
ALTER TABLE recordings ADD COLUMN song_id INTEGER REFERENCES songs(id) ON DELETE SET NULL;
ALTER TABLE recordings ADD COLUMN stem_group TEXT;
ALTER TABLE recordings ADD COLUMN stem_label TEXT NOT NULL DEFAULT '';
ALTER TABLE recordings ADD COLUMN own_work INTEGER NOT NULL DEFAULT 0;
CREATE INDEX recordings_song_tracks ON recordings(workspace_id, song_id) WHERE song_id IS NOT NULL;

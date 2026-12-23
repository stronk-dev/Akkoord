-- Band ink history (S59, J11 decision 3): a stroke on the band layer that a
-- member gums away while someone else drew it is kept here for 30 days, so
-- the toast's Ongedaan maken and the song's Geschiedenis can bring it back.
-- Strokes on the band layer carry their drawer as "a" (a member id, stamped
-- by the server); a stroke from before this has none and counts as someone
-- else's. Your own strokes go as before. The nightly sweep purges rows after
-- 30 days (store.InkErasedKeep).
CREATE TABLE ink_erased (
  id         INTEGER PRIMARY KEY,
  song_id    INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  stroke_id  TEXT NOT NULL,
  stroke     TEXT NOT NULL, -- the stroke's JSON as it was on the band layer
  author     INTEGER REFERENCES members(id) ON DELETE SET NULL, -- who drew it; NULL unknown
  erased_by  INTEGER REFERENCES members(id) ON DELETE SET NULL,
  erased_at  INTEGER NOT NULL -- unix ms; one save's strokes share it
);
CREATE INDEX ink_erased_song ON ink_erased(song_id, erased_at);
CREATE INDEX ink_erased_at ON ink_erased(erased_at);

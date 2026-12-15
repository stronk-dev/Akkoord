-- Stylus ink on a song's sheet: one layer per member plus a shared band layer
-- (layer 0). Strokes are JSON anchored to section/line keys (docs/UX.md §4c).
CREATE TABLE ink (
  song_id    INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  layer      INTEGER NOT NULL, -- member id, 0 = band
  strokes    TEXT NOT NULL DEFAULT '[]',
  rev        INTEGER NOT NULL DEFAULT 1,
  updated_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (song_id, layer)
);

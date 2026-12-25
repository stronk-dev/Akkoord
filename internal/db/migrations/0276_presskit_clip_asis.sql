-- The press kit's clip as-is (M63, band leader's decision 25 Dec 2026): the
-- clip plays its public source as it is, audio as audio and video as video,
-- from clip_start to the end, with no 30 s cap. A public replay of the band
-- ('replay', clip_id is its stream) joins a public release and a take
-- marked Openbaar as a source. SQLite cannot widen a CHECK in place, so the
-- table is rebuilt with the same rows. Provisional number: allocated at
-- integration.
CREATE TABLE new_band_presskits (
  workspace_id INTEGER PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  kit_on       INTEGER NOT NULL DEFAULT 0 CHECK (kit_on IN (0, 1)),
  show_bio     INTEGER NOT NULL DEFAULT 0 CHECK (show_bio IN (0, 1)),
  show_photos  INTEGER NOT NULL DEFAULT 0 CHECK (show_photos IN (0, 1)),
  show_tracks  INTEGER NOT NULL DEFAULT 0 CHECK (show_tracks IN (0, 1)),
  show_live    INTEGER NOT NULL DEFAULT 0 CHECK (show_live IN (0, 1)),
  show_plot    INTEGER NOT NULL DEFAULT 0 CHECK (show_plot IN (0, 1)),
  show_contact INTEGER NOT NULL DEFAULT 0 CHECK (show_contact IN (0, 1)),
  contact_text TEXT    NOT NULL DEFAULT '',
  contact_at   INTEGER,                   -- unix ms, when contact_text last changed
  updated_by   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  updated_at   INTEGER NOT NULL,          -- unix ms
  clip_kind    TEXT    NOT NULL DEFAULT '' CHECK (clip_kind IN ('', 'release', 'take', 'replay')),
  clip_id      INTEGER NOT NULL DEFAULT 0,
  clip_start   INTEGER NOT NULL DEFAULT 0 CHECK (clip_start >= 0)
);
INSERT INTO new_band_presskits(workspace_id, kit_on, show_bio, show_photos, show_tracks, show_live, show_plot, show_contact, contact_text, contact_at, updated_by, updated_at, clip_kind, clip_id, clip_start)
  SELECT workspace_id, kit_on, show_bio, show_photos, show_tracks, show_live, show_plot, show_contact, contact_text, contact_at, updated_by, updated_at, clip_kind, clip_id, clip_start FROM band_presskits;
DROP TABLE band_presskits;
ALTER TABLE new_band_presskits RENAME TO band_presskits;

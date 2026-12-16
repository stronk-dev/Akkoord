-- Bekijken (docs/EDITING.md): a member's personal view of a song, kept in
-- the account (every device), never part of the band's song. semis moves the
-- sounding pitch; capo (optional) replaces the capo the member plays with.
-- A setlist's gig transpose adds to semis on stage (gig plus personal).
CREATE TABLE song_views (
  member_id  INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  song_id    INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  semis      INTEGER NOT NULL DEFAULT 0 CHECK (semis BETWEEN -11 AND 11),
  capo       INTEGER CHECK (capo BETWEEN 0 AND 12),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (member_id, song_id)
) WITHOUT ROWID;

-- A revision may carry a short label of what kind of change it was, e.g.
-- "Getransponeerd −2". Labelled saves never merge with other autosaves.
ALTER TABLE revisions ADD COLUMN label TEXT NOT NULL DEFAULT '';

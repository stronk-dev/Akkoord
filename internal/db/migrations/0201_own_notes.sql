-- Own margin notes and the private pen layer (DESIGN §4d, P61 A/B/C): seen
-- only by their author. Both live apart from the band's song text, its
-- revisions and the shared ink layers, so nothing that reads those (exports,
-- the Overdracht, prints of others, live previews) can carry them.
--
-- ink_private: one member's private strokes on a song, the same stroke JSON
--   as ink.strokes, with its own rev for the base check.
-- margin_notes: a member's own kanttekening at one place in one version of a
--   song. row_id is the version row shown (songs.id; the song itself when it
--   has no versions), rev_id the revision whose source rows from_row..to_row
--   (the first and last sheet line; whole: the section of the header at
--   from_row) it is anchored to. No line text: a line can hold lyrics. A new
--   band revision leaves the row alone; the author's page places it again
--   when that is unambiguous and saves the new rev_id, otherwise the note
--   waits under Nog te plaatsen.
CREATE TABLE ink_private (
  song_id    INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  member_id  INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  strokes    TEXT NOT NULL DEFAULT '[]',
  rev        INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (song_id, member_id)
);
CREATE INDEX ink_private_member ON ink_private(member_id);

CREATE TABLE margin_notes (
  id         INTEGER PRIMARY KEY,
  song_id    INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  member_id  INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  row_id     INTEGER NOT NULL,
  rev_id     INTEGER NOT NULL,
  from_row   INTEGER NOT NULL CHECK (from_row >= 0),
  to_row     INTEGER NOT NULL CHECK (to_row >= from_row),
  whole      INTEGER NOT NULL DEFAULT 0 CHECK (whole IN (0, 1)),
  text       TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 200),
  rev        INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX margin_notes_song ON margin_notes(song_id, member_id);
CREATE INDEX margin_notes_member ON margin_notes(member_id);

-- A membership that ends (Overdracht, account deletion, In memoriam) takes
-- its private notes along: nobody else may read them, and the old member
-- id can no longer.
CREATE TRIGGER own_notes_end AFTER UPDATE OF tier, removed_at ON members
 WHEN new.tier = 'oud-lid' OR new.removed_at IS NOT NULL BEGIN
 DELETE FROM ink_private WHERE member_id = new.id;
 DELETE FROM margin_notes WHERE member_id = new.id;
END;

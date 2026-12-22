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

-- A membership that ends (Overdracht, an invaller's end, removal, account
-- deletion, In memoriam) hands the person's own notes to them first: the
-- store copies them into own_notes_left (their own export; a departure's
-- takeaway too) and only then removes them from the band
-- (store.leaveOwnNotesTx). Nobody else may read them.
--
-- own_notes_left: one membership's own notes as they were when it ended,
--   kept for the person's own account (account_id) only. notes is JSON:
--   eigen_inkt (song, title, strokes) and kanttekeningen (song, title,
--   section name, rows of the revision, text); never a line of the song.
--   member_id lets an In memoriam undo put them back. Account deletion
--   removes the rows.
CREATE TABLE own_notes_left (
  id         INTEGER PRIMARY KEY,
  account_id INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
  member_id  INTEGER NOT NULL,
  band       TEXT NOT NULL,
  left_at    INTEGER NOT NULL,
  notes      TEXT NOT NULL CHECK (json_valid(notes))
);
CREATE INDEX own_notes_left_account ON own_notes_left(account_id);
CREATE INDEX own_notes_left_member ON own_notes_left(member_id);

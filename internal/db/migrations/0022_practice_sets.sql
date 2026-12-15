-- Practice sets (docs/PRACTICE.md): collecties can be personal, and drills
-- are kept per grip shape so a remembered tempo carries across songs.

-- owner_id set: a personal collectie, seen only by that member. NULL: the
-- band's (every collectie before this migration). "Deel met de band" clears it.
ALTER TABLE voicing_sheets ADD COLUMN owner_id INTEGER REFERENCES members(id) ON DELETE CASCADE;
-- Where a snapshot came from: {"kind":"song"|"setlist"|"gig","id":N}. Never
-- sent through share links.
ALTER TABLE voicing_sheets ADD COLUMN source_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(source_json));

-- practice_log is rebuilt: a drill may come from a collectie instead of a
-- song, has a kind (wissel, reeks, door elkaar) and carries the shapes it
-- drilled. shapes '' = a row from before this migration; the app derives
-- its shapes from the song as it is now.
CREATE TABLE practice_log_new (
  id           INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  member_id    INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  song_id      INTEGER REFERENCES songs(id) ON DELETE SET NULL,
  sheet_id     INTEGER REFERENCES voicing_sheets(id) ON DELETE SET NULL,
  section      TEXT    NOT NULL DEFAULT '',
  kind         TEXT    NOT NULL DEFAULT 'drill' CHECK (kind IN ('drill', 'reeks', 'mix')),
  change       TEXT    NOT NULL DEFAULT '', -- label: "Am>F" or "G Em C D"
  shapes       TEXT    NOT NULL DEFAULT '', -- vorm keys (music/vorm.ts): a pair sorted, a loop in order
  bpm          INTEGER NOT NULL DEFAULT 0,
  count        INTEGER NOT NULL DEFAULT 0, -- no longer used (no scores); kept for old rows
  seconds      INTEGER NOT NULL DEFAULT 0,
  at           INTEGER NOT NULL
);
INSERT INTO practice_log_new(id, workspace_id, member_id, song_id, section, kind, change, bpm, count, seconds, at)
  SELECT id, workspace_id, member_id, song_id, section, 'drill', change, bpm, count, seconds, at
  FROM practice_log WHERE kind = 'drill';
DROP TABLE practice_log;
ALTER TABLE practice_log_new RENAME TO practice_log;
CREATE INDEX practice_log_member ON practice_log(member_id, at);

-- The practice list on a Lesbrief (H21, DESIGN §13a): what the pupils
-- practise for the next lesson, with the teacher's play-along recordings.
-- Fixed choices only: a position in the setlist, a section the public chart
-- shows, an instrument, repetitions and a practice tempo. Never free text,
-- never a pupil field, never attendance.
--
-- practice_for: the lesson day ('YYYY-MM-DD') the list is for, or '' for
-- "the next lesson" when the setlist has no confirmed date. practice_at:
-- when the list was last saved (the page shows it when there is no day, so
-- an old list is never presented as this week's). practice_rev: the
-- setlist revision the teacher checked it against.
ALTER TABLE lesson_brief_links ADD COLUMN practice_for TEXT NOT NULL DEFAULT '';
ALTER TABLE lesson_brief_links ADD COLUMN practice_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE lesson_brief_links ADD COLUMN practice_rev INTEGER NOT NULL DEFAULT 0;

-- take_slots: the next free audio slot of the link (/opname/{n} is slot+1).
-- A slot is never reused, so removing a recording can never point its old
-- URL at another one.
ALTER TABLE lesson_brief_links ADD COLUMN take_slots INTEGER NOT NULL DEFAULT 0;
UPDATE lesson_brief_links SET take_slots = coalesce((SELECT max(pos) + 1 FROM lesson_brief_takes t WHERE t.link_ref = lesson_brief_links.ref), 0);

-- Consent per recording of the lesson: who confirmed the parents' consent
-- for this selection, and when. Earlier links carry the link's own.
ALTER TABLE lesson_brief_takes ADD COLUMN consent_by INTEGER REFERENCES members(id) ON DELETE SET NULL;
ALTER TABLE lesson_brief_takes ADD COLUMN consent_at INTEGER;
UPDATE lesson_brief_takes SET
  consent_by = (SELECT l.consent_by FROM lesson_brief_links l WHERE l.ref = lesson_brief_takes.link_ref),
  consent_at = (SELECT l.consent_at FROM lesson_brief_links l WHERE l.ref = lesson_brief_takes.link_ref)
  WHERE kind = 'les';

-- One assignment of the list, in order (n). item: the position in the
-- setlist's items (0-based), with the song, version and transpose it had
-- when saved: when the setlist no longer has them there, the page hides the
-- assignment and the panel asks to check it. take_slot: the slot of one of
-- the link's own recordings to play along with, or NULL.
CREATE TABLE lesson_brief_practice (
  link_ref     TEXT    NOT NULL REFERENCES lesson_brief_links(ref) ON DELETE CASCADE,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  n            INTEGER NOT NULL,
  item         INTEGER NOT NULL CHECK (item >= 0),
  song_id      INTEGER NOT NULL,
  version_id   INTEGER NOT NULL DEFAULT 0,
  transpose    INTEGER NOT NULL DEFAULT 0,
  section      TEXT    NOT NULL DEFAULT '',
  instrument   TEXT    NOT NULL DEFAULT '',
  reps         INTEGER NOT NULL DEFAULT 0 CHECK (reps BETWEEN 0 AND 20),
  bpm          INTEGER NOT NULL DEFAULT 0 CHECK (bpm BETWEEN 0 AND 300),
  take_slot    INTEGER,
  PRIMARY KEY (link_ref, n)
) WITHOUT ROWID;

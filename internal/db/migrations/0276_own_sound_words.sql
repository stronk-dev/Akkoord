-- One own sound per cue word across all of a member's songs (M68; band leader
-- 25 Dec 2026, A2 R2-14 "Per woord, elk instrument"). A player sets what they
-- dial for the band's word ("orgel" → "A12 Hammond", "clean" → "preset 3")
-- once, and it shows on every song of the band whose text uses that word, for
-- every instrument. own_sounds (0274) keeps a per-song value, which overrides
-- this one for that song; the existing per-song sounds stay overrides. Like
-- own_sounds: only its member reads it, never in a song, its revisions, the
-- band export or a print for someone else.
CREATE TABLE own_sound_words (
  member_id  INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  cue        TEXT    NOT NULL CHECK (length(cue) BETWEEN 1 AND 40),
  patch      TEXT    NOT NULL CHECK (length(patch) BETWEEN 1 AND 40),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (member_id, cue)
) WITHOUT ROWID;

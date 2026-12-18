-- Lesbrief links (DESIGN §13a): a read-only page for a teacher's lesson band,
-- for pupils and parents without an account. Built from one setlist: the
-- teacher's own "when" and "where", the song titles, keys and chord charts
-- (chords per instrument, never lyrics; scat under the chords only when
-- ticked) and recordings the teacher uploaded. Never a pupil field: no names,
-- no photos. Only the hash of the token is stored; ref names a link for
-- revoking. A link stops at expires_at or when revoked.
--
-- consent_by/consent_at: the teacher confirmed that parents gave consent for
-- recordings of the lesson (kind 'les'); required before such a recording
-- may be attached, recorded with who ticked it and when.
--
-- grips_json: grips in the lesson key for the transposed songs, computed in
-- the teacher's browser by the music modules when the link is made or
-- updated: [{"song", "transpose", "chords": [grip…]}]. Shape-checked only.
-- report_id: the opaque id a "Probleem melden" link carries (never the
-- token or the ref, which seeds the scat).
CREATE TABLE lesson_brief_links (
  token_hash   BLOB    PRIMARY KEY,
  ref          TEXT    NOT NULL UNIQUE,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  setlist_id   INTEGER NOT NULL REFERENCES setlists(id) ON DELETE CASCADE,
  times        TEXT    NOT NULL DEFAULT '',
  place        TEXT    NOT NULL DEFAULT '',
  scat         INTEGER NOT NULL DEFAULT 0 CHECK (scat IN (0, 1)),
  grips_json   TEXT    NOT NULL DEFAULT '[]' CHECK (json_valid(grips_json)),
  report_id    TEXT    NOT NULL UNIQUE,
  expires_at   INTEGER NOT NULL,
  consent_by   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  consent_at   INTEGER,
  created_by   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at   INTEGER NOT NULL DEFAULT (unixepoch())
) WITHOUT ROWID;
CREATE INDEX lesson_brief_links_setlist ON lesson_brief_links(workspace_id, setlist_id);

-- The recordings on a Lesbrief, in order. kind: 'docent' (the teacher's own
-- practice take) or 'les' (a recording of the lesson, with pupils).
CREATE TABLE lesson_brief_takes (
  link_ref     TEXT    NOT NULL REFERENCES lesson_brief_links(ref) ON DELETE CASCADE,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  recording_id INTEGER NOT NULL REFERENCES recordings(id) ON DELETE CASCADE,
  pos          INTEGER NOT NULL,
  kind         TEXT    NOT NULL CHECK (kind IN ('docent', 'les')),
  PRIMARY KEY (link_ref, recording_id)
) WITHOUT ROWID;
CREATE INDEX lesson_brief_takes_recording ON lesson_brief_takes(recording_id);

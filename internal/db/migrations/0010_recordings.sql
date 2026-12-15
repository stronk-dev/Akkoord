-- Session recordings: the audio file lives on disk (<recordings dir>/<id>.<ext>),
-- everything else here. Band-only: never reachable through share links.
--   state uploading: chunks still coming in (only the uploader sees it)
--   state draft:     complete, being edited (the band sees it with a "concept" badge)
--   state published: complete and published
-- chapters_json: [{"start","end","title","song"?,"item"?}] sorted, non-overlapping (seconds)
-- skips_json:    [{"start","end"}] sorted, non-overlapping; the player jumps over them
-- peaks_json:    [min,max,min,max,...] int8 waveform computed in the browser
CREATE TABLE recordings (
  id            INTEGER PRIMARY KEY,
  workspace_id  INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name          TEXT    NOT NULL DEFAULT '',
  day           TEXT    NOT NULL, -- YYYY-MM-DD
  part          TEXT    CHECK (part IN ('middag', 'avond')),
  event_id      INTEGER REFERENCES events(id) ON DELETE SET NULL,
  setlist_id    INTEGER REFERENCES setlists(id) ON DELETE SET NULL,
  uploaded_by   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  ext           TEXT    NOT NULL DEFAULT '', -- from magic bytes of the first chunk
  mime          TEXT    NOT NULL DEFAULT '',
  size          INTEGER NOT NULL,            -- declared total bytes
  received      INTEGER NOT NULL DEFAULT 0,  -- contiguous bytes on disk
  state         TEXT    NOT NULL DEFAULT 'uploading' CHECK (state IN ('uploading', 'draft', 'published')),
  duration      REAL    NOT NULL DEFAULT 0,  -- seconds, reported by the browser after decoding
  chapters_json TEXT    NOT NULL DEFAULT '[]',
  skips_json    TEXT    NOT NULL DEFAULT '[]',
  peaks_json    TEXT    NOT NULL DEFAULT '[]',
  rev           INTEGER NOT NULL DEFAULT 1,
  created_at    INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at    INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX recordings_day ON recordings(workspace_id, day);

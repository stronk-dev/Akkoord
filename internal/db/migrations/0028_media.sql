-- Photos and videos of a night (docs/SESSION_PHOTOS.md). Files live on disk
-- under the media directory (flag -media, default media/ next to the
-- database), named <id>.<what>; everything else is here. Band-only: never in
-- share links, scat views or the .ics feed.
--
-- media          one uploaded photo or video.
--   day, part, event_id  the night it belongs to; event_id 0: no planner event
--                (a plain integer, set to 0 by a trigger when the event goes)
--   state        uploading (chunks still coming, only the uploader sees it)
--                | processing (server work before it may be shared: metadata
--                strip, HEIC conversion) | ready | failed
--   shared_at    NULL: in the uploader's own tray ("nog niet gedeeld"), seen by
--                nobody else; set by "Delen met band"
--   sha256       of the uploaded bytes: the same file is stored once per band
--   client_key   the device's key for a file, so a retry or a resume after a
--                reload finds the same row (unique per uploader)
--   taken_at     capture time, unix ms (taken_src: exif | meta | file | upload)
--   thumb, display, poster  the derived JPEGs exist (<id>.t.jpg, <id>.d.jpg,
--                <id>.p.jpg); stream: '' none, 'copy' (<id>.s.mp4, the 1080p
--                H.264 playback copy) or 'orig' (the original plays as it is)
--   bytes        disk use of the original and everything derived (band quota)
--   warn         'meta': the location could not be removed (never shareable)
-- media_nights   per night: "Ook voor aanhang" (the whole night at once) and
--                the cover picked by a lid.
-- recording_clocks  a recording's wall-clock start, so photos land on its
--                waveform and its takes': start_ms as the device said
--                (src start: the start of a browser recording; file_end: the
--                file's modification time, i.e. its end; created: the row's
--                creation time, stored once the uploader nudges a recording
--                that had no clock) plus offset_ms, the nudge its uploader set
--                in the editor.
CREATE TABLE media (
  id           INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  day          TEXT    NOT NULL,
  part         TEXT    NOT NULL DEFAULT '' CHECK (part IN ('', 'middag', 'avond')),
  event_id     INTEGER NOT NULL DEFAULT 0,
  uploader_id  INTEGER REFERENCES members(id) ON DELETE SET NULL,
  kind         TEXT    NOT NULL DEFAULT '' CHECK (kind IN ('', 'photo', 'video')),
  state        TEXT    NOT NULL DEFAULT 'uploading' CHECK (state IN ('uploading', 'processing', 'ready', 'failed')),
  shared_at    INTEGER,
  name         TEXT    NOT NULL DEFAULT '',
  ext          TEXT    NOT NULL DEFAULT '',
  mime         TEXT    NOT NULL DEFAULT '',
  size         INTEGER NOT NULL,
  received     INTEGER NOT NULL DEFAULT 0,
  sha256       TEXT    NOT NULL DEFAULT '',
  client_key   TEXT    NOT NULL DEFAULT '',
  taken_at     INTEGER NOT NULL DEFAULT 0,
  taken_src    TEXT    NOT NULL DEFAULT 'upload' CHECK (taken_src IN ('exif', 'meta', 'file', 'upload')),
  width        INTEGER NOT NULL DEFAULT 0,
  height       INTEGER NOT NULL DEFAULT 0,
  duration     REAL    NOT NULL DEFAULT 0,
  thumb        INTEGER NOT NULL DEFAULT 0,
  display      INTEGER NOT NULL DEFAULT 0,
  poster       INTEGER NOT NULL DEFAULT 0,
  stream       TEXT    NOT NULL DEFAULT '' CHECK (stream IN ('', 'copy', 'orig')),
  bytes        INTEGER NOT NULL DEFAULT 0,
  warn         TEXT    NOT NULL DEFAULT '',
  error        TEXT    NOT NULL DEFAULT '',
  created_at   INTEGER NOT NULL, -- unix ms
  updated_at   INTEGER NOT NULL
);
CREATE INDEX media_night ON media(workspace_id, day);
CREATE INDEX media_taken ON media(workspace_id, taken_at);
CREATE INDEX media_sha ON media(workspace_id, sha256) WHERE sha256 != '';
CREATE UNIQUE INDEX media_client ON media(uploader_id, client_key) WHERE client_key != '';

CREATE TABLE media_nights (
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  day          TEXT    NOT NULL,
  part         TEXT    NOT NULL DEFAULT '',
  event_id     INTEGER NOT NULL DEFAULT 0,
  aanhang      INTEGER NOT NULL DEFAULT 0,
  aanhang_by   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  aanhang_at   INTEGER,
  cover_id     INTEGER REFERENCES media(id) ON DELETE SET NULL,
  cover_by     INTEGER REFERENCES members(id) ON DELETE SET NULL,
  cover_at     INTEGER,
  PRIMARY KEY (workspace_id, day, part, event_id)
);

CREATE TRIGGER media_event_gone AFTER DELETE ON events BEGIN
  UPDATE media SET event_id = 0 WHERE event_id = old.id AND workspace_id = old.workspace_id;
  UPDATE OR IGNORE media_nights SET event_id = 0 WHERE event_id = old.id AND workspace_id = old.workspace_id;
  DELETE FROM media_nights WHERE event_id = old.id AND workspace_id = old.workspace_id;
END;

CREATE TABLE recording_clocks (
  recording_id INTEGER PRIMARY KEY REFERENCES recordings(id) ON DELETE CASCADE,
  start_ms     INTEGER NOT NULL,
  src          TEXT    NOT NULL CHECK (src IN ('start', 'file_end', 'created')),
  offset_ms    INTEGER NOT NULL DEFAULT 0,
  set_by       INTEGER REFERENCES members(id) ON DELETE SET NULL,
  updated_at   INTEGER NOT NULL
);

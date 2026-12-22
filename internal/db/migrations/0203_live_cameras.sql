-- Camera link (DESIGN §13 Camera link, docs/LIVE.md): a member who may go
-- live at an event, or the organiser of a scene evening, hands that one
-- night's camera to a named helper without an account. For a band's gig
-- the camera rides on the helper's personal brief link (brief_ref, the
-- same token); a scene evening without a band has no brief and the link
-- is the camera alone. Only the token's hash is kept.
--
-- The link publishes only that event's stream, only in its live window,
-- only from the first device that taps Camera aan (device_hash, the hash
-- of a random cookie; device_label a coarse "iPhone, Safari"), and with
-- the event's own Live settings. It counts as the maker's stream: maker's
-- plan, probation, rights tick (rights, notice: ticked when the link was
-- made), tray and chat. contact: the gig's contact person and phone from the
-- draaiboek are on the helper's page. revoked_at, acted and acted_by keep "Ingetrokken
-- door …" or "Andere telefoon toegestaan door …" on the night's line, and
-- tell the helper the link was withdrawn. A row is swept with its brief,
-- the day after the event, keeping no name of the helper beyond that.
CREATE TABLE live_cameras (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash   BLOB    NOT NULL UNIQUE,
  event_id     INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  maker        INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  brief_ref    TEXT    NOT NULL DEFAULT '',
  person       TEXT    NOT NULL CHECK (length(person) BETWEEN 1 AND 60),
  rights       INTEGER NOT NULL DEFAULT 0 CHECK (rights IN (0, 1)),
  notice       INTEGER NOT NULL DEFAULT 0 CHECK (notice IN (0, 1)),
  contact      INTEGER NOT NULL DEFAULT 0 CHECK (contact IN (0, 1)),
  device_hash  BLOB,
  device_label TEXT    NOT NULL DEFAULT '',
  revoked_at   INTEGER NOT NULL DEFAULT 0,
  acted        TEXT    NOT NULL DEFAULT '' CHECK (acted IN ('', 'ingetrokken', 'vrijgegeven')),
  acted_by     TEXT    NOT NULL DEFAULT '',
  created_at   INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX live_cameras_event ON live_cameras(event_id);

-- The camera link a stream was started from (0: the streamer's own device).
-- A stream of a revoked, released or expired link is stopped by the poller.
ALTER TABLE live_streams ADD COLUMN camera_id INTEGER NOT NULL DEFAULT 0;

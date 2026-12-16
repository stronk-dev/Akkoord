-- Server admin tooling (DESIGN §6.4): no open sign-up. Every account comes
-- from an invite, a device or reclaim flow, or a "Band aanvragen" request
-- that a server admin approved.

-- A server admin (since when). Never exposed to non-admins.
ALTER TABLE accounts ADD COLUMN admin_at INTEGER;

-- Bands: who started one (the 3-a-week limit), its plan (limits), whether it
-- is on the allowlist (access mode "alleen toegestane bands"), and its state:
--   active    normal
--   grace     the plan is running out: everything works, the band is told
--   readonly  the whole band is read-only (reads, playback, export and
--             sign-in keep working; nothing is deleted)
-- with a reason ('admin': paused by the server admin; 'plan': the plan
-- expired) and a note the band sees. Set by an admin; no payments yet.
ALTER TABLE workspaces ADD COLUMN created_by_account INTEGER REFERENCES accounts(id) ON DELETE SET NULL;
ALTER TABLE workspaces ADD COLUMN plan TEXT NOT NULL DEFAULT 'basis';
ALTER TABLE workspaces ADD COLUMN allowed INTEGER NOT NULL DEFAULT 0;
ALTER TABLE workspaces ADD COLUMN status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'grace', 'readonly'));
ALTER TABLE workspaces ADD COLUMN status_reason TEXT NOT NULL DEFAULT '' CHECK (status_reason IN ('', 'admin', 'plan'));
ALTER TABLE workspaces ADD COLUMN status_note TEXT NOT NULL DEFAULT '';
ALTER TABLE workspaces ADD COLUMN status_at INTEGER;

-- Server-wide switches and numbers (pauses with their messages, the access
-- mode, bands per week, the proof-of-work difficulty, the admin offer).
CREATE TABLE server_settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
) WITHOUT ROWID;

-- Plans: limits only (no payments). 0 means no limit.
CREATE TABLE plans (
  key         TEXT    PRIMARY KEY,
  label       TEXT    NOT NULL,
  max_members INTEGER NOT NULL DEFAULT 0,
  storage_mb  INTEGER NOT NULL DEFAULT 0,  -- recordings (and later media) on disk
  media_mb    INTEGER NOT NULL DEFAULT 0,  -- hook for session photos/videos
  may_invite  INTEGER NOT NULL DEFAULT 1
) WITHOUT ROWID;
INSERT INTO plans(key, label) VALUES ('basis', 'Basis'), ('plus', 'Plus');

-- "Band aanvragen": a public request to start a band, decided by an admin.
--   open      waits in the admin queue
--   approved  the requester's status page shows a start code
--   rejected  with an optional note
--   used      the start code made the band (workspace_id)
--   expired   30 days without a decision or a start
CREATE TABLE band_requests (
  id            INTEGER PRIMARY KEY,
  status_hash   BLOB    NOT NULL UNIQUE,   -- the requester's private status code
  start_hash    BLOB    UNIQUE,            -- the current start code (approved)
  name          TEXT    NOT NULL,
  band_name     TEXT    NOT NULL,
  note          TEXT    NOT NULL DEFAULT '',
  contact       TEXT    NOT NULL DEFAULT '',
  client        TEXT    NOT NULL DEFAULT '', -- coarse: the IP's /24 or /48 (rate info)
  state         TEXT    NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'approved', 'rejected', 'used', 'expired')),
  decided_by    INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  decided_name  TEXT    NOT NULL DEFAULT '',
  decided_at    INTEGER,
  decision_note TEXT    NOT NULL DEFAULT '',
  workspace_id  INTEGER REFERENCES workspaces(id) ON DELETE SET NULL,
  created_at    INTEGER NOT NULL,
  expires_at    INTEGER NOT NULL
);
CREATE INDEX band_requests_state ON band_requests(state, created_at);

-- Every admin action, from the web or the CLI (actor NULL: the CLI).
CREATE TABLE admin_log (
  id         INTEGER PRIMARY KEY,
  at         INTEGER NOT NULL,
  actor      INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  actor_name TEXT    NOT NULL DEFAULT '',
  action     TEXT    NOT NULL,
  target     TEXT    NOT NULL DEFAULT '',
  detail     TEXT    NOT NULL DEFAULT ''
);

-- One-time codes from `akkoord admin claim` (10 minutes, single use).
CREATE TABLE admin_claims (
  hash       BLOB    PRIMARY KEY,
  expires_at INTEGER NOT NULL
) WITHOUT ROWID;

-- Badges an admin gives a band (the directory, band page, spaces, "Bezet
-- bij"): beheer | officieel | geverifieerd, or a custom one (key x-…, with
-- a label and a line icon). Bands cannot set their own.
CREATE TABLE band_badges (
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  key          TEXT    NOT NULL,
  label        TEXT    NOT NULL DEFAULT '',
  icon         TEXT    NOT NULL DEFAULT '',
  PRIMARY KEY (workspace_id, key)
) WITHOUT ROWID;

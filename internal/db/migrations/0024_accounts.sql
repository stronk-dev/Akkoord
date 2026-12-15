-- One person, several bands (docs/BANDS.md). An account is the person: one
-- login, one recovery phrase, one device list, one settings document and one
-- picture. A member is the account inside one band (name, roles, answers,
-- authorship). Every existing member becomes its own account with the same
-- id, so nothing is linked automatically.

CREATE TABLE accounts (
  id            INTEGER PRIMARY KEY,
  recovery_hash BLOB,
  link_hash     BLOB,    -- a short-lived code that lets another account take this one over (Accounts koppelen)
  link_until    INTEGER,
  created_at    INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE UNIQUE INDEX accounts_recovery ON accounts(recovery_hash) WHERE recovery_hash IS NOT NULL;

INSERT INTO accounts(id, recovery_hash, created_at) SELECT id, recovery_hash, created_at FROM members;
UPDATE members SET recovery_hash = NULL;

ALTER TABLE members ADD COLUMN account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL;
UPDATE members SET account_id = id;
CREATE UNIQUE INDEX member_account_band ON members(account_id, workspace_id) WHERE removed_at IS NULL AND account_id IS NOT NULL;
-- Instrument per band (the rest of the settings follow the account). '' = the account's.
ALTER TABLE members ADD COLUMN instrument TEXT NOT NULL DEFAULT '';

-- A session is a device signed in as the account. last_ws: the band an
-- unprefixed /api request means (the band this device used last).
CREATE TABLE sessions_new (
  token_hash   BLOB    PRIMARY KEY,
  account_id   INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  last_ws      INTEGER,
  created_at   INTEGER NOT NULL DEFAULT (unixepoch()),
  last_seen_at INTEGER NOT NULL DEFAULT (unixepoch()),
  ref          TEXT,
  device       TEXT    NOT NULL DEFAULT '',
  seen         INTEGER,
  draft_hash   BLOB,
  draft_until  INTEGER,
  merge_hash   BLOB,
  merge_into   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  merge_until  INTEGER
) WITHOUT ROWID;
INSERT INTO sessions_new(token_hash, account_id, last_ws, created_at, last_seen_at, ref, device, seen, draft_hash, draft_until, merge_hash, merge_into, merge_until)
  SELECT s.token_hash, m.account_id, m.workspace_id, s.created_at, s.last_seen_at, s.ref, s.device, s.seen, s.draft_hash, s.draft_until, s.merge_hash, s.merge_into, s.merge_until
  FROM sessions s JOIN members m ON m.id = s.member_id WHERE m.removed_at IS NULL;
DROP TABLE sessions;
ALTER TABLE sessions_new RENAME TO sessions;
CREATE INDEX sessions_account ON sessions(account_id);
CREATE UNIQUE INDEX session_ref ON sessions(ref);

-- Joining a band while signed in: the approved request adds a member to the
-- account that asked, not a new account.
ALTER TABLE join_requests ADD COLUMN account_id INTEGER REFERENCES accounts(id) ON DELETE CASCADE;

-- Settings follow the account (same ids as the members they came from).
CREATE TABLE account_settings (
  account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  body_json  TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(body_json)),
  rev        INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);
INSERT INTO account_settings(account_id, body_json, rev, updated_at) SELECT member_id, body_json, rev, updated_at FROM member_settings;
DROP TABLE member_settings;

-- Personal collecties belong to the account and show in every band.
ALTER TABLE voicing_sheets ADD COLUMN owner_account INTEGER REFERENCES accounts(id) ON DELETE CASCADE;
UPDATE voicing_sheets SET owner_account = owner_id WHERE owner_id IS NOT NULL;

-- Band URLs: /b/{slug}/… (filled in by the migrator in Go, then unique).
ALTER TABLE workspaces ADD COLUMN slug TEXT;

-- Songs copied from another band: where from, for display only (no link).
ALTER TABLE songs ADD COLUMN origin_band TEXT NOT NULL DEFAULT '';
ALTER TABLE songs ADD COLUMN origin_at INTEGER;
-- A song shared into a space may be copied by the other bands when allowed.
ALTER TABLE space_items ADD COLUMN copyable INTEGER NOT NULL DEFAULT 0;

-- Pairing the other way round (TV style): a signed-out device shows a short
-- code, a signed-in device of the person types it and approves; the waiting
-- device then gets a session for that account. Short lived, single use.
CREATE TABLE pairings (
  code_hash   BLOB    PRIMARY KEY,
  ticket_hash BLOB    NOT NULL UNIQUE,
  label       TEXT    NOT NULL DEFAULT '',
  account_id  INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  expires_at  INTEGER NOT NULL
);

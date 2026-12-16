-- Signing in without a device or phrase (DESIGN §6.3): passkeys, a username
-- with a password, and band-assisted reclaim of one member.

-- The account's sign-in name (unique on the server, case-insensitive: the
-- key is the lower-case form) and its argon2id hash in PHC form
-- ($argon2id$v=19$m=…,t=…,p=…$salt$hash), parameters stored with it.
-- webauthn_handle: the random user.id passkeys carry (never the account id).
ALTER TABLE accounts ADD COLUMN username TEXT;
ALTER TABLE accounts ADD COLUMN username_key TEXT;
ALTER TABLE accounts ADD COLUMN password_hash TEXT;
ALTER TABLE accounts ADD COLUMN password_at INTEGER;
ALTER TABLE accounts ADD COLUMN webauthn_handle BLOB;
CREATE UNIQUE INDEX accounts_username ON accounts(username_key) WHERE username_key IS NOT NULL;
CREATE UNIQUE INDEX accounts_webauthn ON accounts(webauthn_handle) WHERE webauthn_handle IS NOT NULL;

-- When this session last proved a credential (password, passkey, recovery
-- phrase, or a new account): unix s. Credential changes need it within 10
-- minutes. Device codes and pairing do not make a session fresh.
ALTER TABLE sessions ADD COLUMN auth_at INTEGER;

CREATE TABLE passkeys (
  id           INTEGER PRIMARY KEY,
  account_id   INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  cred_id      BLOB    NOT NULL UNIQUE,
  public_key   BLOB    NOT NULL,          -- the COSE key as registered
  user_handle  BLOB    NOT NULL,          -- user.id it was made for (accounts.webauthn_handle then)
  alg          INTEGER NOT NULL,
  sign_count   INTEGER NOT NULL DEFAULT 0,
  name         TEXT    NOT NULL DEFAULT '',
  synced       INTEGER NOT NULL DEFAULT 0, -- backup eligible (a synced passkey)
  created_at   INTEGER NOT NULL,
  last_used_at INTEGER
);
CREATE INDEX passkeys_account ON passkeys(account_id);

-- One-time WebAuthn challenges (5 minutes, single use). kind: register |
-- login | reauth; register and reauth are bound to the session that asked.
CREATE TABLE webauthn_challenges (
  hash         BLOB    PRIMARY KEY,
  kind         TEXT    NOT NULL CHECK (kind IN ('register', 'login', 'reauth')),
  account_id   INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
  session_hash BLOB,
  expires_at   INTEGER NOT NULL
) WITHOUT ROWID;

-- Lid terugkoppelen: lids of a band move one member to a new account after a
-- 72-hour wait that the old account (and its other bands' lids) can stop.
--   approving  started; waits for the second lid (when the band has one)
--   code       approved; the person has a single-use code to type
--   waiting    the code was used on the new device; due_at is the end of the wait
--   done       the member moved to new_account
--   cancelled  stopped (ended_by / ended_how)
--   expired    the code or the approval ran out
CREATE TABLE reclaims (
  id           INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  member_id    INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  member_name  TEXT    NOT NULL DEFAULT '',
  old_account  INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  new_account  INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  state        TEXT    NOT NULL CHECK (state IN ('approving', 'code', 'waiting', 'done', 'cancelled', 'expired')),
  need         INTEGER NOT NULL,          -- approvals needed (2, or 1 in a band with one other lid)
  started_by   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  code_hash    BLOB,
  code_until   INTEGER,
  ticket_hash  BLOB,
  redeemed_at  INTEGER,
  due_at       INTEGER,
  created_at   INTEGER NOT NULL,
  ended_at     INTEGER,
  ended_by     TEXT    NOT NULL DEFAULT '', -- a name, or "het oude account"
  ended_how    TEXT    NOT NULL DEFAULT ''  -- old_account | other_band | band_lid | expired | moved
);
CREATE UNIQUE INDEX reclaims_open ON reclaims(member_id) WHERE state IN ('approving', 'code', 'waiting');
CREATE UNIQUE INDEX reclaims_code ON reclaims(code_hash) WHERE code_hash IS NOT NULL;
CREATE UNIQUE INDEX reclaims_ticket ON reclaims(ticket_hash) WHERE ticket_hash IS NOT NULL;
CREATE INDEX reclaims_band ON reclaims(workspace_id, id);

CREATE TABLE reclaim_approvals (
  reclaim_id INTEGER NOT NULL REFERENCES reclaims(id) ON DELETE CASCADE,
  member_id  INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  name       TEXT    NOT NULL DEFAULT '',
  at         INTEGER NOT NULL,
  PRIMARY KEY (reclaim_id, member_id)
) WITHOUT ROWID;

-- Security notices for one person, on all their devices: a credential was
-- added or removed, a reclaim concerns them. Kept apart from the band
-- notices (those belong to a member). session_ref: the device that caused
-- it (it does not warn itself).
CREATE TABLE account_alerts (
  id          INTEGER PRIMARY KEY,
  account_id  INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind        TEXT    NOT NULL,
  detail      TEXT    NOT NULL DEFAULT '',
  reclaim_id  INTEGER REFERENCES reclaims(id) ON DELETE CASCADE,
  session_ref TEXT,
  created_at  INTEGER NOT NULL,
  seen_at     INTEGER
);
CREATE INDEX account_alerts_account ON account_alerts(account_id, id);

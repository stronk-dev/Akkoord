-- E-mail (DESIGN §10.15): an optional module, off until the operator
-- configures one SMTP relay. The relay settings live in server_settings
-- ("mail_relay", the password write-only); the main switch is "mail".
--
-- mail_addresses: one address per person. lookup is an HMAC of the
-- lower-cased address under the server's mail secret, for finding an
-- address (recovery, uniqueness) without comparing plaintext. An address is
-- unverified until its owner follows the link; unverified rows go after a day.
-- kinds: the notice kinds (as Web Push) that may come by mail; digest: the
-- Monday overview. failures counts refused deliveries in a row.
CREATE TABLE mail_addresses (
  account_id  INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  address     TEXT    NOT NULL,
  lookup      BLOB    NOT NULL,
  verified_at INTEGER,
  added_at    INTEGER NOT NULL,
  kinds       TEXT    NOT NULL DEFAULT 'events,requests',
  digest      INTEGER NOT NULL DEFAULT 0,
  failures    INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX mail_addresses_verified ON mail_addresses(lookup) WHERE verified_at IS NOT NULL;

-- Single-use links: verify (24 hours) and recover (30 minutes). Only the
-- SHA-256 of a token is kept. lookup binds the link to the address it went to.
CREATE TABLE mail_tokens (
  hash       BLOB    PRIMARY KEY,
  purpose    TEXT    NOT NULL CHECK (purpose IN ('verify', 'recover')),
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  lookup     BLOB    NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at    INTEGER
);
CREATE INDEX mail_tokens_account ON mail_tokens(account_id, purpose);

-- Per person: the newest notices already considered for mail (like
-- push_marks), when the last notice mail went, and the ISO week of the
-- last digest.
CREATE TABLE mail_marks (
  account_id  INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  band_mark   INTEGER NOT NULL DEFAULT 0,
  scene_mark  INTEGER NOT NULL DEFAULT 0,
  last_sent   INTEGER NOT NULL DEFAULT 0,
  digest_week TEXT    NOT NULL DEFAULT ''
);

-- What was sent, for the limits, Beheer's counts and the person's export:
-- the kind and the outcome class only, never an address, subject or body.
-- Rows go after 30 days.
CREATE TABLE mail_sent (
  id         INTEGER PRIMARY KEY,
  account_id INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
  kind       TEXT    NOT NULL,
  outcome    TEXT    NOT NULL,
  at         INTEGER NOT NULL
);
CREATE INDEX mail_sent_at ON mail_sent(at);
CREATE INDEX mail_sent_account ON mail_sent(account_id, at);

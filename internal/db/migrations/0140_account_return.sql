-- Account return (DESIGN §6.3, store/recover.go). A band only moves its own
-- seat (reclaims); the account itself comes back only with something the
-- person has (a passkey, a confirmed e-mail, the phrase), or, as the last
-- resort, with a single-use return code the server admin makes.
--
-- account_recoveries: one admin return code for one account.
--   code       made by an admin; code_hash valid until code_until (24 h)
--   waiting    redeemed from a new account (new_account); due_at = +72 h.
--              The old account can stop it only with a credential proved
--              after the code was made; an admin can stop it too.
--   done       new_account was folded into account_id (linkTx), and the old
--              account's sessions, passkeys, password, phrase, push devices
--              and Spotify tokens were wiped first
--   cancelled  stopped (ended_by / ended_how: old_account | admin | moved)
--   expired    the code ran out unused
CREATE TABLE account_recoveries (
  id           INTEGER PRIMARY KEY,
  account_id   INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
  account_name TEXT    NOT NULL DEFAULT '',
  new_account  INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  state        TEXT    NOT NULL CHECK (state IN ('code', 'waiting', 'done', 'cancelled', 'expired')),
  note         TEXT    NOT NULL DEFAULT '', -- the admin's check, for the audit log (no contact details)
  made_by      INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  made_by_name TEXT    NOT NULL DEFAULT '',
  code_hash    BLOB,
  code_until   INTEGER,
  ticket_hash  BLOB,
  redeemed_at  INTEGER,
  due_at       INTEGER,
  created_at   INTEGER NOT NULL,
  ended_at     INTEGER,
  ended_by     TEXT    NOT NULL DEFAULT '',
  ended_how    TEXT    NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX account_recoveries_open ON account_recoveries(account_id) WHERE state IN ('code', 'waiting');
CREATE UNIQUE INDEX account_recoveries_code ON account_recoveries(code_hash) WHERE code_hash IS NOT NULL;
CREATE UNIQUE INDEX account_recoveries_ticket ON account_recoveries(ticket_hash) WHERE ticket_hash IS NOT NULL;

-- A reclaim the person asked for themself ("Vraag je plek terug"): after a
-- band moved their seat to a new account, each other band of the old account
-- decides about its own seat. new_account is known from the start; once the
-- band's lids approve, the 72-hour wait starts without a code.
ALTER TABLE reclaims ADD COLUMN asked_at INTEGER;

-- The trust layer for the social features (docs/SOCIAL.md, docs/social/04,
-- DESIGN §10.5): contact requests, person blocks, reports (Melden) with a
-- moderation queue and log, the invite chain, probation for new accounts and
-- the "jonger dan 16" mark. The server decides every rule in one place
-- (server/trust.go mayReach); nothing here is shown to other members.

-- Accounts: contact settings, probation and a freeze of social posting.
--   contact_open  1: signed-in strangers may send a contact request
--   findable      1: listed as a musician on the band card of a listed band
--   probation_off when the 14-day probation was lifted (admin, or older accounts)
--   frozen_until  social posting frozen until (unix s); NULL: not frozen
ALTER TABLE accounts ADD COLUMN contact_open INTEGER NOT NULL DEFAULT 1;
ALTER TABLE accounts ADD COLUMN findable INTEGER NOT NULL DEFAULT 0;
ALTER TABLE accounts ADD COLUMN probation_off INTEGER;
ALTER TABLE accounts ADD COLUMN frozen_until INTEGER;
-- Everyone who was here before the trust layer is a trusted bandmate already.
UPDATE accounts SET probation_off = unixepoch();

-- Members: who let them in (the member whose invite link was used; NULL for
-- the CLI's setup links and band requests), and the "jonger dan 16" mark a
-- lid sets (who set it, for the band's lids).
ALTER TABLE members ADD COLUMN invited_by INTEGER REFERENCES members(id) ON DELETE SET NULL;
ALTER TABLE members ADD COLUMN minor INTEGER NOT NULL DEFAULT 0;
ALTER TABLE members ADD COLUMN minor_by INTEGER REFERENCES members(id) ON DELETE SET NULL;

-- Invite review: after two people one member invited were actioned by a
-- moderator, the band's new invite links wait for an admin (held).
ALTER TABLE workspaces ADD COLUMN invite_review INTEGER NOT NULL DEFAULT 0;
ALTER TABLE invites ADD COLUMN held INTEGER NOT NULL DEFAULT 0;

-- A person block: an account blocks one member (the hat it saw). The
-- server resolves and applies it to the blocked member's whole account
-- (blocked_account, never sent anywhere), so another hat cannot get around
-- it; the blocker only ever sees the member it blocked.
CREATE TABLE person_blocks (
  account_id      INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  blocked_member  INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  blocked_account INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
  name            TEXT    NOT NULL DEFAULT '', -- "Kees · De Kraaien" when blocked
  created_at      INTEGER NOT NULL,
  PRIMARY KEY (account_id, blocked_member)
) WITHOUT ROWID;
CREATE INDEX person_blocks_blocked ON person_blocks(blocked_account);

-- A contact request: one message (≤ 500 characters) from a member to a
-- member of another band. Accepting opens a space between the two bands.
--   pending   waits for the recipient
--   accepted  space_id is the space it opened (or the one they already had)
--   ignored   silently declined (the sender keeps seeing "verstuurd")
--   blocked   the recipient blocked the sender
--   dropped   never delivered (a block or a minor): the sender cannot tell
--   withdrawn the sender took it back
CREATE TABLE contact_requests (
  id           INTEGER PRIMARY KEY,
  from_member  INTEGER REFERENCES members(id) ON DELETE CASCADE,
  from_account INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  to_member    INTEGER REFERENCES members(id) ON DELETE CASCADE,
  to_account   INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  body         TEXT    NOT NULL,
  state        TEXT    NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'accepted', 'ignored', 'blocked', 'dropped', 'withdrawn')),
  space_id     INTEGER REFERENCES spaces(id) ON DELETE SET NULL,
  created_at   INTEGER NOT NULL, -- unix s
  decided_at   INTEGER
);
CREATE INDEX contact_requests_to ON contact_requests(to_account, state);
CREATE INDEX contact_requests_from ON contact_requests(from_account, created_at);

-- A report (Melden). The reporter chose what goes in the snapshot (the item,
-- and for a message up to 10 messages before it); the admin sees only the
-- snapshot, never the place it came from. The reported person never learns
-- who reported.
CREATE TABLE reports (
  id               INTEGER PRIMARY KEY,
  reporter_account INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  reporter_label   TEXT    NOT NULL DEFAULT '', -- "Joris · De Wolven"
  kind             TEXT    NOT NULL,            -- message | member | band | (event, post, … from other features)
  target_id        INTEGER NOT NULL,
  target_account   INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  target_member    INTEGER REFERENCES members(id) ON DELETE SET NULL,
  target_band      INTEGER REFERENCES workspaces(id) ON DELETE SET NULL,
  target_label     TEXT    NOT NULL DEFAULT '', -- "Kees · De Kraaien"
  category         TEXT    NOT NULL CHECK (category IN ('spam', 'oplichting', 'intimidatie', 'onwettig', 'anders')),
  note             TEXT    NOT NULL DEFAULT '',
  snapshot_json    TEXT    NOT NULL DEFAULT '[]' CHECK (json_valid(snapshot_json)),
  state            TEXT    NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'actioned', 'dismissed')),
  decided_by       TEXT    NOT NULL DEFAULT '',
  decided_at       INTEGER,
  created_at       INTEGER NOT NULL
);
CREATE INDEX reports_state ON reports(state, id);

-- Hidden by a moderator: kind + id (messages also carry messages.mod_hidden).
CREATE TABLE mod_hidden (
  kind      TEXT    NOT NULL,
  target_id INTEGER NOT NULL,
  report_id INTEGER REFERENCES reports(id) ON DELETE SET NULL,
  reason    TEXT    NOT NULL DEFAULT '',
  at        INTEGER NOT NULL,
  PRIMARY KEY (kind, target_id)
) WITHOUT ROWID;
ALTER TABLE messages ADD COLUMN mod_hidden INTEGER NOT NULL DEFAULT 0;

-- Every moderation action (next to admin_log): who, what, on whom, why, and
-- the report it answered. The affected person gets a statement of reasons
-- (account_alerts kind mod_action) for every action but a dismissal.
CREATE TABLE mod_log (
  id             INTEGER PRIMARY KEY,
  at             INTEGER NOT NULL,
  actor          INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  actor_name     TEXT    NOT NULL DEFAULT '',
  action         TEXT    NOT NULL,
  target_account INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  target         TEXT    NOT NULL DEFAULT '',
  report_id      INTEGER REFERENCES reports(id) ON DELETE SET NULL,
  reason         TEXT    NOT NULL DEFAULT ''
);
CREATE INDEX mod_log_target ON mod_log(target_account);

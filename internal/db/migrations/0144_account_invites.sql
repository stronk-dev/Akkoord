-- Inviting a musician onto the server (DESIGN §6.4 "Musicians invite
-- musicians"): no open sign-up; anyone off probation may invite a musician,
-- with or without a band, and the invitee comes in with no band at all.
--
-- account_invites: one single-use link per row, made by an account. The code
-- is stored as SHA-256 only (token_hash); ref is the random handle the owner
-- revokes it by. A link lives 14 days. used_by/used_at are set when someone
-- signs up with it; an unused link is deleted when revoked or past its end.
-- A used row stays: it is the date the invitee came in.
CREATE TABLE account_invites (
  id          INTEGER PRIMARY KEY,
  token_hash  BLOB    NOT NULL UNIQUE,
  ref         TEXT    NOT NULL UNIQUE,
  created_by  INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  note        TEXT    NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,
  used_at     INTEGER,
  used_by     INTEGER REFERENCES accounts(id) ON DELETE SET NULL
);
CREATE INDEX account_invites_by ON account_invites(created_by, used_at);
CREATE INDEX account_invites_used_by ON account_invites(used_by) WHERE used_by IS NOT NULL;

-- The chain: who brought this account onto the server (NULL: a band invite,
-- a band request or the CLI; members.invited_by keeps the band side).
ALTER TABLE accounts ADD COLUMN invited_by INTEGER REFERENCES accounts(id) ON DELETE SET NULL;
-- The account's musician invites stand still until an admin resumes them:
-- set when someone it invited gets a moderation action.
ALTER TABLE accounts ADD COLUMN invites_paused_at INTEGER;
-- Open musician invites for this account (NULL: the server default, 3).
ALTER TABLE accounts ADD COLUMN invite_quota INTEGER;
CREATE INDEX accounts_invited_by ON accounts(invited_by) WHERE invited_by IS NOT NULL;

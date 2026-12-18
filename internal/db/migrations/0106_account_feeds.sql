-- The personal agenda feed (Ik -> Agenda -> Abonneren): one secret .ics
-- URL per account across all its bands, each band's events as the
-- account's tier there allows. Only the SHA-256 of the token is kept; a new
-- link replaces the old one, revoking deletes the row.
CREATE TABLE account_feeds (
  token_hash BLOB    PRIMARY KEY,
  account_id INTEGER NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
) WITHOUT ROWID;

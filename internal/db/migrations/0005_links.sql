-- Pre-existing, high-entropy links retain their original semantics.
ALTER TABLE invites ADD COLUMN approval INTEGER NOT NULL DEFAULT 0;
ALTER TABLE invites ADD COLUMN ref TEXT;
ALTER TABLE share_links ADD COLUMN ref TEXT;
UPDATE invites SET ref=lower(hex(randomblob(12)));
UPDATE share_links SET ref=lower(hex(randomblob(12)));
CREATE UNIQUE INDEX invites_ref ON invites(ref);
CREATE UNIQUE INDEX shares_ref ON share_links(ref);
CREATE TABLE join_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    invite_hash BLOB NOT NULL REFERENCES invites(token_hash) ON DELETE CASCADE,
    ticket_hash BLOB NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    check_code TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    approved_by INTEGER REFERENCES members(id) ON DELETE CASCADE
);
CREATE INDEX join_by_invite ON join_requests(invite_hash);
CREATE INDEX join_by_expiry ON join_requests(expires_at);

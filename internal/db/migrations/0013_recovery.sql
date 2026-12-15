-- Recovery is opt-in. Existing sessions keep their credentials.
ALTER TABLE members ADD COLUMN recovery_hash BLOB;
CREATE UNIQUE INDEX recovery_lookup ON members(recovery_hash) WHERE recovery_hash IS NOT NULL;
ALTER TABLE sessions ADD COLUMN ref TEXT;
UPDATE sessions SET ref=lower(hex(randomblob(12)));
CREATE UNIQUE INDEX session_ref ON sessions(ref);
ALTER TABLE sessions ADD COLUMN device TEXT NOT NULL DEFAULT '';
ALTER TABLE sessions ADD COLUMN seen INTEGER;
ALTER TABLE sessions ADD COLUMN draft_hash BLOB;
ALTER TABLE sessions ADD COLUMN draft_until INTEGER;
ALTER TABLE sessions ADD COLUMN merge_hash BLOB;
ALTER TABLE sessions ADD COLUMN merge_into INTEGER REFERENCES members(id) ON DELETE SET NULL;
ALTER TABLE sessions ADD COLUMN merge_until INTEGER;

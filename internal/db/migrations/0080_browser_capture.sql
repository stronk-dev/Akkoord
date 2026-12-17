-- The input count is reported by the browser. Do not retain device IDs
-- or names. A continuation owns its audio independently of its predecessor.
ALTER TABLE recordings ADD COLUMN input_channels INTEGER NOT NULL DEFAULT 0 CHECK(input_channels BETWEEN 0 AND 64);
ALTER TABLE recordings ADD COLUMN continuation_of INTEGER REFERENCES recordings(id) ON DELETE SET NULL;
CREATE INDEX recordings_continuation ON recordings(continuation_of) WHERE continuation_of IS NOT NULL;

-- Members belong to exactly one workspace. Keep only the hashes when
-- audio is discarded. A delayed retry must never recreate a deleted draft
-- or attach its bytes to another recording that reused the SQLite rowid.
CREATE TABLE capture_requests (
    member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    token_hash BLOB NOT NULL,
    request_hash BLOB NOT NULL,
    recording_id INTEGER UNIQUE REFERENCES recordings(id) ON DELETE SET NULL,
    PRIMARY KEY (member_id, token_hash)
) WITHOUT ROWID;

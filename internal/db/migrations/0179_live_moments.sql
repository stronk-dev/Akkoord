-- Private selections use wall time, so reconnects do not change their
-- meaning. Equal endpoints denote a mark. Rendering waits for the source.
CREATE TABLE live_moments (
 id INTEGER PRIMARY KEY,
 stream_id INTEGER NOT NULL REFERENCES live_streams(id) ON DELETE CASCADE,
 account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 from_ms INTEGER NOT NULL,
 to_ms INTEGER NOT NULL CHECK(to_ms >= from_ms),
 UNIQUE(stream_id,account_id,from_ms,to_ms)
);

-- The band's own numbers (DESIGN §7.0.5): plays per release per ISO week
-- ('2026-W51'). An aggregate counter only: no row names, keys or hashes a
-- listener; the "same client within the hour" check lives in memory
-- (internal/server/numbers.go) and is never written. Rows older than 53
-- weeks are deleted.
CREATE TABLE release_plays (
  release_id INTEGER NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
  week       TEXT    NOT NULL,
  plays      INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (release_id, week)
) WITHOUT ROWID;

-- The SHA-256 of a photo or video original that has no placed copy (DESIGN
-- §9, *One backup scope*): recorded once, by the first backup run after the
-- item is ready, before it takes its snapshot, under the original's file name. Hersteltest
-- checks the backup's copy against it, as it does a placed copy's digest.
-- A placed copy (media_copies) takes precedence.
CREATE TABLE media_digests (
 media_id INTEGER PRIMARY KEY REFERENCES media(id) ON DELETE CASCADE,
 name TEXT NOT NULL,
 size INTEGER NOT NULL,
 digest TEXT NOT NULL,
 recorded_at INTEGER NOT NULL
);

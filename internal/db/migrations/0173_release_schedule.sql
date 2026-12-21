-- A pending release reserves its take. Only the publisher clears release_at.
ALTER TABLE releases ADD COLUMN release_at INTEGER;
ALTER TABLE releases ADD COLUMN scheduled_post TEXT NOT NULL DEFAULT '';
CREATE INDEX releases_due ON releases(release_at) WHERE release_at IS NOT NULL AND state='live';

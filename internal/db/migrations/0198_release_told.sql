-- NULL distinguishes a release from before counting began from a release
-- with no recipients. Never store a list of listeners on a release.
ALTER TABLE releases ADD COLUMN told_count INTEGER CHECK(told_count>=0);
ALTER TABLE releases ADD COLUMN told_at INTEGER;

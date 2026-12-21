-- The newest release comes first regardless of the recording's date.
ALTER TABLE releases ADD COLUMN kind TEXT NOT NULL DEFAULT '' CHECK(kind IN ('','live','demo','studio'));
CREATE INDEX releases_feed ON releases(created_at DESC,id DESC) WHERE state='live';
CREATE TABLE release_saves (
 account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 release_id INTEGER NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
 saved_at INTEGER NOT NULL,
 offline INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY (account_id,release_id)
);
CREATE INDEX release_saves_order ON release_saves(account_id,saved_at DESC,release_id DESC);
CREATE TRIGGER release_unsave AFTER UPDATE OF state ON releases WHEN NEW.state='withdrawn' BEGIN
 DELETE FROM release_saves WHERE release_id=NEW.id;
END;

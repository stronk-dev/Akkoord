-- Keep the scheduled start (created_at once launched) and freeze the end
-- when the take goes live. Editing the release never restarts its room.
ALTER TABLE releases ADD COLUMN premiere INTEGER NOT NULL DEFAULT 0 CHECK(premiere IN (0,1));
ALTER TABLE releases ADD COLUMN premiere_until INTEGER NOT NULL DEFAULT 0;
ALTER TABLE releases ADD COLUMN premiere_host INTEGER REFERENCES accounts(id) ON DELETE SET NULL;
CREATE INDEX premiere_due ON releases(release_at) WHERE premiere=1 AND release_at IS NOT NULL AND state='live';

CREATE UNIQUE INDEX premiere_bell ON scene_notices(account_id,release_id) WHERE kind='live' AND release_id IS NOT NULL;
CREATE TRIGGER premiere_remove BEFORE DELETE ON releases BEGIN
  DELETE FROM scene_notices WHERE kind='live' AND release_id=OLD.id;
END;

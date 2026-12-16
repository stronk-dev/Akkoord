ALTER TABLE jobs ADD COLUMN priority INTEGER NOT NULL DEFAULT 0;

-- One immutable bundle per source generation, containing independently
-- playable files. The manifest maps names to byte ranges within the bundle.
CREATE TABLE recording_parts (
 recording_id INTEGER PRIMARY KEY REFERENCES recordings(id) ON DELETE CASCADE,
 workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 audio_rev INTEGER NOT NULL,
 gen INTEGER NOT NULL,
 model_set TEXT NOT NULL,
 weights_sha TEXT NOT NULL,
 worker_version TEXT NOT NULL,
 runner_id TEXT NOT NULL,
 made_at INTEGER NOT NULL,
 bytes INTEGER NOT NULL CHECK(bytes>0),
 manifest TEXT NOT NULL,
 object_key TEXT UNIQUE NOT NULL,
 digest TEXT NOT NULL,
 policy TEXT NOT NULL CHECK(policy IN ('local','local+s3','s3','s3+local')),
 target TEXT NOT NULL
);
CREATE INDEX recording_parts_band ON recording_parts(workspace_id);

-- Reserve before writing so even crashed, fenced or deleted attempts
-- can be reclaimed. Retired objects survive deletion of the whole band.
CREATE TABLE part_retirements (
 object_key TEXT PRIMARY KEY NOT NULL,
 workspace_id INTEGER NOT NULL,
 target TEXT NOT NULL,
 sweep_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX part_retirements_due ON part_retirements(sweep_at);
CREATE TRIGGER retire_parts AFTER DELETE ON recording_parts
BEGIN
 INSERT INTO part_retirements(object_key,workspace_id,target)
 VALUES(OLD.object_key,OLD.workspace_id,OLD.target);
END;
CREATE TRIGGER replace_parts AFTER UPDATE OF audio_rev ON recordings
 WHEN NEW.audio_rev!=OLD.audio_rev
BEGIN
 DELETE FROM recording_parts WHERE recording_id=OLD.id;
 DELETE FROM jobs WHERE recording_id=OLD.id AND kind='parts';
END;

-- The default is server_settings.recording_storage. No credentials in SQLite.
CREATE TABLE recording_policies (
 workspace_id INTEGER PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
 policy TEXT NOT NULL CHECK(policy IN ('local','local+s3','s3','s3+local'))
);
-- No row means the original still lives on the original local path. Object
-- names are random and never reused, even if a recording id is reused.
-- Keep deletion work after deletion of the recording or its entire band.
CREATE TABLE recording_copies (
 object_key TEXT PRIMARY KEY NOT NULL,
 workspace_id INTEGER NOT NULL,
 recording_id INTEGER UNIQUE REFERENCES recordings(id) ON DELETE SET NULL,
 retired_id INTEGER REFERENCES recordings(id) ON DELETE SET NULL,
 target TEXT NOT NULL,
 digest TEXT NOT NULL,
 local_ok INTEGER NOT NULL DEFAULT 1,
 s3_ok INTEGER NOT NULL DEFAULT 0,
 verified_at INTEGER NOT NULL DEFAULT 0,
 sweep_at INTEGER NOT NULL DEFAULT 0,
 recheck_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX recording_copies_band ON recording_copies(workspace_id);

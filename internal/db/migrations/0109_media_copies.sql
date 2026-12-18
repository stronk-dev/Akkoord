-- Session photo and video originals on the placement rules (DESIGN §9b).
-- They follow the recording policy (server_settings.recording_storage and
-- recording_policies) and the same target: one S3 bucket or the machine
-- holding class:recordings. Only a ready original whose location was removed
-- (media.warn = '') is ever copied; derived files stay local as a cache.
--
-- No row means the original lives only in the local media folder. Object
-- names are random and never reused, even if a media id is reused. A deleted
-- item leaves its row behind (media_id NULL) until the copy is removed.
-- retired_id: a return to local storage retires the copy of this item only
-- after its local original checks out.
CREATE TABLE media_copies (
 object_key TEXT PRIMARY KEY NOT NULL,
 workspace_id INTEGER NOT NULL,
 media_id INTEGER UNIQUE REFERENCES media(id) ON DELETE SET NULL,
 retired_id INTEGER REFERENCES media(id) ON DELETE SET NULL,
 ext TEXT NOT NULL,
 size INTEGER NOT NULL,
 target TEXT NOT NULL,
 digest TEXT NOT NULL,
 local_ok INTEGER NOT NULL DEFAULT 1,
 s3_ok INTEGER NOT NULL DEFAULT 0,
 verified_at INTEGER NOT NULL DEFAULT 0,
 sweep_at INTEGER NOT NULL DEFAULT 0,
 recheck_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX media_copies_band ON media_copies(workspace_id);

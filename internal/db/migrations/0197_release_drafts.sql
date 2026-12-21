-- Keep existing release audiences as they were. A band can explicitly
-- include followers in a release for its aanhang.
ALTER TABLE releases ADD COLUMN include_followers INTEGER NOT NULL DEFAULT 0 CHECK(include_followers IN (0,1));

-- A draft contains a sanitized selection, never an upload or a copy of
-- the source. Its revision is the last edit in milliseconds.
CREATE TABLE release_drafts (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 workspace_id INTEGER REFERENCES workspaces(id) ON DELETE CASCADE,
 account_id INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
 created_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
 source_kind TEXT NOT NULL CHECK(source_kind IN ('file','take','recording','video')),
 source_id INTEGER NOT NULL CHECK(source_id >= 0),
 upload_id INTEGER NOT NULL DEFAULT 0 CHECK(upload_id >= 0),
 fields TEXT NOT NULL CHECK(json_valid(fields)),
 updated_at INTEGER NOT NULL,
 CHECK((workspace_id IS NULL) != (account_id IS NULL))
);
CREATE INDEX draft_band ON release_drafts(workspace_id,updated_at DESC);
CREATE INDEX draft_person ON release_drafts(account_id,updated_at DESC);
CREATE INDEX draft_expiry ON release_drafts(updated_at);

-- An unavailable source must not leave a stale invitation to release it.
CREATE TRIGGER release_draft_hidden AFTER UPDATE OF mod_hidden ON releases
WHEN new.mod_hidden BEGIN
 DELETE FROM release_drafts WHERE workspace_id IS new.workspace_id AND account_id IS new.account_id
 AND ((source_kind='video' AND source_id=new.media_id)
 OR (source_kind!='video' AND source_id=coalesce(new.recording_id,new.card_recording_id)));
END;
CREATE TRIGGER release_draft_recording_removed AFTER DELETE ON recordings BEGIN
 DELETE FROM release_drafts WHERE workspace_id=old.workspace_id AND source_kind!='video'
 AND (source_id=old.id OR upload_id=old.id);
END;
CREATE TRIGGER release_draft_card_removed AFTER DELETE ON card_recordings BEGIN
 DELETE FROM release_drafts WHERE account_id=old.account_id AND source_kind!='video'
 AND (source_id=old.id OR upload_id=old.id);
END;
CREATE TRIGGER release_draft_video_removed AFTER DELETE ON media BEGIN
 DELETE FROM release_drafts WHERE source_kind='video' AND source_id=old.id;
END;

-- One explicitly connected tenant. Credentials are sealed with provider.key.
CREATE TABLE fw_connector (
 id INTEGER PRIMARY KEY CHECK(id=1),
 rev INTEGER NOT NULL DEFAULT 0,
 enabled INTEGER NOT NULL DEFAULT 0,
 disconnecting INTEGER NOT NULL DEFAULT 0,
 endpoint TEXT NOT NULL DEFAULT '',
 prefix TEXT NOT NULL DEFAULT '',
 secret BLOB,
 verified INTEGER NOT NULL DEFAULT 0,
 tier TEXT NOT NULL DEFAULT '',
 video_days INTEGER NOT NULL DEFAULT 0,
 dvr_days INTEGER NOT NULL DEFAULT 0,
 orphan_count INTEGER NOT NULL DEFAULT 0,
 orphan_bytes INTEGER NOT NULL DEFAULT 0,
 checked_at INTEGER NOT NULL DEFAULT 0,
 rotated_at INTEGER NOT NULL DEFAULT 0,
 failures INTEGER NOT NULL DEFAULT 0,
 issue TEXT NOT NULL DEFAULT ''
);
INSERT INTO fw_connector(id) VALUES(1);

-- This outbox must survive deletion of its source. In contrast to
-- derivative jobs its owner, media and event may already be gone.
CREATE TABLE fw_objects (
 id INTEGER PRIMARY KEY,
 workspace_id INTEGER REFERENCES workspaces(id) ON DELETE SET NULL,
 owner_account INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
 event_id INTEGER REFERENCES events(id) ON DELETE SET NULL,
 media_id INTEGER REFERENCES media(id) ON DELETE SET NULL,
 kind TEXT NOT NULL CHECK(kind IN ('stream','dvr','vod')),
 remote_id TEXT NOT NULL,
 remote_name TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('pending','ready','failed','deleting','gone')),
 only_copy INTEGER NOT NULL DEFAULT 0,
 bytes INTEGER NOT NULL DEFAULT 0,
 seconds INTEGER NOT NULL DEFAULT 0,
 created_at INTEGER NOT NULL,
 changed_at INTEGER NOT NULL,
 attempts INTEGER NOT NULL DEFAULT 0,
 due INTEGER NOT NULL DEFAULT 0,
 issue TEXT NOT NULL DEFAULT '',
 UNIQUE(kind,remote_id)
);
CREATE INDEX fw_due ON fw_objects(state,due);
CREATE INDEX fw_media ON fw_objects(media_id);
CREATE INDEX fw_workspace ON fw_objects(workspace_id);
CREATE INDEX fw_account ON fw_objects(owner_account);
CREATE INDEX fw_event ON fw_objects(event_id);
CREATE TRIGGER fw_delete_workspaces BEFORE DELETE ON workspaces
BEGIN
 UPDATE fw_objects SET state=CASE WHEN state='gone' THEN state ELSE 'deleting' END,
   workspace_id=NULL, owner_account=NULL, event_id=NULL, media_id=NULL,
   only_copy=0, due=0 WHERE workspace_id=old.id;
END;
CREATE TRIGGER fw_delete_accounts BEFORE DELETE ON accounts
BEGIN
 UPDATE fw_objects SET state=CASE WHEN state='gone' THEN state ELSE 'deleting' END,
   workspace_id=NULL, owner_account=NULL, event_id=NULL, media_id=NULL,
   only_copy=0, due=0 WHERE owner_account=old.id;
END;
CREATE TRIGGER fw_delete_events BEFORE DELETE ON events
BEGIN
 UPDATE fw_objects SET state=CASE WHEN state='gone' THEN state ELSE 'deleting' END,
   workspace_id=NULL, owner_account=NULL, event_id=NULL, media_id=NULL,
   only_copy=0, due=0 WHERE event_id=old.id;
END;
CREATE TRIGGER fw_delete_media BEFORE DELETE ON media
BEGIN
 UPDATE fw_objects SET state=CASE WHEN state='gone' THEN state ELSE 'deleting' END,
   workspace_id=NULL, owner_account=NULL, event_id=NULL, media_id=NULL,
   only_copy=0, due=0 WHERE media_id=old.id;
END;

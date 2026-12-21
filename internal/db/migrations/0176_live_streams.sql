-- A zero plan limit is unlimited. The live and video switches still apply.
ALTER TABLE plans ADD COLUMN live_hours INTEGER NOT NULL DEFAULT 0 CHECK(live_hours>=0);
ALTER TABLE plans ADD COLUMN frameworks_gb INTEGER NOT NULL DEFAULT 0 CHECK(frameworks_gb>=0);

-- No stream exists just because someone enabled the Live block on a date.
CREATE TABLE live_settings (
 event_id INTEGER PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
 rev INTEGER NOT NULL,
 enabled INTEGER NOT NULL,
 audience TEXT NOT NULL,
 record INTEGER NOT NULL,
 chat INTEGER NOT NULL,
 session INTEGER NOT NULL,
 replay TEXT NOT NULL
);

-- An edit keeps the prior settings, never the ingest key.
CREATE TABLE live_settings_history AS SELECT * FROM live_settings WHERE 0;
CREATE UNIQUE INDEX live_settings_revisions ON live_settings_history(event_id,rev);
CREATE TRIGGER live_settings_snapshot BEFORE UPDATE ON live_settings BEGIN
 INSERT INTO live_settings_history SELECT * FROM live_settings WHERE event_id=old.event_id;
END;
CREATE TRIGGER live_settings_erase AFTER DELETE ON live_settings BEGIN
 DELETE FROM live_settings_history WHERE event_id=old.event_id;
END;

-- No ingest credentials or viewer identities. A fixed home encoder can
-- use the same object for several broadcasts with separate JWT audiences.
CREATE TABLE live_streams (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 streamer INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 workspace_id INTEGER REFERENCES workspaces(id) ON DELETE CASCADE,
 event_id INTEGER REFERENCES events(id) ON DELETE CASCADE,
 audience_band INTEGER REFERENCES workspaces(id) ON DELETE SET NULL,
 audience TEXT NOT NULL CHECK(audience IN ('band','aanhang','hub','followers','public')),
 record INTEGER NOT NULL,
 chat INTEGER NOT NULL,
 session INTEGER NOT NULL,
 replay TEXT NOT NULL CHECK(replay IN ('none','30d','always')),
 rights INTEGER NOT NULL,
 notice INTEGER NOT NULL,
 trial INTEGER NOT NULL,
 encoder INTEGER NOT NULL,
 object_id INTEGER REFERENCES fw_objects(id) ON DELETE SET NULL,
 playback TEXT NOT NULL DEFAULT '',
 state TEXT NOT NULL CHECK(state IN ('preparing','preview','starting','live','interrupted','stopping','ended')),
 created_at INTEGER NOT NULL,
 started_at INTEGER NOT NULL DEFAULT 0,
 seen_at INTEGER NOT NULL DEFAULT 0,
 stopped_at INTEGER NOT NULL DEFAULT 0,
 replay_until INTEGER NOT NULL DEFAULT 0,
 due INTEGER NOT NULL DEFAULT 0,
 CHECK(event_id IS NULL OR audience_band IS NULL)
);
CREATE UNIQUE INDEX one_live_streamer ON live_streams(streamer) WHERE state<>'ended';
CREATE UNIQUE INDEX one_live_band ON live_streams(workspace_id) WHERE state<>'ended';
CREATE UNIQUE INDEX one_live_event ON live_streams(event_id) WHERE state<>'ended';
CREATE INDEX live_due ON live_streams(state,due);
CREATE INDEX live_object ON live_streams(object_id);
-- A band's time remains charged if a member leaves or deletes a date.
-- This ledger contains no event, viewer or band-member identity.
CREATE TABLE live_time (
 stream_id INTEGER PRIMARY KEY,
 workspace_id INTEGER REFERENCES workspaces(id) ON DELETE CASCADE,
 owner_account INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
 started_at INTEGER NOT NULL,
 stopped_at INTEGER NOT NULL
);
CREATE INDEX live_time_owner ON live_time(workspace_id,owner_account,stopped_at);
CREATE TRIGGER live_started AFTER UPDATE OF started_at ON live_streams
WHEN old.started_at=0 AND new.started_at>0 BEGIN
 INSERT INTO live_time VALUES(new.id,new.workspace_id,CASE WHEN new.workspace_id IS NULL THEN new.streamer END,new.started_at,0);
END;
CREATE TRIGGER live_stopped AFTER UPDATE OF stopped_at ON live_streams
WHEN old.stopped_at=0 AND new.stopped_at>0 BEGIN
 UPDATE live_time SET stopped_at=new.stopped_at WHERE stream_id=new.id;
END;
CREATE TABLE live_recordings (
 object_id INTEGER PRIMARY KEY REFERENCES fw_objects(id) ON DELETE CASCADE,
 stream_id INTEGER NOT NULL REFERENCES live_streams(id) ON DELETE CASCADE,
 playback TEXT NOT NULL,
 recorded_at INTEGER NOT NULL
);
CREATE INDEX live_recordings_stream ON live_recordings(stream_id);
-- The lifecycle outbox survives deletion of a streamer, including for a
-- band stream whose FW object was owned by the workspace.
CREATE TRIGGER live_delete BEFORE DELETE ON live_streams BEGIN
 UPDATE live_time SET stopped_at=unixepoch() WHERE stream_id=old.id AND stopped_at=0;
 UPDATE fw_objects SET state='deleting',due=0,only_copy=0 WHERE state<>'gone' AND
  (id=old.object_id OR id IN (SELECT object_id FROM live_recordings WHERE stream_id=old.id));
END;
-- Disable every grant immediately on operator shutdown. On the next
-- connection jobs must invalidate old publishers before accepting starts.
CREATE TRIGGER live_disable AFTER UPDATE OF enabled ON fw_connector WHEN new.enabled=0 BEGIN
 UPDATE live_streams SET state='stopping', stopped_at=unixepoch(), due=0 WHERE state NOT IN ('ended','stopping');
END;
CREATE TRIGGER live_drop AFTER UPDATE OF state ON fw_objects
WHEN new.kind='stream' AND new.state IN ('deleting','gone') BEGIN
 UPDATE live_streams SET state='ended', stopped_at=unixepoch() WHERE object_id=new.id AND state<>'ended';
END;

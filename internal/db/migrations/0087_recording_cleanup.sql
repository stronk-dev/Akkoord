-- The directory is shared across bands. SQLite may reuse the highest
-- INTEGER PRIMARY KEY after a delete, even with outstanding file cleanup.
CREATE TABLE recording_id_clock (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  last_id INTEGER NOT NULL
);
INSERT INTO recording_id_clock VALUES (1, max(
  coalesce((SELECT max(id) FROM recordings),0),
  coalesce((SELECT max(recording_id) FROM take_file_cleanup),0),
  coalesce((SELECT max(retired_id) FROM recording_copies),0)
));
CREATE TRIGGER recording_id_allocated AFTER INSERT ON recordings BEGIN
  UPDATE recording_id_clock SET last_id=max(last_id,NEW.id);
END;

-- Outlives a workspace cascade. Never infer ownership from a directory
-- prefix alone. The server drains these after commit and again at idle.
CREATE TABLE recording_cleanup (
  recording_id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  token TEXT NOT NULL,
  ext TEXT NOT NULL,
  uploading INTEGER NOT NULL,
  received INTEGER NOT NULL,
  size INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  due INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX recording_cleanup_due ON recording_cleanup(due);
CREATE INDEX recording_upload_age ON recordings(updated_at) WHERE state='uploading';
CREATE TRIGGER recording_deleted AFTER DELETE ON recordings BEGIN
  INSERT OR REPLACE INTO recording_cleanup(recording_id,workspace_id,token,ext,uploading,received,size)
    VALUES(OLD.id,OLD.workspace_id,OLD.local_token,OLD.ext,OLD.state='uploading',OLD.received,OLD.size);
END;

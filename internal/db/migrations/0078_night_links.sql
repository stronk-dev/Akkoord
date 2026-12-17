-- A bookmark from before Afspraak maken still points at the converted night.
-- Preserve the session's date, even if the planner subsequently moves the event.
CREATE TABLE night_links (
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  old_key TEXT NOT NULL,
  new_key TEXT NOT NULL,
  event_id INTEGER PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE
);
CREATE INDEX night_links_source ON night_links(workspace_id, old_key);

-- When an event disappears its audio and photos return to a loose session.
-- Keep the chosen day part and any existing progress in that destination.
CREATE TRIGGER linked_night_gone AFTER DELETE ON night_links BEGIN
  UPDATE OR IGNORE archived_nights
     SET night = substr(OLD.new_key, 1, length(OLD.new_key)-length(OLD.event_id)) || '0'
   WHERE workspace_id=OLD.workspace_id AND night=OLD.new_key;
  DELETE FROM archived_nights WHERE workspace_id=OLD.workspace_id AND night=OLD.new_key;
  UPDATE OR IGNORE judge_progress
     SET night = substr(OLD.new_key, 1, length(OLD.new_key)-length(OLD.event_id)) || '0'
   WHERE night=OLD.new_key AND member_id IN (SELECT id FROM members WHERE workspace_id=OLD.workspace_id);
  DELETE FROM judge_progress WHERE night=OLD.new_key AND member_id IN (SELECT id FROM members WHERE workspace_id=OLD.workspace_id);
  UPDATE OR IGNORE notices
     SET what = substr(OLD.new_key, 1, length(OLD.new_key)-length(OLD.event_id)) || '0'
   WHERE kind='judge' AND what=OLD.new_key AND member_id IN (SELECT id FROM members WHERE workspace_id=OLD.workspace_id);
  DELETE FROM notices WHERE kind='judge' AND what=OLD.new_key AND member_id IN (SELECT id FROM members WHERE workspace_id=OLD.workspace_id);
END;

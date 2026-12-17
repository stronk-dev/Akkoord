-- Keep the existing event references and the judge index. SQLite validates
-- triggers on ALTER TABLE, so reinstate the night cleanup after the swap.
DROP TRIGGER linked_night_gone;
CREATE TABLE notices_new (
  id              INTEGER PRIMARY KEY,
  member_id       INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  kind            TEXT    NOT NULL CHECK (kind IN ('mention', 'reply', 'share', 'connect', 'space', 'takes', 'comment', 'approval', 'dm', 'event', 'judge', 'crew', 'reminder')),
  conversation_id INTEGER REFERENCES conversations(id) ON DELETE CASCADE,
  message_id      INTEGER REFERENCES messages(id) ON DELETE CASCADE,
  connection_id   INTEGER REFERENCES band_connections(id) ON DELETE CASCADE,
  space_id        INTEGER REFERENCES spaces(id) ON DELETE CASCADE,
  batch_id        INTEGER REFERENCES publish_batches(id) ON DELETE CASCADE,
  recording_id    INTEGER REFERENCES recordings(id) ON DELETE CASCADE,
  tier_request_id INTEGER REFERENCES tier_requests(id) ON DELETE CASCADE,
  event_id        INTEGER REFERENCES events(id) ON DELETE SET NULL,
  day             TEXT    NOT NULL DEFAULT '',
  what            TEXT    NOT NULL DEFAULT '',
  by_member       INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at      INTEGER NOT NULL, -- unix ms
  read_at         INTEGER
);
INSERT INTO notices_new SELECT * FROM notices;
DROP TABLE notices;
ALTER TABLE notices_new RENAME TO notices;
CREATE INDEX notices_member ON notices(member_id, id);
CREATE UNIQUE INDEX notices_judge ON notices(member_id, what) WHERE kind = 'judge';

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

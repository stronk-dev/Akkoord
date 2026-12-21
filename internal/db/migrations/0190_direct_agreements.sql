-- A booking belongs to its gig, outside the mediation queue. The newest
-- snapshot is current. No access code is stored in readable form.
CREATE TABLE direct_agreements (
    workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    rev INTEGER NOT NULL,
    body TEXT NOT NULL,
    changed_at INTEGER NOT NULL,
    confirmed_at INTEGER NOT NULL DEFAULT 0,
    code_hash BLOB,
    PRIMARY KEY (event_id,rev)
);
CREATE INDEX direct_agreements_band ON direct_agreements(workspace_id);
CREATE INDEX direct_agreements_code ON direct_agreements(code_hash) WHERE code_hash IS NOT NULL;

-- Moving or cancelling a performance must not leave the old code usable,
-- even when the event is subsequently restored.
CREATE TRIGGER direct_agreements_changed AFTER UPDATE OF day,part,start,place,state,kind ON events
WHEN OLD.day IS NOT NEW.day OR OLD.part IS NOT NEW.part OR OLD.start IS NOT NEW.start
  OR OLD.place IS NOT NEW.place OR OLD.state IS NOT NEW.state OR OLD.kind IS NOT NEW.kind
BEGIN
    INSERT INTO direct_agreements(workspace_id,event_id,rev,body,changed_at)
      SELECT workspace_id,event_id,rev+1,body,unixepoch()
        FROM direct_agreements WHERE event_id=NEW.id ORDER BY rev DESC LIMIT 1;
END;

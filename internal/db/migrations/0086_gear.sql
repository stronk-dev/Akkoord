-- Each row is a physical item. A shared room is never its audience.
CREATE TABLE gear_items (
 id INTEGER PRIMARY KEY,
 workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 name TEXT NOT NULL,
 band_owned INTEGER NOT NULL CHECK(band_owned IN (0,1)),
 keeper INTEGER REFERENCES members(id) ON DELETE SET NULL,
 archived INTEGER NOT NULL DEFAULT 0,
 actor INTEGER REFERENCES members(id) ON DELETE SET NULL
);
CREATE INDEX gear_inventory ON gear_items(workspace_id,archived);

CREATE TABLE gear_loans (
 id INTEGER PRIMARY KEY,
 item_id INTEGER NOT NULL REFERENCES gear_items(id) ON DELETE CASCADE,
 borrower INTEGER REFERENCES members(id) ON DELETE SET NULL,
 first_day TEXT NOT NULL,
 last_day TEXT NOT NULL CHECK(last_day>=first_day),
 state TEXT NOT NULL CHECK(state IN ('asked','reserved','out','returned','declined','cancelled')),
 actor INTEGER REFERENCES members(id) ON DELETE SET NULL,
 changed_at INTEGER NOT NULL
);
CREATE INDEX gear_calendar ON gear_loans(item_id,state,first_day,last_day);
CREATE UNIQUE INDEX gear_custody ON gear_loans(item_id) WHERE state='out';

-- One optimistic base across the item and all its loans. Each revision
-- snapshots the whole row that changed, including automatic cancellations.
CREATE TABLE gear_revisions (
 id INTEGER PRIMARY KEY,
 item_id INTEGER NOT NULL REFERENCES gear_items(id) ON DELETE CASCADE,
 base INTEGER NOT NULL,
 actor INTEGER REFERENCES members(id) ON DELETE SET NULL,
 at INTEGER NOT NULL DEFAULT (unixepoch()),
 body TEXT NOT NULL,
 UNIQUE(item_id,base)
);
CREATE INDEX gear_latest ON gear_revisions(item_id,id);

CREATE TRIGGER gear_items_ins AFTER INSERT ON gear_items BEGIN
 INSERT INTO gear_revisions(item_id,base,actor,body)
 SELECT NEW.id,coalesce(max(id),0),NEW.actor,
    json_object('kind','items','id',NEW.id, 'workspace_id',NEW.workspace_id, 'name',NEW.name, 'band_owned',NEW.band_owned, 'keeper',NEW.keeper, 'archived',NEW.archived)
 FROM gear_revisions WHERE item_id=NEW.id;
END;

CREATE TRIGGER gear_items_upd AFTER UPDATE OF workspace_id,name,band_owned,keeper,archived ON gear_items BEGIN
 INSERT INTO gear_revisions(item_id,base,actor,body)
 SELECT NEW.id,coalesce(max(id),0),NEW.actor,
    json_object('kind','items','id',NEW.id, 'workspace_id',NEW.workspace_id, 'name',NEW.name, 'band_owned',NEW.band_owned, 'keeper',NEW.keeper, 'archived',NEW.archived)
 FROM gear_revisions WHERE item_id=NEW.id;
END;

CREATE TRIGGER gear_loans_ins AFTER INSERT ON gear_loans BEGIN
 INSERT INTO gear_revisions(item_id,base,actor,body)
 SELECT NEW.item_id,coalesce(max(id),0),NEW.actor,
    json_object('kind','loans','id',NEW.id, 'item_id',NEW.item_id, 'borrower',NEW.borrower, 'first_day',NEW.first_day, 'last_day',NEW.last_day, 'state',NEW.state, 'changed_at',NEW.changed_at)
 FROM gear_revisions WHERE item_id=NEW.item_id;
END;

CREATE TRIGGER gear_loans_upd AFTER UPDATE OF item_id,borrower,first_day,last_day,state,changed_at ON gear_loans BEGIN
 INSERT INTO gear_revisions(item_id,base,actor,body)
 SELECT NEW.item_id,coalesce(max(id),0),NEW.actor,
    json_object('kind','loans','id',NEW.id, 'item_id',NEW.item_id, 'borrower',NEW.borrower, 'first_day',NEW.first_day, 'last_day',NEW.last_day, 'state',NEW.state, 'changed_at',NEW.changed_at)
 FROM gear_revisions WHERE item_id=NEW.item_id;
END;

-- Membership can end via removal, account erasure, a role change or a
-- merge. Do not lose track of an item already in somebody's hands.
CREATE TRIGGER gear_leave AFTER UPDATE OF tier,removed_at,account_id ON members
WHEN OLD.tier='lid' AND (NEW.tier!='lid' OR NEW.removed_at IS NOT NULL OR NEW.account_id IS NOT OLD.account_id)
BEGIN
 UPDATE gear_loans SET state='cancelled',actor=NULL,changed_at=unixepoch()
 WHERE state IN ('asked','reserved') AND (borrower=OLD.id OR item_id IN
  (SELECT id FROM gear_items WHERE keeper=OLD.id AND band_owned=0));
 UPDATE gear_items SET keeper=NULL,archived=1-band_owned,actor=NULL WHERE keeper=OLD.id AND archived=0;
END;
CREATE TRIGGER gear_delete BEFORE DELETE ON members BEGIN
 UPDATE gear_loans SET state='cancelled',actor=NULL,changed_at=unixepoch()
 WHERE state IN ('asked','reserved') AND (borrower=OLD.id OR item_id IN
  (SELECT id FROM gear_items WHERE keeper=OLD.id AND band_owned=0));
 UPDATE gear_items SET keeper=NULL,archived=1-band_owned,actor=NULL WHERE keeper=OLD.id AND archived=0;
END;

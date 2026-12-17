-- The host band's event owns the assignment, even for an outside helper.
CREATE TABLE crew_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK(role IN ('welcome','door','merch','photo','sound','house','close')),
  brief TEXT NOT NULL DEFAULT '',
  contact TEXT NOT NULL DEFAULT '',
  rev INTEGER NOT NULL DEFAULT 1,
  invite_hash BLOB UNIQUE
);
CREATE INDEX crew_event ON crew_jobs(event_id);
CREATE TABLE crew_helpers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id INTEGER NOT NULL REFERENCES crew_jobs(id) ON DELETE CASCADE,
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  state TEXT NOT NULL CHECK(state IN ('pending','confirmed','declined')),
  UNIQUE(job_id,account_id)
);
CREATE UNIQUE INDEX crew_filled ON crew_helpers(job_id) WHERE state='confirmed';
CREATE INDEX crew_mine ON crew_helpers(account_id);
CREATE TABLE crew_assets (
  job_id INTEGER NOT NULL REFERENCES crew_jobs(id) ON DELETE CASCADE,
  media_id INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
  PRIMARY KEY(job_id,media_id)
) WITHOUT ROWID;

-- A move or a cancellation ends the assignment, even if later undone.
CREATE TRIGGER crew_moved AFTER UPDATE OF day,part,start,place,state,kind ON events
WHEN NEW.day<>OLD.day OR NEW.part<>OLD.part OR NEW.start IS NOT OLD.start
  OR NEW.place<>OLD.place OR NEW.state<>OLD.state OR NEW.kind<>OLD.kind BEGIN
  DELETE FROM crew_jobs WHERE event_id=NEW.id;
END;
CREATE TRIGGER crew_unshared AFTER UPDATE OF shared_at,event_id,state,workspace_id,warn ON media
WHEN NEW.warn<>'' OR NEW.shared_at IS NULL OR NEW.state<>'ready' OR NEW.event_id<>OLD.event_id
  OR NEW.workspace_id<>OLD.workspace_id BEGIN
  DELETE FROM crew_assets WHERE media_id=NEW.id;
END;
CREATE TRIGGER crew_asset_gone AFTER DELETE ON crew_assets BEGIN
  UPDATE crew_jobs SET rev=rev+1 WHERE id=OLD.job_id;
END;
CREATE TRIGGER crew_helper_gone AFTER DELETE ON crew_helpers BEGIN
  UPDATE crew_jobs SET rev=rev+1 WHERE id=OLD.job_id;
END;
CREATE TRIGGER crew_member_changed AFTER UPDATE OF removed_at,tier,account_id,minor ON members
WHEN NEW.removed_at IS NOT NULL OR NEW.tier NOT IN ('lid','invaller','aanhang')
  OR NEW.account_id IS NOT OLD.account_id OR NEW.minor=1 BEGIN
  DELETE FROM crew_helpers WHERE member_id=NEW.id
    OR (account_id=NEW.account_id AND (NEW.minor=1 OR job_id IN
      (SELECT id FROM crew_jobs WHERE workspace_id=NEW.workspace_id)));
END;
CREATE TRIGGER crew_band_block AFTER INSERT ON band_blocks BEGIN
  DELETE FROM crew_helpers WHERE id IN (SELECT h.id FROM crew_helpers h
    JOIN crew_jobs j ON j.id=h.job_id JOIN members m ON m.id=h.member_id
    WHERE (j.workspace_id=NEW.workspace_id AND m.workspace_id=NEW.blocked_ws)
       OR (j.workspace_id=NEW.blocked_ws AND m.workspace_id=NEW.workspace_id));
END;
CREATE TRIGGER crew_person_block AFTER INSERT ON person_blocks BEGIN
  DELETE FROM crew_helpers WHERE id IN (SELECT h.id FROM crew_helpers h
    JOIN crew_jobs j ON j.id=h.job_id JOIN members m ON m.workspace_id=j.workspace_id
    WHERE m.removed_at IS NULL AND m.tier='lid' AND
      ((h.account_id=NEW.account_id AND m.account_id=NEW.blocked_account)
       OR (h.account_id=NEW.blocked_account AND m.account_id=NEW.account_id)));
END;

-- Always bind both keys. A membership can outlive its account on reclaim.
-- Restrict this view by workspace and member on preview and by job on reads.
CREATE VIEW crew_candidates AS
SELECT w.id AS host, m.id AS member_id, m.workspace_id, m.account_id, m.display_name, m.tier
FROM members m JOIN workspaces w
WHERE m.removed_at IS NULL AND m.tier IN ('lid','invaller','aanhang')
  AND NOT EXISTS (SELECT 1 FROM members x WHERE x.account_id=m.account_id AND x.removed_at IS NULL AND x.minor=1)
  AND (m.workspace_id=w.id OR (
    NOT EXISTS (SELECT 1 FROM members x WHERE x.account_id=m.account_id AND x.workspace_id=w.id
                AND (x.removed_at IS NOT NULL OR x.tier NOT IN ('lid','invaller','aanhang')))
    AND NOT EXISTS (SELECT 1 FROM band_blocks b WHERE (b.workspace_id=m.workspace_id AND b.blocked_ws=w.id)
                  OR (b.blocked_ws=m.workspace_id AND b.workspace_id=w.id))))
  AND NOT EXISTS (SELECT 1 FROM members l JOIN person_blocks p
      ON (p.account_id=l.account_id AND p.blocked_account=m.account_id)
      OR (p.account_id=m.account_id AND p.blocked_account=l.account_id)
      WHERE l.workspace_id=w.id AND l.tier='lid' AND l.removed_at IS NULL);
CREATE VIEW crew_active AS
SELECT h.*, c.display_name, c.workspace_id<>c.host AS outside
FROM crew_helpers h JOIN crew_jobs j ON j.id=h.job_id
JOIN crew_candidates c ON c.host=j.workspace_id AND c.member_id=h.member_id AND c.account_id=h.account_id;

-- A cancelled assignment leaves a generic message, never its old details.
CREATE TRIGGER crew_ended BEFORE DELETE ON crew_jobs BEGIN
  INSERT INTO notices(member_id,kind,what,created_at)
    SELECT member_id,'crew','ended',CAST(unixepoch('subsec')*1000 AS INTEGER)
    FROM crew_helpers WHERE job_id=OLD.id AND state IN ('confirmed','pending');
END;

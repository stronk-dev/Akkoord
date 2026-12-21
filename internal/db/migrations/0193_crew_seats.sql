-- A personal crew seat is not a membership. Its private link is consumed
-- by applying, and only the band's subsequent decision activates it.
CREATE TABLE crew_seats (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  account_id INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK(role IN ('welcome','door','merch','photo','sound','house','close')),
  name TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL CHECK(state IN ('invite','pending','active')),
  rev INTEGER NOT NULL DEFAULT 1,
  invite_hash BLOB UNIQUE,
  expires INTEGER NOT NULL DEFAULT 0,
  CHECK ((state='invite')=(account_id IS NULL) AND (state='invite')=(invite_hash IS NOT NULL)),
  UNIQUE(workspace_id,account_id)
);
CREATE INDEX crew_seat_account ON crew_seats(account_id);

-- Only the technical plan for this gig. Moving it resets that permission.
CREATE TABLE crew_shares (
  seat_id INTEGER NOT NULL REFERENCES crew_seats(id) ON DELETE CASCADE,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  PRIMARY KEY(seat_id,event_id)
);
CREATE INDEX crew_shared_event ON crew_shares(event_id);
ALTER TABLE crew_helpers ADD COLUMN seat_id INTEGER REFERENCES crew_seats(id) ON DELETE CASCADE
  CHECK((seat_id IS NULL)<>(member_id IS NULL) AND (state<>'asked' OR seat_id IS NOT NULL));
CREATE INDEX crew_seat_jobs ON crew_helpers(seat_id);
ALTER TABLE scene_notices ADD COLUMN crew_seat INTEGER REFERENCES crew_seats(id) ON DELETE CASCADE;
ALTER TABLE scene_notices ADD COLUMN crew_helper INTEGER REFERENCES crew_helpers(id) ON DELETE CASCADE;
CREATE INDEX crew_seat_notices ON scene_notices(crew_seat) WHERE crew_seat IS NOT NULL;
CREATE INDEX crew_helper_notices ON scene_notices(crew_helper) WHERE crew_helper IS NOT NULL;

CREATE VIEW crew_blocked AS
 SELECT l.workspace_id AS host,p.blocked_account AS account_id FROM members l
 JOIN person_blocks p ON p.account_id=l.account_id WHERE l.tier='lid' AND l.removed_at IS NULL
 UNION ALL SELECT l.workspace_id,p.account_id FROM members l
 JOIN person_blocks p ON p.blocked_account=l.account_id WHERE l.tier='lid' AND l.removed_at IS NULL
 UNION ALL SELECT b.blocked_ws,m.account_id FROM band_blocks b JOIN members m ON m.workspace_id=b.workspace_id
 WHERE m.removed_at IS NULL AND m.tier IN ('lid','invaller','aanhang')
 UNION ALL SELECT b.workspace_id,m.account_id FROM band_blocks b JOIN members m ON m.workspace_id=b.blocked_ws
 WHERE m.removed_at IS NULL AND m.tier IN ('lid','invaller','aanhang');
CREATE VIEW crew_visible_seats AS
 SELECT s.* FROM crew_seats s JOIN accounts a ON a.id=s.account_id AND a.deleted_at IS NULL
 WHERE (s.state='active' OR s.expires>unixepoch())
   AND NOT EXISTS (SELECT 1 FROM crew_blocked b WHERE b.host=s.workspace_id AND b.account_id=s.account_id);
CREATE TRIGGER crew_seat_person_block AFTER INSERT ON person_blocks BEGIN
 DELETE FROM crew_seats WHERE account_id IN (NEW.account_id,NEW.blocked_account)
   AND EXISTS (SELECT 1 FROM crew_blocked WHERE host=crew_seats.workspace_id AND account_id=crew_seats.account_id);
END;
CREATE TRIGGER crew_seat_band_block AFTER INSERT ON band_blocks BEGIN
 DELETE FROM crew_seats WHERE workspace_id IN (NEW.workspace_id,NEW.blocked_ws)
   AND EXISTS (SELECT 1 FROM crew_blocked WHERE host=crew_seats.workspace_id AND account_id=crew_seats.account_id);
END;
CREATE TRIGGER crew_account_gone AFTER UPDATE OF deleted_at ON accounts WHEN NEW.deleted_at IS NOT NULL BEGIN
 DELETE FROM crew_seats WHERE account_id=NEW.id;
END;

DROP VIEW crew_active;
CREATE VIEW crew_active AS
 SELECT h.*, c.display_name, c.workspace_id<>c.host AS outside
 FROM crew_helpers h JOIN crew_jobs j ON j.id=h.job_id
 JOIN crew_candidates c ON c.host=j.workspace_id AND c.member_id=h.member_id AND c.account_id=h.account_id
 UNION ALL
 SELECT h.*,s.name,1 FROM crew_helpers h JOIN crew_jobs j ON j.id=h.job_id
 JOIN crew_visible_seats s ON s.id=h.seat_id AND s.state='active'
 AND s.account_id=h.account_id AND s.workspace_id=j.workspace_id AND s.role=j.role;

-- A separate membership can end without removing the crew seat.
DROP TRIGGER crew_member_changed;
CREATE TRIGGER crew_member_changed AFTER UPDATE OF removed_at,tier,account_id ON members
WHEN NEW.removed_at IS NOT NULL OR NEW.tier NOT IN ('lid','invaller','aanhang')
  OR NEW.account_id IS NOT OLD.account_id BEGIN
  DELETE FROM crew_helpers WHERE member_id=NEW.id
    OR (member_id IS NOT NULL AND account_id=NEW.account_id AND job_id IN
      (SELECT id FROM crew_jobs WHERE workspace_id=NEW.workspace_id));
END;

-- Invalidate the "what ends with this seat" preview when a task changes.
CREATE TRIGGER crew_seat_asked AFTER INSERT ON crew_helpers WHEN NEW.seat_id IS NOT NULL BEGIN
 UPDATE crew_seats SET rev=rev+1 WHERE id=NEW.seat_id;
END;
CREATE TRIGGER crew_seat_decided AFTER UPDATE OF state ON crew_helpers WHEN NEW.seat_id IS NOT NULL BEGIN
 UPDATE crew_seats SET rev=rev+1 WHERE id=NEW.seat_id;
END;
CREATE TRIGGER crew_seat_returned AFTER DELETE ON crew_helpers WHEN OLD.seat_id IS NOT NULL BEGIN
 UPDATE crew_seats SET rev=rev+1 WHERE id=OLD.seat_id;
END;
CREATE TRIGGER crew_plan_withdrawn AFTER DELETE ON crew_shares BEGIN
 UPDATE crew_seats SET rev=rev+1 WHERE id=OLD.seat_id;
END;
CREATE TRIGGER crew_plan_shared AFTER INSERT ON crew_shares BEGIN
 UPDATE crew_seats SET rev=rev+1 WHERE id=NEW.seat_id;
END;

-- Never send a personal notice through a different band's member id.
DROP TRIGGER crew_ended;
CREATE TRIGGER crew_ended BEFORE DELETE ON crew_jobs BEGIN
  INSERT INTO notices(member_id,kind,what,created_at)
    SELECT member_id,'crew','ended',CAST(unixepoch('subsec')*1000 AS INTEGER)
    FROM crew_helpers WHERE job_id=OLD.id AND member_id IS NOT NULL AND state IN ('confirmed','pending');
  INSERT INTO scene_notices(account_id,kind,what,crew_seat,created_at)
    SELECT account_id,'crew','ended',seat_id,CAST(unixepoch('subsec')*1000 AS INTEGER)
    FROM crew_helpers WHERE job_id=OLD.id AND seat_id IS NOT NULL AND state IN ('asked','confirmed','pending');
END;
DROP TRIGGER crew_moved;
CREATE TRIGGER crew_moved AFTER UPDATE OF day,part,start,place,state,kind ON events
WHEN NEW.day<>OLD.day OR NEW.part<>OLD.part OR NEW.start IS NOT OLD.start
  OR NEW.place<>OLD.place OR NEW.state<>OLD.state OR NEW.kind<>OLD.kind BEGIN
  DELETE FROM crew_jobs WHERE event_id=NEW.id
    AND (NEW.state<>OLD.state OR NEW.kind<>OLD.kind OR NEW.state<>'bevestigd'
         OR NEW.kind<>'optreden' OR unixepoch(OLD.day,'+1 day','+12 hours','utc')<=unixepoch()
         OR unixepoch(NEW.day,'+1 day','+12 hours','utc')<=unixepoch());
  UPDATE crew_jobs SET rev=rev+1 WHERE event_id=NEW.id;
  -- Coalesce successive adjustments. Never persist addresses or contact
  -- details. The current schedule is filled in only after checking access.
  DELETE FROM notices WHERE kind='crew'
    AND what IN (SELECT 'moved:'||id FROM crew_jobs WHERE event_id=NEW.id);
  INSERT INTO notices(member_id,kind,what,created_at)
    SELECT h.member_id,'crew','moved:'||j.id,CAST(unixepoch('subsec')*1000 AS INTEGER)
    FROM crew_jobs j JOIN crew_active h ON h.job_id=j.id
    WHERE j.event_id=NEW.id AND h.member_id IS NOT NULL AND h.state IN ('confirmed','pending');
  DELETE FROM crew_shares WHERE event_id=NEW.id;
  DELETE FROM scene_notices WHERE kind='crew'
    AND what IN (SELECT 'moved:'||id FROM crew_jobs WHERE event_id=NEW.id);
  INSERT INTO scene_notices(account_id,kind,what,crew_seat,crew_helper,created_at)
    SELECT h.account_id,'crew','moved:'||j.id,h.seat_id,h.id,CAST(unixepoch('subsec')*1000 AS INTEGER)
    FROM crew_jobs j JOIN crew_active h ON h.job_id=j.id
    WHERE j.event_id=NEW.id AND h.seat_id IS NOT NULL AND h.state IN ('asked','confirmed','pending');
END;

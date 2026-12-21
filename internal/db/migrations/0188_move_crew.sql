-- Keep a live assignment on the same booking. Revoke on cancellation,
-- conversion or expiry. Rescheduling an expired job cannot restore access.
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
    WHERE j.event_id=NEW.id AND h.state IN ('confirmed','pending');
END;

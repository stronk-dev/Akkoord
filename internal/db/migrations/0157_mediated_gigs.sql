-- An accepted proposal has its own slot. Correct only the original
-- placeholders. Never undo edits, replace unrelated details or invalidate
-- a crew assignment (crew_moved fires for a change of time or venue).
UPDATE events AS e SET
 start = CASE WHEN e.start=r.start THEN coalesce(nullif(l.set_start,''),r.start) ELSE e.start END,
 place = CASE WHEN e.place=r.town THEN coalesce(nullif(r.place,''),r.town) ELSE e.place END,
 details = CASE WHEN l.set_start<>'' AND coalesce(json_extract(e.details,'$.set_start'),'') IN ('',r.start)
                THEN json_set(e.details,'$.set_start',l.set_start) ELSE e.details END,
 rev=e.rev+1, updated_at=unixepoch()
FROM evening_asks a JOIN evening_requests r ON r.id=a.request_id
 JOIN evening_lines l ON l.request_id=a.request_id AND l.workspace_id=a.workspace_id
WHERE e.id=a.event_id AND e.workspace_id=a.workspace_id AND a.role='gekozen'
 AND e.kind='optreden' AND e.state IN ('optie','bevestigd') AND e.day=r.day
 AND l.party='band' AND l.cancelled_at IS NULL AND r.deleted_at IS NULL
 AND NOT EXISTS (SELECT 1 FROM crew_jobs j WHERE j.event_id=e.id);

-- A venue copied from the organiser must disappear on personal deletion
-- and on automatic expiry, just as on the original request.
CREATE TRIGGER evening_gig_forget_place AFTER UPDATE OF deleted_at ON evening_requests
WHEN OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL AND OLD.place<>'' BEGIN
 UPDATE events SET place=OLD.town,rev=rev+1,updated_at=unixepoch()
 WHERE id IN (SELECT event_id FROM evening_asks WHERE request_id=OLD.id)
   AND place=OLD.place;
END;

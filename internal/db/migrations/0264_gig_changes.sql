-- What changed on a gig since its link was made (S87, A1 proposal 1F).
--
-- set_changed_at:   unix seconds of the last change to the gig's set: another
--                   setlist linked, or the linked setlist's songs, order,
--                   keys, capo, tempos, notes or breaks changed.
-- times_changed_at: unix seconds of the last change to its start time or to
--                   the day sheet's times (load-in, soundcheck, doors, set
--                   start, curfew).
-- 0 means never changed. Triggers stamp both, so every write path counts
-- (the planner, a venue pick, mediation, a shared evening, a proposal taken).
-- The brief links (server/brief.go) compare them with their own created_at:
-- "Gewijzigd op {dag}: set, tijden".
--
-- show_needs: a brief link that also carries the room needs (counts and
-- kinds from store/needs.go, never names), so the room gets one link with
-- the times, the stage plot and what the band needs from it.
ALTER TABLE events ADD COLUMN set_changed_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE events ADD COLUMN times_changed_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE event_brief_links ADD COLUMN show_needs INTEGER NOT NULL DEFAULT 0 CHECK (show_needs IN (0, 1));

CREATE TRIGGER events_set_changed AFTER UPDATE OF setlist_id ON events
WHEN NEW.setlist_id IS NOT OLD.setlist_id BEGIN
 UPDATE events SET set_changed_at=unixepoch() WHERE id=NEW.id;
END;

CREATE TRIGGER setlists_items_changed AFTER UPDATE OF body_json ON setlists
WHEN json_extract(NEW.body_json,'$.items') IS NOT json_extract(OLD.body_json,'$.items') BEGIN
 UPDATE events SET set_changed_at=unixepoch() WHERE workspace_id=NEW.workspace_id AND setlist_id=NEW.id;
END;

CREATE TRIGGER events_times_changed AFTER UPDATE OF start, details ON events
WHEN NEW.start IS NOT OLD.start
  OR json_extract(NEW.details,'$.load_in') IS NOT json_extract(OLD.details,'$.load_in')
  OR json_extract(NEW.details,'$.soundcheck') IS NOT json_extract(OLD.details,'$.soundcheck')
  OR json_extract(NEW.details,'$.doors') IS NOT json_extract(OLD.details,'$.doors')
  OR json_extract(NEW.details,'$.set_start') IS NOT json_extract(OLD.details,'$.set_start')
  OR json_extract(NEW.details,'$.curfew') IS NOT json_extract(OLD.details,'$.curfew') BEGIN
 UPDATE events SET times_changed_at=unixepoch() WHERE id=NEW.id;
END;

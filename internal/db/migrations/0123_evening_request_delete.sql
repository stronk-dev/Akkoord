-- The organiser deletes their own request (U39, PERSONAS 2.12). The row
-- stays so the bands that answered see "Verwijderd door de organisator" and
-- their planners stay consistent, but everything the organiser gave that
-- names or reaches them is blanked (name, org, phone, wishes, place, how
-- they heard, the coarse network, the mediator's call note) and the status
-- code stops working. deleted_at: when (unix s).
ALTER TABLE evening_requests ADD COLUMN deleted_at INTEGER;

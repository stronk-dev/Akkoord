-- An invaller invited for one date (K47 step 3, UX §4as): the invite names
-- the rehearsal or gig and the part. Joining with it puts the person on that
-- part in the date's line-up and makes their leerlijst from the date's set;
-- the invite's invaller_until is the day after the date.
ALTER TABLE invites ADD COLUMN event_id INTEGER REFERENCES events(id) ON DELETE SET NULL;
ALTER TABLE invites ADD COLUMN event_role TEXT NOT NULL DEFAULT '';

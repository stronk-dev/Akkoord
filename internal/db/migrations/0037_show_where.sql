-- Presence detail (16 Dec 2026, "could 'X has Akkoord open' be more
-- specific? what page, or activities like viewing a plein?"). On by default:
-- the band sees which page you have open and what you are doing there
-- (editing, playing along, recording, listening). Off, the live channel
-- drops both and the band only sees that you have Akkoord open.
ALTER TABLE accounts ADD COLUMN show_where INTEGER NOT NULL DEFAULT 1;

-- A standing weekly rehearsal (M25, band leader 25 Dec 2026: "Vaste regel,
-- geen einde"): one rule with no end date. Its dates are real events,
-- made ahead as far as the planner looks (at least twelve weeks); the rule
-- keeps the last day it made a date for, so a date moved or removed by hand
-- is never made again. A finite series (open 0) becomes a rule only when a
-- lid edits it with "deze en de volgende" and the form said so.
ALTER TABLE event_series ADD COLUMN open INTEGER NOT NULL DEFAULT 0;
ALTER TABLE event_series ADD COLUMN generated_through TEXT;
CREATE INDEX event_series_open ON event_series(generated_through) WHERE open = 1;
-- A date edited on its own ("alleen deze": another time, place or day, or
-- cancelled) is an exception: "deze en de volgende" leaves it as it is and
-- new dates never copy it.
ALTER TABLE events ADD COLUMN series_exception INTEGER NOT NULL DEFAULT 0;

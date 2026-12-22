-- The jam board (DESIGN §7.0.3, store/nightplaces.go): a place the host set
-- by hand on the night's board, one per step and instrument. step is
-- 'r<N>' (round N, from 0) or 's<poolID>' (a pool song of the suggested
-- line-up). Exactly one of rsvp_id or walkin_id names the player; both null
-- is "Open laten" (the house band plays it). Every other place follows the
-- rotation. A player who signs off, or a walk-in taken off the list, takes
-- their places along; places go with the night and with its walk-ins.
CREATE TABLE event_places (
  event_id   INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  step       TEXT    NOT NULL,
  instrument TEXT    NOT NULL,
  rsvp_id    INTEGER REFERENCES event_rsvps(id) ON DELETE CASCADE,
  walkin_id  INTEGER REFERENCES event_walkins(id) ON DELETE CASCADE,
  set_by     INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  set_at     INTEGER NOT NULL,
  PRIMARY KEY (event_id, step, instrument),
  CHECK (rsvp_id IS NULL OR walkin_id IS NULL)
) WITHOUT ROWID;
CREATE INDEX event_places_rsvp ON event_places(rsvp_id) WHERE rsvp_id IS NOT NULL;
CREATE INDEX event_places_walkin ON event_places(walkin_id) WHERE walkin_id IS NOT NULL;

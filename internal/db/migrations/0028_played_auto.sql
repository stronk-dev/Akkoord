-- Gespeeld from the recording (Dec 2026, DESIGN §9 "Played log from the
-- night's recordings"). A planner event's entry fills itself from the band's
-- recordings of that night until someone edits its list by hand.
--   auto = 1: derived; the server rewrites its songs (and day, kind, place
--             from the event) whenever the recordings say otherwise.
--   auto = 0: stored as written (every entry from before this migration).
-- A song that is not a band song is logged by title only: song_id = 0.
-- Toegift (encore) is gone: the column and what it held are dropped.
ALTER TABLE played ADD COLUMN auto INTEGER NOT NULL DEFAULT 0;
ALTER TABLE played_songs DROP COLUMN encore;
CREATE INDEX played_event ON played(event_id) WHERE event_id IS NOT NULL;

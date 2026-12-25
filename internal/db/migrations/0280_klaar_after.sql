-- PROVISIONAL NUMBER (lane set2): renumber to the next free version when landing.
-- Klaar after a few rehearsal plays (M24; band leader 25 Dec 2026, A2 R1-5
-- "Programma telt mee"; DESIGN §4e). A song the band played at this many
-- rehearsal evenings (a Gespeeld entry of kind repetitie, or its item ticked
-- on the rehearsal programme; one evening counts once) works itself out as
-- Klaar, like a song played at a gig. 3 by default; 0: only a gig counts.
-- A lid changes it from the status menu (PATCH /api/band {klaar_after}).
ALTER TABLE workspaces ADD COLUMN klaar_after INTEGER NOT NULL DEFAULT 3 CHECK (klaar_after BETWEEN 0 AND 10);

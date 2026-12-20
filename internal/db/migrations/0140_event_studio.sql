-- A studio day is an appointment (K27; band leader's decision of 20 Dec 2026):
-- a third kind next to repetitie and optreden, planned like a rehearsal (who
-- comes, costs, an invaller); afterwards its page shows the stems and mixes of
-- that day. db.go widens the kind CHECKs of events and played in place
-- (widenChecks). Placeholder number; renumber on landing.
--
-- Bevestigen in sight (same round): who moved an appointment to its current
-- state, so a confirmed date can say "Bevestigd door …". Empty for older rows
-- and for moves the server made itself (mediation).
ALTER TABLE events ADD COLUMN state_by INTEGER REFERENCES members(id) ON DELETE SET NULL;
UPDATE events SET state_by = created_by WHERE state = 'bevestigd' AND rev = 1;

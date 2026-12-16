-- Availability across bands (docs/BANDS.md §13, model M2 built M1-first).
-- Events get a state: voorstel (a candidate date the band answers for),
-- optie (held), bevestigd (confirmed) or geschrapt (cancelled, kept). Existing
-- events were confirmed plans. state_at: when the event took its current
-- state or moved to another day part (unix ms); an automatic answer in the
-- person's other bands is newer than a hand answer given before it.
ALTER TABLE events ADD COLUMN state TEXT NOT NULL DEFAULT 'bevestigd'
  CHECK (state IN ('voorstel', 'optie', 'bevestigd', 'geschrapt'));
ALTER TABLE events ADD COLUMN state_at INTEGER NOT NULL DEFAULT 0;
UPDATE events SET state_at = updated_at * 1000;

-- When the member last gave this answer by hand (also giving the same answer
-- again), unix ms. Newer than the booking behind an automatic answer: an
-- override, which sticks until a stronger or newer booking.
ALTER TABLE availability ADD COLUMN set_ms INTEGER NOT NULL DEFAULT 0;
UPDATE availability SET set_ms = updated_at * 1000;

-- Planner changes name the new states.
CREATE TABLE planner_changes_new (
  id           INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  member_id    INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  day          TEXT    NOT NULL,
  part         TEXT    NOT NULL,
  what         TEXT    NOT NULL CHECK (what IN ('kan', 'misschien', 'niet', 'gewist', 'gepland', 'gewijzigd', 'geschrapt',
                                                'voorgesteld', 'optie', 'bevestigd', 'vrijgegeven', 'teruggehaald')),
  event_kind   TEXT,
  at           INTEGER NOT NULL
);
INSERT INTO planner_changes_new SELECT id, workspace_id, member_id, day, part, what, event_kind, at FROM planner_changes;
DROP TABLE planner_changes;
ALTER TABLE planner_changes_new RENAME TO planner_changes;
CREATE INDEX planner_changes_at ON planner_changes(workspace_id, at);
CREATE INDEX planner_changes_member ON planner_changes(member_id, day, part);

-- Finding a person's bookings in their other bands.
CREATE INDEX events_state_day ON events(state, day) WHERE state IN ('optie', 'bevestigd');

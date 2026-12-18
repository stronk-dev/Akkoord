-- In memoriam (docs/DESIGN.md §10.2d). Two lids mark a member who died
-- (one lid when the band has no other lid). Until the second lid confirms,
-- set_at is NULL. Once set, the member is oud-lid with their name and
-- recordings kept, nothing asks them anything and a quiet mark shows by
-- their name. For 30 days after set_at the person's own signed-in devices
-- can undo it; undoing deletes the row and restores prev_tier.
CREATE TABLE memoriam (
 id INTEGER PRIMARY KEY,
 workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 member_id INTEGER NOT NULL UNIQUE REFERENCES members(id) ON DELETE CASCADE,
 prev_tier TEXT NOT NULL,
 asked_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
 asked_at INTEGER NOT NULL,
 confirmed_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
 set_at INTEGER
);
CREATE INDEX memoriam_ws ON memoriam(workspace_id);

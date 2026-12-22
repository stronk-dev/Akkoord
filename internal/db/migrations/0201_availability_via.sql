-- Voor een bandgenoot invullen: a lid records the answer another member of
-- the band gave elsewhere ("via {naam}"). NULL: the member's own answer,
-- which a via answer never replaces. No foreign key: a member is only ever
-- deleted by a merge, which moves this column first (store.MergeMembers).
ALTER TABLE availability ADD COLUMN answered_by INTEGER;
-- The trail names who answered for whom.
ALTER TABLE planner_changes ADD COLUMN by_member INTEGER;

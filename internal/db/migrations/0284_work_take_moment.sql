-- M45 (A2 BC-8): a werklijst item may carry the take moment it came from:
-- the recording and a span on its own timeline (seconds). The section stays
-- in work_items.section. Reads show the moment only while the member may
-- still hear that take; a deleted recording leaves the song item.
ALTER TABLE work_items ADD COLUMN take_id INTEGER REFERENCES recordings(id) ON DELETE SET NULL;
ALTER TABLE work_items ADD COLUMN take_start REAL;
ALTER TABLE work_items ADD COLUMN take_end REAL;

-- release_saves.offline was reserved in 0166. Keep the low-rate copy
-- local until the operator explicitly assigns its processing duty.
ALTER TABLE recordings ADD COLUMN rlow INTEGER NOT NULL DEFAULT 0 CHECK (rlow IN (0,1));
INSERT INTO placement(subject,mode) VALUES ('job:rlow','app');
INSERT INTO placement_machines(subject,machine_id,created_at) VALUES ('job:rlow','app',0);

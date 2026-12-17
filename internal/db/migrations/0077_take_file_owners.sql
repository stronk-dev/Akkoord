-- 0076 did not retain the band. Even a matching recording number may now
-- belong to another band. Preserve those receipts for manual reconciliation
-- on the original host, outside the automatic unlink queue.
DROP INDEX take_file_cleanup_due;
ALTER TABLE take_file_cleanup RENAME TO take_file_unattributed;

-- The original band and filename survive a purge. Only a live reservation
-- can authorize installation. Removing its take disarms that reservation,
-- even when a new band and take later receive the same numeric IDs.
CREATE TABLE take_file_cleanup (
 workspace_id INTEGER NOT NULL,
 recording_id INTEGER NOT NULL,
 token TEXT NOT NULL,
 ext TEXT NOT NULL,
 due INTEGER NOT NULL,
 reserved_for INTEGER REFERENCES recordings(id) ON DELETE SET NULL,
 CHECK (reserved_for IS NULL OR (reserved_for=recording_id AND token<>'')),
 PRIMARY KEY(recording_id,token,ext)
);
CREATE INDEX take_file_cleanup_due ON take_file_cleanup(due);
CREATE INDEX take_file_reservations ON take_file_cleanup(reserved_for) WHERE reserved_for IS NOT NULL;

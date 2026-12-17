-- Empty token retains the legacy <id>.<ext> layout. Only replacement
-- audio gets a fresh name. The old file survives until the pointer commits.
ALTER TABLE recordings ADD COLUMN local_token TEXT NOT NULL DEFAULT '';
-- No FK: this also owns interrupted installs and consumed browser uploads.
CREATE TABLE take_file_cleanup (
 recording_id INTEGER NOT NULL,
 token TEXT NOT NULL,
 ext TEXT NOT NULL,
 due INTEGER NOT NULL,
 PRIMARY KEY(recording_id,token,ext)
);
CREATE INDEX take_file_cleanup_due ON take_file_cleanup(due);

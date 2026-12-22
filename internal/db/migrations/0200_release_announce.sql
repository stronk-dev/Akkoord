-- Keep schedules made before announcements private until their release.
ALTER TABLE releases ADD COLUMN announce INTEGER NOT NULL DEFAULT 0 CHECK(announce IN (0,1));
CREATE INDEX release_upcoming ON releases(release_at,id) WHERE release_at IS NOT NULL AND announce=1 AND state='live' AND mod_hidden=0;
-- A reminder is a request to receive one notification, not a follow.
-- Publication, withdrawal or hiding the schedule clears it.
CREATE TABLE release_reminders (
 release_id INTEGER NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
 account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 PRIMARY KEY(release_id,account_id)
);
CREATE INDEX release_reminders_account ON release_reminders(account_id);
CREATE TRIGGER release_reminder_removed AFTER UPDATE OF state,mod_hidden,announce ON releases
 WHEN new.state='withdrawn' OR new.mod_hidden OR NOT new.announce BEGIN
 DELETE FROM release_reminders WHERE release_id=new.id;
END;
CREATE TRIGGER release_reminder_delivered AFTER UPDATE OF told_at ON releases
 WHEN new.release_at IS NULL AND new.told_at IS NOT NULL BEGIN
 DELETE FROM release_reminders WHERE release_id=new.id;
END;

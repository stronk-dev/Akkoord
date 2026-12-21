-- Optional topics for the account's single weekly overview. Until the first
-- explicit choice, keep the old band-only mail and the existing in-app topics.
-- Existing fixed offsets stay in force until the next local edit.
ALTER TABLE plein_prefs ADD COLUMN quiet_zone TEXT NOT NULL DEFAULT '';
ALTER TABLE plein_prefs ADD COLUMN weekly_scene INTEGER NOT NULL DEFAULT 1;
ALTER TABLE plein_prefs ADD COLUMN weekly_band INTEGER NOT NULL DEFAULT 0;
ALTER TABLE plein_prefs ADD COLUMN weekly_chosen INTEGER NOT NULL DEFAULT 0;

-- Turning off a device remotely survives automatic subscription refresh.
ALTER TABLE sessions ADD COLUMN push_paused INTEGER NOT NULL DEFAULT 0;

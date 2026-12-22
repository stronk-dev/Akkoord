-- A night hosted by a person (no band) may name one co-host who may start
-- its stream. Deleting that account clears the choice.
ALTER TABLE live_settings ADD COLUMN cohost INTEGER REFERENCES accounts(id) ON DELETE SET NULL;
ALTER TABLE live_settings_history ADD COLUMN cohost INTEGER REFERENCES accounts(id) ON DELETE SET NULL;

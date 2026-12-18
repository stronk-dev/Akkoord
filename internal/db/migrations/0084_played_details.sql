-- Band observations belong to one frozen occurrence, never the song,
-- setlist or recording. Existing entries have no observations.
ALTER TABLE played_songs ADD COLUMN play_note TEXT NOT NULL DEFAULT '';
ALTER TABLE played_songs ADD COLUMN energy TEXT NOT NULL DEFAULT '' CHECK (energy IN ('','rustig','stevig','voluit'));
ALTER TABLE played_songs ADD COLUMN segue TEXT NOT NULL DEFAULT '' CHECK (segue IN ('','door','stop'));

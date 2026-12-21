-- The batch and its order survive removal of the source. Never retain
-- a copy of the source name, chapter list or private notes here.
ALTER TABLE publish_batches ADD COLUMN processed_at INTEGER;
ALTER TABLE recordings ADD COLUMN batch_position INTEGER;

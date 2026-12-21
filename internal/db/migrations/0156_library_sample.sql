-- The two original stores have independent ids. A musician can select one
-- recording without copying audio or changing ownership or placement.
ALTER TABLE musician_cards ADD COLUMN sample_own INTEGER REFERENCES recordings(id) ON DELETE SET NULL
    CHECK (sample_own IS NULL OR (sample_release IS NULL AND sample_recording IS NULL));

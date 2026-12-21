-- Derived alongside the usual playback copy, never a new original.
ALTER TABLE media ADD COLUMN low_copy INTEGER NOT NULL DEFAULT 0 CHECK(low_copy IN (0,1));

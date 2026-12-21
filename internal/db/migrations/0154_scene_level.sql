-- A level is an invitation, never a condition for signing up.
ALTER TABLE social_events ADD COLUMN level TEXT NOT NULL DEFAULT 'all' CHECK (level IN ('all', 'beginners', 'advanced'));

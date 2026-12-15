-- Device links: an invite bound to an existing member attaches a new device
-- (session) to that member instead of creating a new member.
ALTER TABLE invites ADD COLUMN member_id INTEGER REFERENCES members(id) ON DELETE CASCADE;
-- Removed members keep their name for history but can't log in.
ALTER TABLE members ADD COLUMN removed_at INTEGER;

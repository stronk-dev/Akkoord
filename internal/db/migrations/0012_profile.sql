-- Member profile: an uploaded avatar (downscaled by the client, at most 2 MB)
-- and when the member last confirmed their whole planner schedule.
CREATE TABLE member_avatars (
  member_id  INTEGER PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
  mime       TEXT    NOT NULL CHECK (mime IN ('image/png', 'image/jpeg', 'image/webp')),
  bytes      BLOB    NOT NULL,
  updated_at INTEGER NOT NULL -- unix ms; doubles as the avatar URL's version (?v=)
);
ALTER TABLE members ADD COLUMN planner_confirmed_at INTEGER; -- unix s, last "Mijn rooster bevestigen"

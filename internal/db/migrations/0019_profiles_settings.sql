-- Personal settings follow the account: one small JSON document per member,
-- saved with optimistic concurrency (a save names the rev it was based on).
-- Device-only overrides never reach the server.
CREATE TABLE member_settings (
  member_id  INTEGER PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
  body_json  TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(body_json)),
  rev        INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL -- unix ms
);

-- Band profile: a short bio and a logo/photo (same pipeline and limits as
-- member avatars). City, style and the band directory come from another branch.
ALTER TABLE workspaces ADD COLUMN bio TEXT NOT NULL DEFAULT '';
CREATE TABLE workspace_logos (
  workspace_id INTEGER PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  mime         TEXT    NOT NULL CHECK (mime IN ('image/png', 'image/jpeg', 'image/webp')),
  bytes        BLOB    NOT NULL,
  updated_at   INTEGER NOT NULL -- unix ms; doubles as the logo URL's version (?v=)
);

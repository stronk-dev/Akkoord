-- Opnames 2 (DESIGN §9): private until shared, helpers, unread notices and
-- what the server derived with ffmpeg.
--
-- visibility: 'private' = the uploader's own round ("eigen ronde"): only the
-- uploader and the members in recording_helpers see it; 'band' = everyone.
-- Rows that exist now stay visible to the band (the column default); new
-- recordings are created 'private' by the server. A condensed version (child)
-- follows its parent. shared_at is when it was shared with the band (NULL for
-- recordings from before this migration, so they raise no notice).
ALTER TABLE recordings ADD COLUMN visibility TEXT NOT NULL DEFAULT 'band' CHECK (visibility IN ('private', 'band'));
ALTER TABLE recordings ADD COLUMN shared_at INTEGER;

-- Server-side derivations (only when ffmpeg is available; all optional):
--   probed     1 once ffprobe/decoding measured the duration; the stored
--              duration is then the server's and edits cannot change it
--   meta_json  {"format","codec","rate","channels","bitrate"} from ffprobe
--   proxy_ext  the listening proxy <id>.proxy.<ext> ('' = none)
--   peak_rate  sample rate of the multi-resolution peaks <id>.peaks.<spp> (0 = none)
ALTER TABLE recordings ADD COLUMN probed INTEGER NOT NULL DEFAULT 0;
ALTER TABLE recordings ADD COLUMN meta_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE recordings ADD COLUMN proxy_ext TEXT NOT NULL DEFAULT '';
ALTER TABLE recordings ADD COLUMN peak_rate INTEGER NOT NULL DEFAULT 0;

-- "Meekijken": members the uploader invited into a private round. They see
-- and edit the recording like the uploader, but only the uploader shares it.
CREATE TABLE recording_helpers (
  recording_id INTEGER NOT NULL REFERENCES recordings(id) ON DELETE CASCADE,
  member_id    INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  added_at     INTEGER NOT NULL,
  PRIMARY KEY (recording_id, member_id)
);
CREATE INDEX recording_helpers_member ON recording_helpers(member_id);

-- A member opened a recording that was shared with them (the unread marker).
CREATE TABLE recording_seen (
  member_id    INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  recording_id INTEGER NOT NULL REFERENCES recordings(id) ON DELETE CASCADE,
  seen_at      INTEGER NOT NULL,
  PRIMARY KEY (member_id, recording_id)
);

-- Recordings follow-ups (DESIGN §9): condensed versions, timed comments, favourite takes.
--
-- A condensed version ("ingekorte versie") is a recording row of its own with
-- parent_id set: it reuses the chunked upload and the audio endpoint, is never
-- listed, and goes when its parent goes. cuts_json are the spans of the
-- parent's timeline that were cut out ([{"start","end"}], sorted), so players
-- map times between the two files. Only the newest complete one is kept.
ALTER TABLE recordings ADD COLUMN parent_id INTEGER REFERENCES recordings(id) ON DELETE CASCADE;
ALTER TABLE recordings ADD COLUMN cuts_json TEXT NOT NULL DEFAULT '[]';
CREATE INDEX recordings_parent ON recordings(parent_id) WHERE parent_id IS NOT NULL;

-- Timed comments on a recording (SoundCloud style). at is seconds on the
-- recording's own timeline; a reply has parent_id and the parent's time.
-- A comment with replies is blanked (deleted = 1) instead of removed.
CREATE TABLE recording_comments (
  id           INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  recording_id INTEGER NOT NULL REFERENCES recordings(id) ON DELETE CASCADE,
  member_id    INTEGER REFERENCES members(id) ON DELETE SET NULL,
  parent_id    INTEGER REFERENCES recording_comments(id) ON DELETE CASCADE,
  at           REAL    NOT NULL,
  body         TEXT    NOT NULL,
  deleted      INTEGER NOT NULL DEFAULT 0,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);
CREATE INDEX recording_comments_rec ON recording_comments(recording_id, at);

-- "Kies de take": a member's favourite chapter (by its stable id in
-- chapters_json) for a song, one per member and song.
CREATE TABLE recording_takes (
  member_id    INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  song_id      INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  recording_id INTEGER NOT NULL REFERENCES recordings(id) ON DELETE CASCADE,
  chapter      TEXT    NOT NULL,
  updated_at   INTEGER NOT NULL,
  PRIMARY KEY (member_id, song_id)
);
CREATE INDEX recording_takes_song ON recording_takes(workspace_id, song_id);

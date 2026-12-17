-- Machine suggestions are disposable. A confirmed edit only lives in
-- song_alignment_revisions, never here. No lyrics or media are stored.
CREATE TABLE song_alignment_proposals (
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  recording_id INTEGER NOT NULL REFERENCES recordings(id) ON DELETE CASCADE,
  song_id INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  song_rev INTEGER NOT NULL,
  signature TEXT NOT NULL,
  vocal INTEGER NOT NULL CHECK(vocal IN (0,1)),
  blocks_json TEXT NOT NULL CHECK(json_valid(blocks_json)),
  PRIMARY KEY(workspace_id,recording_id,song_id,source)
);

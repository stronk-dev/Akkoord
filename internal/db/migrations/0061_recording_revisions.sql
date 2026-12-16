-- A republished take may have different audio. Keep its history for export,
-- but never audition or restore an edit against a different source timeline.
ALTER TABLE recordings ADD COLUMN audio_rev INTEGER NOT NULL DEFAULT 0;
CREATE TABLE recording_revisions (
  recording_id INTEGER NOT NULL REFERENCES recordings(id) ON DELETE CASCADE,
  rev INTEGER NOT NULL,
  author_id INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  band INTEGER NOT NULL,
  edit_json TEXT NOT NULL,
  PRIMARY KEY (recording_id,rev)
) WITHOUT ROWID;
CREATE TABLE recording_review_seen (
  recording_id INTEGER NOT NULL REFERENCES recordings(id) ON DELETE CASCADE,
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  rev INTEGER NOT NULL,
  PRIMARY KEY (member_id,recording_id)
) WITHOUT ROWID;

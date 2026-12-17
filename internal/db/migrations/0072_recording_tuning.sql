-- Shared correction is independent of the chapter edit document and of
-- individual practice settings. A new audio revision starts at concert pitch.
CREATE TABLE recording_tuning (
  recording_id INTEGER NOT NULL REFERENCES recordings(id) ON DELETE CASCADE,
  audio_rev INTEGER NOT NULL,
  rev INTEGER NOT NULL,
  cents INTEGER NOT NULL CHECK (cents BETWEEN -100 AND 100),
  author_id INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (recording_id, audio_rev, rev)
) WITHOUT ROWID;

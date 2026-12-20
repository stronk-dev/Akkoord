-- A recording's correction is now a semitone part plus a fine part of at
-- most ±50 cents, stored as one total of at most an octave either way
-- (−1200..1200; was −100..100). A take recorded a semitone and 30 cents low
-- is +130. Existing values stay valid. Nothing references this table, so it
-- is rebuilt with the wider check.
CREATE TABLE recording_tuning_new (
  recording_id INTEGER NOT NULL REFERENCES recordings(id) ON DELETE CASCADE,
  audio_rev INTEGER NOT NULL,
  rev INTEGER NOT NULL,
  cents INTEGER NOT NULL CHECK (cents BETWEEN -1200 AND 1200),
  author_id INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (recording_id, audio_rev, rev)
) WITHOUT ROWID;
INSERT INTO recording_tuning_new SELECT recording_id, audio_rev, rev, cents, author_id, created_at FROM recording_tuning;
DROP TABLE recording_tuning;
ALTER TABLE recording_tuning_new RENAME TO recording_tuning;

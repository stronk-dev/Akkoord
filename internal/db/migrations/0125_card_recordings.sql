-- A musician's own recordings on the Muzikantkaart (DESIGN §7.0.5, §6.6;
-- U71): a solo or practice recording that belongs to the card's account,
-- never to a band. Private to the account until it is chosen as "Zo klinkt
-- het"; then it is played to whoever may see the card (signed in, not
-- blocked by the person). One file is one recording: no chapters, takes or
-- sessions.
--
-- The original lives at <recordings dir>/card/<id>.<ext> while it is local;
-- the listening copy (<id>.proxy.webm, metadata stripped) stays local.
-- state        uploading (chunks still coming) | ready
-- peaks_json   an overview waveform, [min,max,...] int8 pairs
-- proxy        '' none | 'webm': the listening copy made by ffmpeg
-- object_key, target, digest, local_ok, remote_ok: its copy under the
--              recordings data class (the S3 bucket or the machine that
--              holds class:recordings), as recording_copies has it for a
--              band's recording. A deleted row leaves a tombstone in
--              recording_copies so the copy is retired.
-- Deleting the card or the account deletes the rows (and so the files).
CREATE TABLE card_recordings (
  id          INTEGER PRIMARY KEY,
  account_id  INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name        TEXT    NOT NULL DEFAULT '',
  ext         TEXT    NOT NULL DEFAULT '',
  mime        TEXT    NOT NULL DEFAULT '',
  size        INTEGER NOT NULL,
  received    INTEGER NOT NULL DEFAULT 0,
  state       TEXT    NOT NULL DEFAULT 'uploading' CHECK (state IN ('uploading', 'ready')),
  duration    REAL    NOT NULL DEFAULT 0,
  peaks_json  TEXT    NOT NULL DEFAULT '[]',
  proxy       TEXT    NOT NULL DEFAULT '' CHECK (proxy IN ('', 'webm')),
  derived     INTEGER NOT NULL DEFAULT 0, -- the server's work on it is done (or skipped)
  object_key  TEXT    NOT NULL DEFAULT '',
  target      TEXT    NOT NULL DEFAULT '',
  digest      TEXT    NOT NULL DEFAULT '',
  local_ok    INTEGER NOT NULL DEFAULT 1,
  remote_ok   INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL, -- unix ms
  updated_at  INTEGER NOT NULL
);
CREATE INDEX card_recordings_account ON card_recordings(account_id);

-- "Zo klinkt het" may be one of the person's own recordings instead of a
-- band release (at most one of the two is set).
ALTER TABLE musician_cards ADD COLUMN sample_recording INTEGER REFERENCES card_recordings(id) ON DELETE SET NULL;

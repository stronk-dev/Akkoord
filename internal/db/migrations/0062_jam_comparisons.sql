-- One approved pool shape per account and jam per rolling hour. Never
-- store the comparison result or any song, band or repertoire keys here.
CREATE TABLE jam_comparisons (
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  fingerprint BLOB NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY(event_id, account_id)
) WITHOUT ROWID;
CREATE INDEX jam_comparisons_time ON jam_comparisons(at);

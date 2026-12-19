-- Data rights and operator pages (DESIGN §6.5 and §6.7, decided 16 Dec 2026).

-- Account verwijderen: "everything stays, only the login goes". The band
-- keeps every song, revision, message and recording under the member's name;
-- the account loses its passkeys, password, recovery phrase, devices and
-- sessions, its memberships end (removed_at, shown as a former member) and
-- this mark makes sure no flow can sign it in or move it again.
ALTER TABLE accounts ADD COLUMN deleted_at INTEGER;

-- Probleem melden: a member's report to the server admin (/beheer →
-- Meldingen). Only what the person ticked: the route with band and ids
-- redacted, the version, a coarse browser label, optionally the screen size
-- and the last client errors (redacted). Never song text.
CREATE TABLE problem_reports (
  id         INTEGER PRIMARY KEY,
  account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  name       TEXT    NOT NULL DEFAULT '',  -- the reporter's name in the band they were in
  note       TEXT    NOT NULL,
  route      TEXT    NOT NULL DEFAULT '',
  version    TEXT    NOT NULL DEFAULT '',
  browser    TEXT    NOT NULL DEFAULT '',
  screen     TEXT    NOT NULL DEFAULT '',
  errors     TEXT    NOT NULL DEFAULT '',  -- one per line
  created_at INTEGER NOT NULL,
  done_at    INTEGER,
  done_by    TEXT    NOT NULL DEFAULT ''
);
CREATE INDEX problem_reports_open ON problem_reports(done_at, created_at);

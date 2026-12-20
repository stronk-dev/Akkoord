-- Operator notices (DESIGN §6.4, The server calls its admins): which server
-- conditions are active (a band request or a report waits, no or a stale
-- backup, a nearly full disk, a machine out of contact), so each reaches the
-- admins once until it is resolved (store/opsnotices.go).
--
-- Before this file runs, db.go widens scene_notices.kind with 'server': the
-- notice in each admin's bell (and so push and e-mail, kind "beheer").

CREATE TABLE ops_conditions (
  key        TEXT    PRIMARY KEY,
  since      INTEGER NOT NULL, -- unix s: first seen
  noticed_at INTEGER           -- unix s: the admins were told; NULL: not yet
) WITHOUT ROWID;

-- Band opheffen (docs/DESIGN.md §10.2e). Every lid agrees after the band
-- export was downloaded; then 30 days in which a lid or the server admin can
-- undo it; after that everything of the band is deleted through the normal
-- paths (the workspace cascade, recording and part cleanup, media removal).
--
-- workspaces.status_reason gains 'opheffen' (read-only during the 30 days)
-- and notices.kind gains 'opheffen' (a proposal in a lid's bell, what = the
-- proposal's started_at); db.go widens both CHECKs in place.
--
-- band_closures      one open proposal or closure per band. agreed_at and
--                    wipe_at stay NULL while lids are still agreeing.
-- band_closure_votes the lids who agreed.
-- band_exports       the latest download of the band export (by a lid).
CREATE TABLE band_closures (
  workspace_id INTEGER PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  started_by   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  started_name TEXT    NOT NULL DEFAULT '',
  started_at   INTEGER NOT NULL, -- unix s
  agreed_at    INTEGER,          -- unix s: every lid agreed, the 30 days run
  wipe_at      INTEGER           -- unix s: from here the band is deleted
);
CREATE INDEX band_closures_due ON band_closures(wipe_at) WHERE wipe_at IS NOT NULL;

CREATE TABLE band_closure_votes (
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  member_id    INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  at           INTEGER NOT NULL, -- unix s
  PRIMARY KEY (workspace_id, member_id)
) WITHOUT ROWID;

CREATE TABLE band_exports (
  workspace_id INTEGER PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  member_id    INTEGER REFERENCES members(id) ON DELETE SET NULL,
  at           INTEGER NOT NULL -- unix s
);

-- A person block outlives the membership it was made on: blocks hold per
-- account (blocked_account), so wiping the blocked person's band (or any
-- other deletion of that member row) must not unblock them. blocked_member
-- becomes SET NULL; a detached block is listed by its own id (the name it
-- was made with stays) and still applies to the whole account.
CREATE TABLE person_blocks_new (
  id              INTEGER PRIMARY KEY,
  account_id      INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  blocked_member  INTEGER REFERENCES members(id) ON DELETE SET NULL,
  blocked_account INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
  name            TEXT    NOT NULL DEFAULT '', -- "Kees · De Kraaien" when blocked
  created_at      INTEGER NOT NULL
);
INSERT INTO person_blocks_new(account_id, blocked_member, blocked_account, name, created_at)
  SELECT account_id, blocked_member, blocked_account, name, created_at FROM person_blocks;
-- The crew views name person_blocks: the legacy rename leaves them alone
-- (they resolve again once the new table has the name).
PRAGMA legacy_alter_table = ON;
DROP TABLE person_blocks;
ALTER TABLE person_blocks_new RENAME TO person_blocks;
PRAGMA legacy_alter_table = OFF;
CREATE UNIQUE INDEX person_blocks_pair ON person_blocks(account_id, blocked_member);
CREATE INDEX person_blocks_blocked ON person_blocks(blocked_account);
-- Dropped with the old table (0083_crew.sql): put back unchanged.
CREATE TRIGGER crew_person_block AFTER INSERT ON person_blocks BEGIN
  DELETE FROM crew_helpers WHERE id IN (SELECT h.id FROM crew_helpers h
    JOIN crew_jobs j ON j.id=h.job_id JOIN members m ON m.workspace_id=j.workspace_id
    WHERE m.removed_at IS NULL AND m.tier='lid' AND
      ((h.account_id=NEW.account_id AND m.account_id=NEW.blocked_account)
       OR (h.account_id=NEW.blocked_account AND m.account_id=NEW.account_id)));
END;

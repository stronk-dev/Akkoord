-- Minimum age 16 (U12). Everyone on a server is 16 or older: whoever makes
-- an account ticks "Ik ben 16 of ouder" and the time of that declaration is
-- kept with the account (unix s; NULL for accounts made before this rule).
-- A band request carries the tick until its start code makes the account.
-- Melden gains the category jonger16 (db.go widens reports' CHECK).
ALTER TABLE accounts ADD COLUMN age16_at INTEGER;
ALTER TABLE band_requests ADD COLUMN age16_at INTEGER;

-- The "jonger dan 16" mark (members.minor, minor_by, 0032) is retired: no
-- code reads or writes it any more. The columns stay so an old mark remains
-- readable in the person's data export. The crew rules stop using it.
DROP TRIGGER crew_member_changed;
CREATE TRIGGER crew_member_changed AFTER UPDATE OF removed_at,tier,account_id ON members
WHEN NEW.removed_at IS NOT NULL OR NEW.tier NOT IN ('lid','invaller','aanhang')
  OR NEW.account_id IS NOT OLD.account_id BEGIN
  DELETE FROM crew_helpers WHERE member_id=NEW.id
    OR (account_id=NEW.account_id AND job_id IN
      (SELECT id FROM crew_jobs WHERE workspace_id=NEW.workspace_id));
END;

DROP VIEW crew_active;
DROP VIEW crew_candidates;
CREATE VIEW crew_candidates AS
SELECT w.id AS host, m.id AS member_id, m.workspace_id, m.account_id, m.display_name, m.tier
FROM members m JOIN workspaces w
WHERE m.removed_at IS NULL AND m.tier IN ('lid','invaller','aanhang')
  AND (m.workspace_id=w.id OR (
    NOT EXISTS (SELECT 1 FROM members x WHERE x.account_id=m.account_id AND x.workspace_id=w.id
                AND (x.removed_at IS NOT NULL OR x.tier NOT IN ('lid','invaller','aanhang')))
    AND NOT EXISTS (SELECT 1 FROM band_blocks b WHERE (b.workspace_id=m.workspace_id AND b.blocked_ws=w.id)
                  OR (b.blocked_ws=m.workspace_id AND b.workspace_id=w.id))))
  AND NOT EXISTS (SELECT 1 FROM members l JOIN person_blocks p
      ON (p.account_id=l.account_id AND p.blocked_account=m.account_id)
      OR (p.account_id=m.account_id AND p.blocked_account=l.account_id)
      WHERE l.workspace_id=w.id AND l.tier='lid' AND l.removed_at IS NULL);
CREATE VIEW crew_active AS
SELECT h.*, c.display_name, c.workspace_id<>c.host AS outside
FROM crew_helpers h JOIN crew_jobs j ON j.id=h.job_id
JOIN crew_candidates c ON c.host=j.workspace_id AND c.member_id=h.member_id AND c.account_id=h.account_id;

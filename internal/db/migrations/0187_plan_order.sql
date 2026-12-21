-- Preserve the existing admin list (basis, then plan key). Leave gaps
-- so a plan can be moved without rewriting the other plans' revisions.
ALTER TABLE plans ADD COLUMN plan_rank INTEGER NOT NULL DEFAULT 0 CHECK(plan_rank >= 0);
UPDATE plans SET plan_rank = 10 * (
    SELECT count(*) FROM plans AS earlier
    WHERE earlier.key <> 'basis' AND earlier.key <= plans.key
) WHERE key <> 'basis';

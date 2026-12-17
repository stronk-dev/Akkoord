-- A profile lists everything a member plays. Only the usual subset is
-- assigned automatically. NULL asks for confirmation instead of guessing
-- which of several existing roles to use. Old single roles keep working.
ALTER TABLE member_roles ADD COLUMN usual INTEGER DEFAULT 1 CHECK (usual IN (0, 1));
UPDATE member_roles SET usual = NULL WHERE member_id IN (
    SELECT member_id FROM member_roles GROUP BY member_id HAVING count(*) > 1
);

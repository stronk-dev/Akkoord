-- A personal band invite (DESIGN §6.1): single use, made for one named
-- person, admits on use without the number comparison. personal_for is the
-- name the lid typed; '' is an ordinary (multi-use, approved) invite.
ALTER TABLE invites ADD COLUMN personal_for TEXT NOT NULL DEFAULT '';
-- A member let in by a personal invite. The band's lids may still refuse
-- them until refuse_until (unix s); refusing removes the member and keeps
-- the row as the trail: the name on the link, who refused and when.
ALTER TABLE members ADD COLUMN personal_for TEXT NOT NULL DEFAULT '';
ALTER TABLE members ADD COLUMN refuse_until INTEGER;
ALTER TABLE members ADD COLUMN refused_by INTEGER REFERENCES members(id) ON DELETE SET NULL;
ALTER TABLE members ADD COLUMN refused_at INTEGER;
CREATE INDEX members_refuse ON members(workspace_id, refuse_until) WHERE refuse_until IS NOT NULL;

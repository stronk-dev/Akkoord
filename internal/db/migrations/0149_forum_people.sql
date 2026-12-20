-- Forum authority belongs to an account. Profile ids are presentation
-- handles only: a member id or the negative id of a visible musician card.
CREATE VIEW forum_people AS
 SELECT m.id AS profile,m.account_id AS person,m.display_name AS name,w.name AS band,m.workspace_id AS workspace
 FROM members m JOIN workspaces w ON w.id=m.workspace_id
 WHERE m.removed_at IS NULL AND m.tier IN ('lid','invaller') AND m.account_id IS NOT NULL
 UNION ALL SELECT -c.id,c.account_id,c.name,'',0 FROM musician_cards c WHERE c.shown=1;

CREATE TABLE forum_moderators(
 plein_id INTEGER NOT NULL REFERENCES pleinen(id) ON DELETE CASCADE,
 person INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 profile INTEGER NOT NULL,
 label TEXT NOT NULL,
 PRIMARY KEY(plein_id,person)
) WITHOUT ROWID;
INSERT OR IGNORE INTO forum_moderators
 SELECT pm.plein_id,f.person,f.profile,f.name FROM plein_moderators pm JOIN forum_people f ON f.profile=pm.member_id;
DROP TABLE plein_moderators;
ALTER TABLE pleinen ADD COLUMN proposer INTEGER REFERENCES accounts(id) ON DELETE SET NULL;
ALTER TABLE pleinen ADD COLUMN offered_to INTEGER REFERENCES accounts(id) ON DELETE SET NULL;
ALTER TABLE pleinen ADD COLUMN offer_profile INTEGER;
UPDATE pleinen SET owner_ws=NULL,
 proposer=(SELECT account_id FROM members WHERE id=proposed_by),
 offered_to=(SELECT person FROM forum_people WHERE profile=offer_member),
 offer_profile=offer_member;

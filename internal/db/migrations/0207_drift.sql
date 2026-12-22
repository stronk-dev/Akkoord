-- Stil geworden (docs/DESIGN.md §10.2f, store/drift.go). When a lid or an
-- invaller has not answered or opened anything in their band for six weeks,
-- the band's other lids get one quiet notice (kind 'stil', widened in db.go).
--
-- opened_at: the last time this member opened their band (unix s), stamped
-- at most daily when a session resolves the member. Until now only the
-- account's devices knew a last visit, so the stamp starts from the
-- account's newest device visit: a quiet spell never starts before it.
-- drift_noticed_at: when the lids were told of the current quiet spell, so
-- the same spell is told once; a sign of life after it starts a new spell.
ALTER TABLE members ADD COLUMN opened_at INTEGER;
ALTER TABLE members ADD COLUMN drift_noticed_at INTEGER;
UPDATE members SET opened_at = (SELECT max(max(s.last_seen_at, coalesce(s.seen, 0))) FROM sessions s WHERE s.account_id = members.account_id)
 WHERE account_id IS NOT NULL;
-- One notice per lid per spell: what = "{member id}:{last sign of life}".
CREATE UNIQUE INDEX notices_stil ON notices(member_id, what) WHERE kind = 'stil';

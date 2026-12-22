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
-- The six weeks count only while the band is in use (leader, 22 Dec 2026):
-- used_at is the last time anyone opened the band (unix s); used_since the
-- start of the current stretch of use. When the band is opened after a
-- whole-band pause (BandPause without anyone opening it), used_since starts
-- again, and nobody counts as quiet from before it.
ALTER TABLE workspaces ADD COLUMN used_at INTEGER;
ALTER TABLE workspaces ADD COLUMN used_since INTEGER;
UPDATE workspaces SET used_at = (SELECT max(m.opened_at) FROM members m WHERE m.workspace_id = workspaces.id);
-- The days the other lids were told about a quiet spell of this member: in
-- the member's own export (the day only, never who was told).
CREATE TABLE quiet_told (
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  PRIMARY KEY (member_id, day)
) WITHOUT ROWID;

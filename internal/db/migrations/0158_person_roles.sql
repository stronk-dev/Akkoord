-- Preserve existing assignments and explicit date copies. Old voice parts
-- were required. New singers choose their part independently of instrument.
ALTER TABLE band_lineup ADD COLUMN lead INTEGER NOT NULL DEFAULT 0;
ALTER TABLE band_lineup ADD COLUMN own_part INTEGER NOT NULL DEFAULT 1;
ALTER TABLE event_lineup ADD COLUMN lead INTEGER NOT NULL DEFAULT 0;
ALTER TABLE event_lineup ADD COLUMN own_part INTEGER NOT NULL DEFAULT 1;

-- An existing plan is authoritative. Keep other skills as occasional.
UPDATE member_roles SET usual=0 WHERE member_id IN (
 SELECT m.id FROM members m WHERE m.tier='lid' AND EXISTS (
 SELECT 1 FROM band_lineup b WHERE b.workspace_id=m.workspace_id));
INSERT INTO member_roles(member_id, role, usual)
 SELECT b.member_id, b.role, 1 FROM band_lineup b JOIN members m ON m.id=b.member_id
 WHERE m.tier='lid' AND b.role<>''
 ON CONFLICT(member_id,role) DO UPDATE SET usual=1;

-- Snapshot the standing roles in bands that used the profile defaults.
WITH defaults AS MATERIALIZED (
 SELECT m.workspace_id AS ws, m.id AS mid, coalesce(r.role,'') AS role,
 row_number() OVER (PARTITION BY m.workspace_id ORDER BY m.id,r.role) AS pos
 FROM members m LEFT JOIN member_roles r ON r.member_id=m.id AND r.usual=1
 WHERE m.removed_at IS NULL AND m.tier='lid'
 AND NOT EXISTS (SELECT 1 FROM memoriam x WHERE x.member_id=m.id AND x.set_at IS NOT NULL)
 AND NOT EXISTS (SELECT 1 FROM band_lineup b WHERE b.workspace_id=m.workspace_id))
INSERT INTO band_lineup(workspace_id,pos,member_id,role) SELECT ws,pos,mid,role FROM defaults;

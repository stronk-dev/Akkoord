-- Existing plans retain existing behaviour. A new basis plan can opt out
-- of expensive processing without losing any already published files.
ALTER TABLE plans ADD COLUMN max_file_mb INTEGER NOT NULL DEFAULT 0 CHECK(max_file_mb>=0);
ALTER TABLE plans ADD COLUMN parts TEXT NOT NULL DEFAULT 'auto' CHECK(parts IN ('auto','request','off'));
ALTER TABLE plans ADD COLUMN video INTEGER NOT NULL DEFAULT 1;
ALTER TABLE plans ADD COLUMN alignment INTEGER NOT NULL DEFAULT 1;
ALTER TABLE plans ADD COLUMN live INTEGER NOT NULL DEFAULT 0;
ALTER TABLE plans ADD COLUMN rev INTEGER NOT NULL DEFAULT 0;
ALTER TABLE workspaces ADD COLUMN cap_rev INTEGER NOT NULL DEFAULT 0;
ALTER TABLE workspaces ADD COLUMN cap_overrides TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(cap_overrides));

-- Operator-owned configuration history only. No account data or band content.
CREATE TABLE capability_revisions (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 plan_key TEXT NOT NULL,
 workspace_id INTEGER REFERENCES workspaces(id) ON DELETE CASCADE,
 base INTEGER REFERENCES capability_revisions(id),
 snapshot TEXT NOT NULL CHECK(json_valid(snapshot)),
 created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
INSERT INTO capability_revisions(plan_key,snapshot)
 SELECT key,json_object('key',key,'label',label,'max_members',max_members,
 'storage_mb',storage_mb,'media_mb',media_mb,'max_file_mb',max_file_mb,
 'may_invite',may_invite,'may_public',may_public,'parts',parts,
 'video',video,'alignment',alignment,'live',live) FROM plans;
UPDATE plans SET rev=(SELECT id FROM capability_revisions WHERE plan_key=plans.key);
CREATE INDEX admin_bands_plan ON workspaces(plan);
CREATE INDEX admin_recent_band ON sessions(last_ws,last_seen_at);

-- Current rules are shared by the server, local runner and capacity planner.
CREATE VIEW band_features AS SELECT w.id AS workspace_id,
 coalesce(w.cap_overrides->>'parts',p.parts) AS parts,
 coalesce(w.cap_overrides->>'video',p.video) AS video,
 coalesce(w.cap_overrides->>'alignment',p.alignment) AS alignment,
 coalesce(w.cap_overrides->>'live',p.live) AS live
 FROM workspaces w JOIN plans p ON p.key=w.plan;

-- Keep the existing all/takes selection and its per-band overrides. This is
-- only a selector for automatic work. Explicit requests follow the audio.
DROP VIEW part_sources;
CREATE VIEW part_sources AS
SELECT src.*, (mode!='off' AND (requested OR (mode='auto' AND (selected OR policy='all')))) AS eligible FROM (
 SELECT r.id,r.workspace_id,r.audio_rev,r.duration,r.size,r.created_at,r.source_rev,r.kind,
  f.parts AS mode, requested.recording_id IS NOT NULL AS requested,
  coalesce(p.policy,(SELECT policy FROM part_policy_revisions ORDER BY id DESC LIMIT 1)) AS policy,
  (r.source_rev>0 OR r.kind IN ('home','original') OR requested.recording_id IS NOT NULL) AS selected
 FROM recordings r
 JOIN band_features f ON f.workspace_id=r.workspace_id
 LEFT JOIN part_policies p ON p.workspace_id=r.workspace_id
 LEFT JOIN part_requests requested ON requested.recording_id=r.id AND requested.audio_rev=r.audio_rev
 WHERE r.state!='uploading' AND r.parent_id IS NULL AND (r.source_rev=0 OR r.state='published')
) src;

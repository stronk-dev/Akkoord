-- A single revision fences changes to either the server default or a band
-- override. Snapshot overrides for history, but resolve the live ones by FK
-- so a deleted band's ID can never inherit a previous band's choices.
CREATE TABLE part_policy_revisions (
 id INTEGER PRIMARY KEY,
 base INTEGER REFERENCES part_policy_revisions(id),
 policy TEXT NOT NULL CHECK(policy IN ('all','takes')),
 overrides TEXT NOT NULL DEFAULT '{}',
 created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
INSERT INTO part_policy_revisions(policy) VALUES('all');
CREATE TABLE part_policies (
 workspace_id INTEGER PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
 policy TEXT NOT NULL CHECK(policy IN ('all','takes'))
);

-- A request follows one audio revision across model changes, not a new
-- recording published in its place.
CREATE TABLE part_requests (
 recording_id INTEGER PRIMARY KEY REFERENCES recordings(id) ON DELETE CASCADE,
 audio_rev INTEGER NOT NULL
);
CREATE TRIGGER replace_part_request AFTER UPDATE OF audio_rev ON recordings
 WHEN NEW.audio_rev!=OLD.audio_rev
BEGIN
 DELETE FROM part_requests WHERE recording_id=OLD.id;
END;

-- The server, atomic worker claim and standalone capacity planner share this
-- selection. A published take is its own source even with kind='session'.
CREATE VIEW part_sources AS
SELECT src.*, (selected OR policy='all') AS eligible FROM (
 SELECT r.id,r.workspace_id,r.audio_rev,r.duration,r.size,r.created_at,r.source_rev,r.kind,
  coalesce(p.policy,(SELECT policy FROM part_policy_revisions ORDER BY id DESC LIMIT 1)) AS policy,
  (r.source_rev>0 OR r.kind IN ('home','original') OR requested.recording_id IS NOT NULL) AS selected
 FROM recordings r
 LEFT JOIN part_policies p ON p.workspace_id=r.workspace_id
 LEFT JOIN part_requests requested ON requested.recording_id=r.id AND requested.audio_rev=r.audio_rev
 WHERE r.state!='uploading' AND r.parent_id IS NULL AND (r.source_rev=0 OR r.state='published')
) src;

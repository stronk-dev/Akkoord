-- Preserve the existing default, overrides, and recording inheritance.
DROP TRIGGER video_policy_cleanup;
DROP TRIGGER video_follow_recordings;
ALTER TABLE video_policies RENAME TO video_policies_old;
CREATE TABLE video_policies (
 workspace_id INTEGER PRIMARY KEY,
 policy TEXT NOT NULL CHECK(policy IN ('follow','local','worker','worker+local','s3','s3+local','frameworks','frameworks+local')),
 small INTEGER NOT NULL CHECK(small IN (0,1)),
 temporary INTEGER NOT NULL CHECK(temporary IN (0,1)),
 delivery INTEGER NOT NULL DEFAULT 0 CHECK(delivery IN (0,1))
);
INSERT INTO video_policies(workspace_id,policy,small,temporary) SELECT * FROM video_policies_old;
DROP TABLE video_policies_old;
CREATE TRIGGER video_policy_cleanup AFTER DELETE ON workspaces BEGIN
 DELETE FROM video_policies WHERE workspace_id=old.id;
END;
CREATE TRIGGER video_follow_recordings AFTER UPDATE OF mode ON placement
 WHEN new.subject='class:recordings' AND (SELECT policy FROM video_policies WHERE workspace_id=0)='follow'
 BEGIN
 UPDATE placement SET mode=new.mode, rev=rev+1 WHERE subject='class:video';
END;

ALTER TABLE fw_objects ADD COLUMN video_role TEXT NOT NULL DEFAULT '' CHECK(video_role IN ('','original','delivery'));
ALTER TABLE fw_objects ADD COLUMN video_digest TEXT NOT NULL DEFAULT '';
ALTER TABLE fw_objects ADD COLUMN video_size INTEGER NOT NULL DEFAULT 0;
ALTER TABLE fw_objects ADD COLUMN expires_at INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX fw_video_active ON fw_objects(media_id) WHERE video_role!='' AND state IN ('ready','pending');
CREATE INDEX fw_video_name ON fw_objects(remote_name);
-- The durable outbox, not the recording backend, cleans up VOD objects.
CREATE TRIGGER fw_video_deleted BEFORE DELETE ON media BEGIN
 DELETE FROM media_copies WHERE media_id=old.id AND target='frameworks';
END;
CREATE TRIGGER fw_video_owner AFTER UPDATE OF workspace_id,owner_account ON media BEGIN
 UPDATE fw_objects SET workspace_id=new.workspace_id,
 owner_account=CASE WHEN new.workspace_id IS NULL THEN new.owner_account END
 WHERE media_id=new.id AND video_role!='' AND state NOT IN ('deleting','gone');
END;

-- No owner names, titles or provider credentials. Only the sole storage
-- target may take a private tray original. Never deliver private material.
CREATE VIEW fw_video_wanted AS
WITH scope AS (
 SELECT m.id, m.workspace_id, CASE WHEN m.workspace_id IS NULL THEN m.owner_account END account,
 m.ext, m.stream, CASE WHEN m.workspace_id IS NULL AND NOT m.card_video THEN 'local'
 ELSE coalesce(v.policy,d.policy) END policy,coalesce(v.delivery,d.delivery) delivery,
 CASE WHEN m.workspace_id IS NOT NULL THEN coalesce(m.shared_at,0)>0 ELSE m.card_video AND
 EXISTS(SELECT 1 FROM card_recordings r JOIN musician_cards mc ON mc.id=r.shown_on
 WHERE r.media_id=m.id AND r.account_id=m.owner_account AND mc.account_id=r.account_id AND mc.shown) END shared
 FROM media m JOIN video_policies d ON d.workspace_id=0 LEFT JOIN video_policies v ON v.workspace_id=m.workspace_id
 WHERE m.state='ready' AND m.warn='' AND m.kind='video' AND (m.workspace_id IS NOT NULL OR m.card_video OR
 EXISTS(SELECT 1 FROM fw_objects f WHERE f.media_id=m.id AND f.video_role!='' AND f.state IN ('ready','pending')))
)
SELECT *,CASE WHEN policy='frameworks' OR (shared AND policy='frameworks+local') THEN 'original'
 WHEN delivery AND shared THEN 'delivery' ELSE '' END role FROM scope;


ALTER TABLE media ADD COLUMN fw_retry INTEGER NOT NULL DEFAULT 0;

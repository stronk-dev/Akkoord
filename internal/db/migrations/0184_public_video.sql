-- These random keys locate an explicitly published item. They never grant
-- access to a player by themselves. A new publication gets a fresh key.
ALTER TABLE live_streams ADD COLUMN public_key TEXT;
CREATE UNIQUE INDEX live_public_key ON live_streams(public_key) WHERE public_key IS NOT NULL;
CREATE TRIGGER public_broadcast AFTER INSERT ON live_streams
 WHEN new.audience='public' AND new.rights AND NOT new.trial BEGIN
 UPDATE live_streams SET public_key=lower(hex(randomblob(16))) WHERE id=new.id;
END;
UPDATE live_streams SET public_key=lower(hex(randomblob(16))) WHERE audience='public' AND rights AND NOT trial;

ALTER TABLE media ADD COLUMN public_key TEXT;
ALTER TABLE media ADD COLUMN public_rev INTEGER NOT NULL DEFAULT 0;
ALTER TABLE media ADD COLUMN public_by INTEGER REFERENCES members(id) ON DELETE SET NULL;
ALTER TABLE media ADD COLUMN public_at INTEGER;
CREATE UNIQUE INDEX media_public_key ON media(public_key) WHERE public_key IS NOT NULL;
-- Changing the JWT audience must not change the durable storage receipt.
ALTER TABLE fw_objects ADD COLUMN aud_gen INTEGER NOT NULL DEFAULT 0;
ALTER TABLE fw_objects ADD COLUMN aud_due INTEGER;
CREATE INDEX fw_revoke ON fw_objects(aud_due) WHERE aud_due IS NOT NULL;
CREATE TRIGGER public_video_revoke AFTER UPDATE OF public_key ON media
 WHEN old.public_key IS NOT NULL AND old.public_key IS NOT new.public_key BEGIN
 UPDATE fw_objects SET aud_gen=aud_gen+1,aud_due=0 WHERE media_id=old.id AND state='ready' AND kind='vod';
END;
CREATE TRIGGER public_video_remove BEFORE DELETE ON media WHEN old.public_key IS NOT NULL BEGIN
 UPDATE fw_objects SET aud_gen=aud_gen+1,aud_due=0 WHERE media_id=old.id AND state<>'gone' AND kind='vod';
END;
CREATE TRIGGER public_video_private AFTER UPDATE OF workspace_id,shared_at,state,warn,source_stream,public_by ON media
 WHEN new.public_key IS NOT NULL AND (new.workspace_id IS NOT old.workspace_id OR coalesce(new.shared_at,0)=0
 OR new.state!='ready' OR new.warn!='' OR new.source_stream IS NULL OR new.public_by IS NULL) BEGIN
 UPDATE media SET public_key=NULL,public_by=NULL,public_at=NULL,public_rev=public_rev+1 WHERE id=new.id;
END;
CREATE TRIGGER public_video_page_off AFTER UPDATE OF public_on ON band_pages WHEN NOT new.public_on BEGIN
 UPDATE media SET public_key=NULL,public_by=NULL,public_at=NULL,public_rev=public_rev+1
 WHERE workspace_id=new.workspace_id AND public_key IS NOT NULL;
END;
CREATE TRIGGER public_video_page_deleted BEFORE DELETE ON band_pages BEGIN
 UPDATE media SET public_key=NULL,public_by=NULL,public_at=NULL,public_rev=public_rev+1
 WHERE workspace_id=old.workspace_id AND public_key IS NOT NULL;
END;
-- A replay grant and an independent publication of the resulting video
-- have separate lifetimes. Keep private DVR inputs through archive placement.
CREATE TRIGGER public_replay_off AFTER UPDATE OF replay ON live_streams
 WHEN old.replay<>'none' AND new.replay='none' BEGIN
 UPDATE fw_objects SET aud_gen=aud_gen+1,aud_due=0,
  state=CASE WHEN new.archive_state='done' THEN 'deleting' ELSE state END,due=0
 WHERE id IN (SELECT object_id FROM live_recordings WHERE stream_id=new.id) AND state='ready';
 UPDATE fw_objects SET state='deleting',due=0 WHERE id=new.object_id AND state='ready'
 AND new.archive_state='done' AND NOT (new.encoder AND new.event_id IS NULL);
END;
-- A published shared video needs a delivery copy even if band members
-- normally use local playback. The operator's delivery switch is unchanged.
DROP VIEW fw_video_wanted;
CREATE VIEW fw_video_wanted AS
WITH scope AS (
 SELECT m.id, m.workspace_id, CASE WHEN m.workspace_id IS NULL THEN m.owner_account END account,
 m.ext, m.stream, m.public_key IS NOT NULL AS published, CASE WHEN m.workspace_id IS NULL AND NOT m.card_video THEN 'local'
 ELSE coalesce(v.policy,d.policy) END policy,coalesce(v.delivery,d.delivery) delivery,
 CASE WHEN m.workspace_id IS NOT NULL THEN coalesce(m.shared_at,0)>0 ELSE m.card_video AND
 EXISTS(SELECT 1 FROM card_recordings r JOIN musician_cards mc ON mc.id=r.shown_on
 WHERE r.media_id=m.id AND r.account_id=m.owner_account AND mc.account_id=r.account_id AND mc.shown) END shared
 FROM media m JOIN video_policies d ON d.workspace_id=0 LEFT JOIN video_policies v ON v.workspace_id=m.workspace_id
 WHERE m.state='ready' AND m.warn='' AND m.kind='video' AND (m.workspace_id IS NOT NULL OR m.card_video OR
 EXISTS(SELECT 1 FROM fw_objects f WHERE f.media_id=m.id AND f.video_role!='' AND f.state IN ('ready','pending')))
)
SELECT *,CASE WHEN policy='frameworks' OR (shared AND policy='frameworks+local') THEN 'original'
 WHEN (delivery OR published) AND shared THEN 'delivery' ELSE '' END role FROM scope;

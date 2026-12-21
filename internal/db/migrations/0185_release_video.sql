-- A withdrawn source may already have been deleted. Live releases always
-- point to exactly one take, personal recording or video.
UPDATE releases SET state='withdrawn',withdrawn_at=unixepoch()*1000
 WHERE state='live' AND recording_id IS NULL AND card_recording_id IS NULL;
ALTER TABLE releases ADD COLUMN media_id INTEGER REFERENCES media(id) ON DELETE SET NULL
 CHECK (((recording_id IS NOT NULL)+(card_recording_id IS NOT NULL)+(media_id IS NOT NULL))=1
 OR (state='withdrawn' AND recording_id IS NULL AND card_recording_id IS NULL AND media_id IS NULL));
CREATE UNIQUE INDEX releases_live_video ON releases(media_id) WHERE state='live' AND media_id IS NOT NULL;
CREATE INDEX release_video ON releases(media_id) WHERE media_id IS NOT NULL;
CREATE TRIGGER release_video_deleted BEFORE DELETE ON media BEGIN
 UPDATE releases SET state='withdrawn',download=0,release_at=NULL,withdrawn_at=unixepoch()*1000,updated_at=unixepoch()*1000
 WHERE media_id=old.id AND state='live';
END;
CREATE TRIGGER release_video_moved AFTER UPDATE OF workspace_id,owner_account,card_video,shared_at,uploader_id ON media
 WHEN new.workspace_id IS NOT old.workspace_id OR new.owner_account IS NOT old.owner_account
 OR new.card_video<>old.card_video OR new.uploader_id IS NOT old.uploader_id OR (new.shared_at IS NULL AND old.shared_at IS NOT NULL)
 BEGIN
 UPDATE releases SET state='withdrawn',download=0,release_at=NULL,withdrawn_at=unixepoch()*1000,updated_at=unixepoch()*1000
 WHERE media_id=old.id AND state='live';
END;

-- A separate viewing key. A replay, a standalone publication and an
-- explicitly released video may have three different audiences.
ALTER TABLE releases ADD COLUMN video_key TEXT;
CREATE UNIQUE INDEX release_video_key ON releases(video_key) WHERE video_key IS NOT NULL;
CREATE TRIGGER release_video_start AFTER INSERT ON releases WHEN new.media_id IS NOT NULL AND new.audience='public' AND new.own_work AND new.state='live' AND NOT new.mod_hidden BEGIN
 UPDATE releases SET video_key=lower(hex(randomblob(16))) WHERE id=new.id;
END;
CREATE TRIGGER release_video_change AFTER UPDATE OF state,audience,mod_hidden,own_work ON releases WHEN old.media_id IS NOT NULL BEGIN
 UPDATE releases SET video_key=CASE WHEN new.audience='public' AND new.own_work AND new.state='live' AND NOT new.mod_hidden THEN coalesce(old.video_key,lower(hex(randomblob(16)))) END WHERE id=new.id;
END;
CREATE TRIGGER release_video_revoke AFTER UPDATE OF video_key ON releases WHEN old.video_key IS NOT NULL AND new.video_key IS NULL BEGIN
 UPDATE fw_objects SET aud_gen=aud_gen+1,aud_due=0 WHERE media_id=old.media_id AND kind='vod' AND state='ready';
END;
CREATE TRIGGER release_video_remove BEFORE DELETE ON releases WHEN old.video_key IS NOT NULL BEGIN
 UPDATE fw_objects SET aud_gen=aud_gen+1,aud_due=0 WHERE media_id=old.media_id AND kind='vod' AND state='ready';
END;

-- The release itself authorizes delivery, without adding the video to a
-- card, the agenda, or the shared tray. Member delivery remains separately
-- controlled by the operator. Public playback always uses Frameworks.
CREATE VIEW released_videos AS
 SELECT x.media_id,x.id,x.video_key,
 CASE WHEN x.workspace_id IS NOT NULL THEN b.public_on ELSE mc.public_on END AND x.video_key IS NOT NULL AS published
 FROM releases x JOIN media m ON m.id=x.media_id
 LEFT JOIN band_pages b ON b.workspace_id=x.workspace_id
 LEFT JOIN musician_cards mc ON mc.account_id=x.account_id
 WHERE x.state='live' AND x.release_at IS NULL AND NOT x.mod_hidden
 AND NOT EXISTS(SELECT 1 FROM mod_hidden h WHERE h.kind='release' AND h.target_id=x.id)
 AND ((x.workspace_id=m.workspace_id AND x.created_by=m.uploader_id)
 OR (x.account_id=m.owner_account AND m.card_video AND mc.shown
 AND NOT EXISTS(SELECT 1 FROM mod_hidden h WHERE h.kind='card' AND h.target_id=mc.id)));
DROP VIEW fw_video_wanted;
CREATE VIEW fw_video_wanted AS
WITH scope AS (
 SELECT m.id, m.workspace_id, CASE WHEN m.workspace_id IS NULL THEN m.owner_account END account,
 m.ext, m.stream, m.public_key IS NOT NULL OR coalesce(rv.published,0) AS published, CASE WHEN m.workspace_id IS NULL AND NOT m.card_video THEN 'local'
 ELSE coalesce(v.policy,d.policy) END policy,coalesce(v.delivery,d.delivery) delivery,
 CASE WHEN m.workspace_id IS NOT NULL THEN coalesce(m.shared_at,0)>0 ELSE m.card_video AND
 EXISTS(SELECT 1 FROM card_recordings r JOIN musician_cards mc ON mc.id=r.shown_on
 WHERE r.media_id=m.id AND r.account_id=m.owner_account AND mc.account_id=r.account_id AND mc.shown) END OR rv.id IS NOT NULL shared
 FROM media m LEFT JOIN released_videos rv ON rv.media_id=m.id JOIN video_policies d ON d.workspace_id=0 LEFT JOIN video_policies v ON v.workspace_id=m.workspace_id
 WHERE m.state='ready' AND m.warn='' AND m.kind='video' AND (m.workspace_id IS NOT NULL OR m.card_video OR
 EXISTS(SELECT 1 FROM fw_objects f WHERE f.media_id=m.id AND f.video_role!='' AND f.state IN ('ready','pending')))
)
SELECT *,CASE WHEN policy='frameworks' OR (shared AND policy='frameworks+local') THEN 'original'
 WHEN (delivery OR published) AND shared THEN 'delivery' ELSE '' END role FROM scope;

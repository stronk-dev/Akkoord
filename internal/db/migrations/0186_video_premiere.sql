-- Prepare the same VOD files before a scheduled premiere, so the first
-- viewer need not wait for an upload. Delivery policy, grants and actual
-- publication are separate: only the release sweep opens the audience.
DROP VIEW released_videos;
CREATE VIEW released_videos AS
 SELECT x.media_id,x.id,x.video_key,
 CASE WHEN x.workspace_id IS NOT NULL THEN b.public_on ELSE mc.public_on END AND x.video_key IS NOT NULL AS published
 FROM releases x JOIN media m ON m.id=x.media_id
 LEFT JOIN band_pages b ON b.workspace_id=x.workspace_id
 LEFT JOIN musician_cards mc ON mc.account_id=x.account_id
 WHERE x.state='live' AND (x.release_at IS NULL OR x.premiere) AND NOT x.mod_hidden
 AND NOT EXISTS(SELECT 1 FROM mod_hidden h WHERE h.kind='release' AND h.target_id=x.id)
 AND ((x.workspace_id=m.workspace_id AND x.created_by=m.uploader_id)
 OR (x.account_id=m.owner_account AND m.card_video AND mc.shown
 AND NOT EXISTS(SELECT 1 FROM mod_hidden h WHERE h.kind='card' AND h.target_id=mc.id)));

-- A broadcast and an audio première have independent identities, including
-- when they happen to have the same numeric ID.
ALTER TABLE scene_notices ADD COLUMN stream_id INTEGER REFERENCES live_streams(id) ON DELETE CASCADE;
CREATE UNIQUE INDEX live_follow_bell ON scene_notices(stream_id,account_id) WHERE stream_id IS NOT NULL;

-- This relational gate applies both at first signal and when counting or
-- displaying the bell. Delivery additionally checks the full player gate.
CREATE VIEW live_followers AS
 SELECT l.id AS stream_id, l.streamer, f.account_id, c.name
 FROM live_streams l JOIN card_follows f ON f.card_account_id=l.streamer
 JOIN musician_cards c ON c.account_id=l.streamer AND c.shown
 JOIN fw_objects o ON o.id=l.object_id AND o.state='ready'
 JOIN fw_connector k ON k.id=1 AND k.enabled AND NOT k.disconnecting
 JOIN accounts a ON a.id=l.streamer AND coalesce(a.frozen_until,0)<=unixepoch()
 JOIN plans p ON p.key='basis' AND p.live AND (NOT l.record OR p.video)
 WHERE l.event_id IS NULL AND l.workspace_id IS NULL AND NOT l.trial AND l.started_at>0 AND l.seen_at>0
 AND l.state IN ('live','interrupted') AND f.account_id<>l.streamer
 AND NOT EXISTS (SELECT 1 FROM person_blocks b WHERE
  (b.account_id=l.streamer AND b.blocked_account=f.account_id)
  OR (b.account_id=f.account_id AND b.blocked_account=l.streamer))
 AND (l.audience IN ('hub','followers') OR (l.audience='public' AND l.rights AND p.may_public)
 OR (l.audience='band' AND EXISTS (
  SELECT 1 FROM members v JOIN members h ON h.workspace_id=v.workspace_id
  WHERE v.workspace_id=l.audience_band AND v.account_id=f.account_id AND h.account_id=l.streamer
  AND v.removed_at IS NULL AND h.removed_at IS NULL AND v.tier IN ('lid','invaller') AND h.tier IN ('lid','invaller'))));

-- Re-following is not an invitation to replay an old notification. Retain
-- the consumed bell ID for the per-device push and email high-water marks.
CREATE TRIGGER live_follow_stop AFTER DELETE ON card_follows BEGIN
 UPDATE scene_notices SET what='revoked',band_name='' WHERE stream_id IS NOT NULL
 AND account_id=old.account_id AND owner_account=old.card_account_id;
END;
CREATE TRIGGER live_follow_block AFTER INSERT ON person_blocks BEGIN
 UPDATE scene_notices SET what='revoked',band_name='' WHERE stream_id IS NOT NULL AND (
  (account_id=new.account_id AND owner_account=new.blocked_account)
  OR (account_id=new.blocked_account AND owner_account=new.account_id));
END;

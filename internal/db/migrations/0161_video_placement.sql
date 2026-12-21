-- Video is a placement policy, not a second store or machine duty.
INSERT INTO placement(subject,mode,fallback_s,rev)
 SELECT 'class:video',mode,fallback_s,1 FROM placement WHERE subject='class:recordings';

-- The server rule has workspace_id=0. No row for a band means inheritance.
CREATE TABLE video_policies (
 workspace_id INTEGER PRIMARY KEY,
 policy TEXT NOT NULL CHECK(policy IN ('follow','local','worker','worker+local','s3','s3+local')),
 small INTEGER NOT NULL CHECK(small IN (0,1)),
 temporary INTEGER NOT NULL CHECK(temporary IN (0,1))
);
INSERT INTO video_policies VALUES(0,'follow',1,0);
CREATE TRIGGER video_policy_cleanup AFTER DELETE ON workspaces BEGIN
 DELETE FROM video_policies WHERE workspace_id=old.id;
END;
CREATE TRIGGER video_follow_recordings AFTER UPDATE OF mode ON placement
 WHEN new.subject='class:recordings' AND (SELECT policy FROM video_policies WHERE workspace_id=0)='follow'
 BEGIN
 UPDATE placement SET mode=new.mode, rev=rev+1 WHERE subject='class:video';
END;

-- Playback timestamps only, never a viewer id. Existing files start with
-- a full grace period. New on-demand uploads start without a playback copy.
ALTER TABLE media ADD COLUMN video_used_at INTEGER NOT NULL DEFAULT 0;
UPDATE media SET video_used_at=unixepoch() WHERE kind='video';

-- Preserve the ordinary private tray and placement lifecycle. A stream is
-- provenance, not permission to read the video or its private audio.
ALTER TABLE media ADD COLUMN source_stream INTEGER REFERENCES live_streams(id) ON DELETE SET NULL;
ALTER TABLE media ADD COLUMN source_moment INTEGER REFERENCES live_moments(id) ON DELETE SET NULL;
ALTER TABLE media ADD COLUMN source_part INTEGER NOT NULL DEFAULT 0;
ALTER TABLE media ADD COLUMN session_recording INTEGER REFERENCES recordings(id) ON DELETE SET NULL;
CREATE INDEX media_stream ON media(source_stream) WHERE source_stream IS NOT NULL;
CREATE UNIQUE INDEX media_clip_once ON media(source_moment) WHERE source_moment IS NOT NULL;
CREATE INDEX media_session_recording ON media(session_recording) WHERE session_recording IS NOT NULL;

ALTER TABLE live_streams ADD COLUMN device_recording INTEGER REFERENCES recordings(id) ON DELETE SET NULL;
ALTER TABLE live_streams ADD COLUMN archive_state TEXT NOT NULL DEFAULT '' CHECK(archive_state IN ('','fetch','placing','done'));
ALTER TABLE live_streams ADD COLUMN archive_due INTEGER NOT NULL DEFAULT 0;
ALTER TABLE live_streams ADD COLUMN archive_error TEXT NOT NULL DEFAULT '';
CREATE INDEX archive_due ON live_streams(archive_due) WHERE archive_state IN ('fetch','placing');

-- A zero-width moment remains a private mark. An explicit selection creates
-- at most one clip. Deleting a delivered clip never schedules it again.
ALTER TABLE live_moments ADD COLUMN source_media INTEGER REFERENCES media(id) ON DELETE SET NULL;
ALTER TABLE live_moments ADD COLUMN rendered_at INTEGER;
ALTER TABLE live_moments ADD COLUMN render_due INTEGER NOT NULL DEFAULT 0;
CREATE INDEX clip_due ON live_moments(render_due) WHERE to_ms>from_ms AND rendered_at IS NULL;

CREATE TRIGGER archive_on_stop AFTER UPDATE OF state ON live_streams
WHEN new.state='ended' AND old.state!='ended' AND new.record AND NOT new.trial AND new.seen_at>0 BEGIN
 UPDATE live_streams SET archive_state='fetch' WHERE id=new.id;
END;
UPDATE live_streams SET archive_state='fetch' WHERE state='ended' AND record AND NOT trial AND seen_at>0;

-- Previously delivered clips survive removal of their source. Stop pending
-- cuts from falling back to another copy after their source is gone.
CREATE TRIGGER archive_remove_source BEFORE DELETE ON media WHEN old.source_stream IS NOT NULL BEGIN
 UPDATE live_moments SET rendered_at=unixepoch() WHERE source_media=old.id AND rendered_at IS NULL;
END;
-- A deliberate removal is final, even if the connector is retrying.
CREATE TRIGGER archive_remove_clip BEFORE DELETE ON media WHEN old.source_moment IS NOT NULL AND old.state!='uploading' BEGIN
 UPDATE live_moments SET rendered_at=unixepoch() WHERE id=old.source_moment;
END;

-- The local recorder may still be offline when the archive arrives. Its
-- upload must win over demuxing the same sound from the network copy.
ALTER TABLE live_streams ADD COLUMN expect_device INTEGER NOT NULL DEFAULT 0;
ALTER TABLE media ADD COLUMN session_audio TEXT NOT NULL DEFAULT '' CHECK(session_audio IN ('','pending','failed','done'));
ALTER TABLE media ADD COLUMN session_due INTEGER NOT NULL DEFAULT 0;
CREATE INDEX session_pending ON media(session_due,id) WHERE session_audio='pending';
CREATE TRIGGER archive_session_start AFTER INSERT ON media
WHEN new.source_stream IS NOT NULL AND new.source_moment IS NULL AND new.workspace_id IS NOT NULL
 AND EXISTS(SELECT 1 FROM live_streams l WHERE l.id=new.source_stream AND l.session AND l.streamer=new.owner_account
 AND l.workspace_id=new.workspace_id AND l.event_id=new.event_id) BEGIN
 UPDATE media SET session_audio='pending' WHERE id=new.id;
END;

-- Moving a video never transfers the private recording, or the permission
-- to extract it. A new explicit assignment can queue it at the destination.
CREATE TRIGGER archive_session_move AFTER UPDATE OF workspace_id,uploader_id,day,part,event_id ON media
WHEN old.source_stream IS NOT NULL AND (new.workspace_id IS NOT old.workspace_id OR new.uploader_id IS NOT old.uploader_id
 OR new.day<>old.day OR new.part<>old.part OR new.event_id<>old.event_id) BEGIN
 UPDATE media SET session_recording=NULL,session_audio='',session_due=0 WHERE id=new.id;
END;

-- Removing an unfinished capture must not produce an automatic replacement
-- from the video. Only a new explicit request can extract it afterwards.
CREATE TRIGGER archive_device_removed BEFORE DELETE ON recordings
WHEN EXISTS(SELECT 1 FROM live_streams WHERE device_recording=old.id) BEGIN
 UPDATE media SET session_audio='failed' WHERE source_moment IS NULL AND session_audio='pending'
   AND source_stream IN (SELECT id FROM live_streams WHERE device_recording=old.id);
 UPDATE live_streams SET expect_device=0,session=0 WHERE device_recording=old.id;
END;
CREATE INDEX archive_device_capture ON live_streams(device_recording) WHERE device_recording IS NOT NULL;

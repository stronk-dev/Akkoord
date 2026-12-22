-- Attachments in a conversation (DESIGN §10, "Attachments"; provisional
-- number, renumbered at integration). A photo, video, voice message or file
-- sent with a message is a media row of the band, so it uses the media
-- storage, the location removal and the placement of §9b. It belongs to no
-- night (day '') and never shows in an album, the loose videos or a share.
--   conversation_id  the conversation it was uploaded for (a plain integer:
--                    a sweep removes rows whose conversation is gone)
--   message_id       the message that carries it; NULL until it is sent
--                    (then only the uploader sees it; unsent rows go after
--                    a week). Its readers are the conversation's readers.
--   kind             'voice' and 'file' are new kinds, for attachments only
--                    (the CHECK is widened in internal/db before this runs).
ALTER TABLE media ADD COLUMN conversation_id INTEGER;
ALTER TABLE media ADD COLUMN message_id INTEGER;
CREATE INDEX media_conv ON media(conversation_id) WHERE conversation_id IS NOT NULL;
CREATE INDEX media_message ON media(message_id) WHERE message_id IS NOT NULL;

DROP TRIGGER media_bandless_new;
DROP TRIGGER media_bandless_upd;

CREATE TRIGGER media_bandless_new BEFORE INSERT ON media
WHEN (NEW.workspace_id IS NULL AND (NEW.shared_at IS NOT NULL OR NEW.event_id!=0 OR NEW.song_id IS NOT NULL OR
 NEW.owner_account IS NULL OR (NOT NEW.card_video AND NEW.state!='ready')))
 OR (NEW.card_video AND (NEW.workspace_id IS NOT NULL OR NEW.owner_account IS NULL OR NEW.day!='' OR NEW.uploader_id IS NOT NULL))
 OR (NEW.day='' AND NEW.conversation_id IS NULL AND (NEW.kind!='video' OR NEW.part!='' OR NEW.event_id!=0))
 OR (NEW.song_id IS NOT NULL AND (NEW.kind!='video' OR
     NOT EXISTS(SELECT 1 FROM songs WHERE id=NEW.song_id AND workspace_id=NEW.workspace_id)))
 OR (NEW.conversation_id IS NOT NULL AND (NEW.workspace_id IS NULL OR NEW.card_video OR NEW.day!='' OR NEW.part!=''
     OR NEW.event_id!=0 OR NEW.song_id IS NOT NULL))
 OR (NEW.conversation_id IS NULL AND NEW.kind IN ('voice','file'))
BEGIN SELECT RAISE(ABORT,'invalid media owner or destination'); END;

CREATE TRIGGER media_bandless_upd BEFORE UPDATE OF workspace_id,uploader_id,card_video,kind,day,part,event_id,song_id,shared_at,state,conversation_id ON media
WHEN (NEW.workspace_id IS NULL AND (NEW.shared_at IS NOT NULL OR NEW.event_id!=0 OR NEW.song_id IS NOT NULL OR
 (OLD.workspace_id IS NOT NULL AND NEW.owner_account IS NULL) OR (NOT NEW.card_video AND NEW.state!='ready')))
 OR (NEW.card_video AND (NEW.workspace_id IS NOT NULL OR NEW.owner_account IS NULL OR NEW.day!='' OR NEW.uploader_id IS NOT NULL))
 OR (NEW.day='' AND NEW.conversation_id IS NULL AND (NEW.kind!='video' OR NEW.part!='' OR NEW.event_id!=0))
 OR (NEW.song_id IS NOT NULL AND (NEW.kind!='video' OR
     NOT EXISTS(SELECT 1 FROM songs WHERE id=NEW.song_id AND workspace_id=NEW.workspace_id)))
 OR (NEW.conversation_id IS NOT NULL AND (NEW.workspace_id IS NULL OR NEW.card_video OR NEW.day!='' OR NEW.part!=''
     OR NEW.event_id!=0 OR NEW.song_id IS NOT NULL))
 OR (NEW.conversation_id IS NULL AND NEW.kind IN ('voice','file'))
BEGIN SELECT RAISE(ABORT,'invalid media owner or destination'); END;

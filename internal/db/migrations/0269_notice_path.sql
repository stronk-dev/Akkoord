-- One notice path table (A1 2C): each notice keeps where it lands, worked
-- out once by store/noticepath.go and read by the bell, push and mail. Empty
-- until the notice is first listed (older notices get theirs then). A
-- notice refreshed in place (a burst of messages, a renamed night, a
-- release added to a follow notice, an operator queue's count) forgets its
-- path, so the next read works it out again.
ALTER TABLE notices ADD COLUMN path TEXT;
ALTER TABLE scene_notices ADD COLUMN path TEXT;

CREATE TRIGGER notices_path_reset AFTER UPDATE OF what, event_id, day, message_id, conversation_id, recording_id, tier_request_id, space_id ON notices
WHEN NEW.path IS NOT NULL
BEGIN
	UPDATE notices SET path = NULL WHERE id = NEW.id;
END;

CREATE TRIGGER scene_notices_path_reset AFTER UPDATE OF what, event_id, day, message_id, conversation_id, count, band_name, post_id, request_id, release_id, detail, stream_id ON scene_notices
WHEN NEW.path IS NOT NULL
BEGIN
	UPDATE scene_notices SET path = NULL WHERE id = NEW.id;
END;

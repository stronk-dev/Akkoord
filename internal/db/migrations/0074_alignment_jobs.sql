-- Small transactional outbox: at most one pending refresh per recording.
-- The local encoder expands it outside requests. Jobs themselves stay in
-- jobs, with one lease per recording, chapter and analysis stage.
CREATE TABLE alignment_pending (
 recording_id INTEGER PRIMARY KEY REFERENCES recordings(id) ON DELETE CASCADE
);
INSERT INTO alignment_pending SELECT id FROM recordings
 WHERE parent_id IS NULL AND state!='uploading' AND (song_id IS NOT NULL OR chapters_json!='[]');

CREATE TRIGGER alignment_after_upload AFTER INSERT ON recordings
WHEN NEW.parent_id IS NULL AND NEW.state!='uploading' BEGIN
 INSERT INTO alignment_pending VALUES(NEW.id) ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER alignment_after_edit AFTER UPDATE OF state,song_id,version_id,kind,duration,chapters_json,skips_json,visibility,audio_rev ON recordings
WHEN NEW.parent_id IS NULL AND NEW.state!='uploading' AND (
 OLD.state<>NEW.state OR OLD.song_id IS NOT NEW.song_id OR OLD.version_id IS NOT NEW.version_id OR
 OLD.kind!=NEW.kind OR OLD.duration!=NEW.duration OR OLD.chapters_json!=NEW.chapters_json OR
 OLD.skips_json!=NEW.skips_json OR OLD.visibility!=NEW.visibility OR OLD.audio_rev!=NEW.audio_rev)
BEGIN
 INSERT INTO alignment_pending VALUES(NEW.id) ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER alignment_vocals AFTER INSERT ON recording_parts BEGIN
 INSERT INTO alignment_pending VALUES(NEW.recording_id) ON CONFLICT DO NOTHING;
END;
-- The existing jobs index identifies recordings already linked to this
-- sheet. No recording JSON scans on a song edit.
CREATE TRIGGER alignment_sheet_edit AFTER UPDATE OF head_revision_id,deleted_at,band_row ON songs
WHEN OLD.head_revision_id IS NOT NEW.head_revision_id OR OLD.deleted_at IS NOT NEW.deleted_at OR OLD.band_row IS NOT NEW.band_row BEGIN
 INSERT INTO alignment_pending SELECT recording_id FROM jobs WHERE workspace_id=NEW.workspace_id
 AND kind='align' AND json_extract(spec_json,'$.song')=coalesce(NEW.version_of,NEW.id) ON CONFLICT DO NOTHING;
END;

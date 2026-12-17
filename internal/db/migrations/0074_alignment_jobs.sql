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
CREATE TRIGGER alignment_after_edit AFTER UPDATE OF state,song_id,version_id,kind,duration,chapters_json,skips_json,visibility,audio_rev,kept,day,part,event_id ON recordings
WHEN NEW.parent_id IS NULL AND NEW.state!='uploading' AND (
 OLD.state<>NEW.state OR OLD.song_id IS NOT NEW.song_id OR OLD.version_id IS NOT NEW.version_id OR
 OLD.kept!=NEW.kept OR OLD.day!=NEW.day OR OLD.part IS NOT NEW.part OR OLD.event_id IS NOT NEW.event_id OR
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

-- A restoration may have no corresponding job left to find. Only scan
-- chapters on this transition, not on normal text edits.
CREATE TRIGGER alignment_restore_song AFTER UPDATE OF deleted_at ON songs
WHEN OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL BEGIN
 INSERT INTO alignment_pending SELECT id FROM recordings r
 WHERE r.workspace_id=NEW.workspace_id AND r.parent_id IS NULL AND r.state!='uploading'
 AND (r.song_id=coalesce(NEW.version_of,NEW.id) OR EXISTS(
  SELECT 1 FROM json_each(r.chapters_json) j WHERE j.value->>'song'=coalesce(NEW.version_of,NEW.id)
 )) ON CONFLICT DO NOTHING;
END;

-- Night key mirrors store.NightSQL. Reconcile both ways so a recording
-- archived between a claim and its completion gets another chance on return.
CREATE TRIGGER alignment_shelve AFTER INSERT ON archived_nights BEGIN
 INSERT INTO alignment_pending SELECT id FROM recordings r WHERE r.workspace_id=NEW.workspace_id
 AND r.kind='session' AND r.parent_id IS NULL
 AND ('n'||r.day||'_'||coalesce(r.part,'')||'_'||coalesce(r.event_id,0))=NEW.night ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER alignment_restore_night AFTER DELETE ON archived_nights BEGIN
 INSERT INTO alignment_pending SELECT id FROM recordings r WHERE r.workspace_id=OLD.workspace_id
 AND r.kind='session' AND r.parent_id IS NULL
 AND ('n'||r.day||'_'||coalesce(r.part,'')||'_'||coalesce(r.event_id,0))=OLD.night ON CONFLICT DO NOTHING;
END;
-- A new favourite or reference can bring a shelved take back to its song.
CREATE TRIGGER alignment_favourite AFTER INSERT ON recording_takes BEGIN
 INSERT INTO alignment_pending VALUES(NEW.recording_id) ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER alignment_favourite_move AFTER UPDATE OF recording_id ON recording_takes
WHEN OLD.recording_id!=NEW.recording_id BEGIN
 INSERT INTO alignment_pending VALUES(NEW.recording_id),(OLD.recording_id) ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER alignment_favourite_clear AFTER DELETE ON recording_takes BEGIN
 INSERT INTO alignment_pending SELECT id FROM recordings WHERE id=OLD.recording_id ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER alignment_reference AFTER INSERT ON song_refs BEGIN
 INSERT INTO alignment_pending VALUES(NEW.recording_id) ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER alignment_reference_move AFTER UPDATE OF recording_id ON song_refs
WHEN OLD.recording_id!=NEW.recording_id BEGIN
 INSERT INTO alignment_pending VALUES(NEW.recording_id),(OLD.recording_id) ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER alignment_reference_clear AFTER DELETE ON song_refs BEGIN
 INSERT INTO alignment_pending SELECT id FROM recordings WHERE id=OLD.recording_id ON CONFLICT DO NOTHING;
END;

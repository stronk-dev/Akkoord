-- Legacy decisions remain part assignments. A song and a setlist can each
-- have a pending discussion per question, independent of the lineup.
ALTER TABLE conversations ADD COLUMN decision_kind TEXT CHECK (
 decision_kind IS NULL OR (decision_json IS NOT NULL AND decision_kind IN ('key','tempo','ending','reference','setlist','stop'))
);
CREATE UNIQUE INDEX pending_song_question ON conversations(workspace_id,song_id,decision_kind)
 WHERE decision_state='pending' AND decision_kind IS NOT NULL AND song_id IS NOT NULL;
CREATE UNIQUE INDEX pending_set_question ON conversations(workspace_id,setlist_id)
 WHERE decision_state='pending' AND decision_kind='setlist';

-- An intervening status or reference edit matters even when it restores
-- the same value. These operations do not advance the chart revision.
ALTER TABLE songs ADD COLUMN status_epoch INTEGER NOT NULL DEFAULT 0;
ALTER TABLE songs ADD COLUMN ref_epoch INTEGER NOT NULL DEFAULT 0;
CREATE TRIGGER song_status_epoch AFTER UPDATE OF status ON songs WHEN OLD.status IS NOT NEW.status BEGIN
 UPDATE songs SET status_epoch=status_epoch+1 WHERE id=NEW.id;
END;
CREATE TRIGGER song_ref_epoch_new AFTER INSERT ON song_refs BEGIN
 UPDATE songs SET ref_epoch=ref_epoch+1 WHERE id=NEW.song_id;
END;
CREATE TRIGGER song_ref_epoch_move AFTER UPDATE OF recording_id,chapter,version_id ON song_refs BEGIN
 UPDATE songs SET ref_epoch=ref_epoch+1 WHERE id=NEW.song_id;
END;
CREATE TRIGGER song_ref_epoch_clear AFTER DELETE ON song_refs BEGIN
 UPDATE songs SET ref_epoch=ref_epoch+1 WHERE id=OLD.song_id;
END;

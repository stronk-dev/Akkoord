-- A timing is a numeric overlay. A coalesced sheet edit may remove its old
-- revisions row, so song_rev is an observed token, not a cascading FK.
CREATE TABLE song_alignment_revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  song_id INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  version_id INTEGER REFERENCES songs(id) ON DELETE CASCADE,
  recording_id INTEGER REFERENCES recordings(id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  private_member_id INTEGER REFERENCES members(id) ON DELETE CASCADE,
  rev INTEGER NOT NULL CHECK (rev > 0),
  base_id INTEGER REFERENCES song_alignment_revisions(id) ON DELETE SET NULL,
  song_rev INTEGER NOT NULL,
  signature TEXT NOT NULL,
  blocks_json TEXT NOT NULL CHECK(json_valid(blocks_json) AND json_type(blocks_json)='array'),
  author_id INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE UNIQUE INDEX alignment_head ON song_alignment_revisions(
  workspace_id,song_id,coalesce(version_id,0),coalesce(private_member_id,0),source,rev DESC);
CREATE INDEX alignment_recording ON song_alignment_revisions(recording_id);

-- A private draft is never published by making the audio public. Revoking
-- and re-sharing the same recording also invalidates a tab opened before
-- the revocation, even if both changes happened in one second.
ALTER TABLE recordings ADD COLUMN alignment_epoch TEXT NOT NULL DEFAULT '';
CREATE TRIGGER alignment_new_recording AFTER INSERT ON recordings BEGIN
  UPDATE recordings SET alignment_epoch=hex(randomblob(16)) WHERE id=NEW.id;
END;
CREATE TRIGGER alignment_reshare AFTER UPDATE OF visibility ON recordings
WHEN NEW.visibility!=OLD.visibility BEGIN
  UPDATE recordings SET alignment_epoch=hex(randomblob(16)) WHERE id=NEW.id;
END;
CREATE TRIGGER alignment_leave AFTER UPDATE OF removed_at,account_id ON members
WHEN NEW.removed_at IS NOT NULL OR OLD.account_id IS NOT NEW.account_id BEGIN
  DELETE FROM song_alignment_revisions WHERE private_member_id=NEW.id;
END;

-- Follow exactly the rows whose sheets move in ensureVersions, unconvert,
-- merge and undo. Choosing another Bandversie never moves an overlay.
CREATE TRIGGER alignment_version AFTER UPDATE OF band_row ON songs
WHEN NEW.band_row IS NULL OR OLD.band_row IS NULL BEGIN
  UPDATE song_alignment_revisions SET version_id=NEW.band_row
    WHERE song_id=NEW.id AND version_id IS OLD.band_row;
END;
CREATE TRIGGER alignment_merge AFTER UPDATE OF version_of ON songs
WHEN NEW.version_of IS NOT NULL AND OLD.version_of IS NULL BEGIN
  UPDATE song_alignment_revisions SET song_id=NEW.version_of,version_id=NEW.id
    WHERE song_id=NEW.id AND version_id IS NULL;
END;
CREATE TRIGGER alignment_undo AFTER UPDATE OF version_of ON songs
WHEN NEW.version_of IS NULL AND OLD.version_of IS NOT NULL BEGIN
  UPDATE song_alignment_revisions SET song_id=NEW.id,version_id=NULL
    WHERE song_id=OLD.version_of AND version_id=NEW.id;
END;

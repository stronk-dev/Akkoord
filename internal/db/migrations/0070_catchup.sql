-- A band-local logical clock distinguishes two releases in the same second.
-- A marker lives with its source. There is no copy of an agreement, recording,
-- identity or message to purge when the source changes or is deleted.
-- Start at deployment, or joining the band, whichever was later.
ALTER TABLE workspaces ADD COLUMN catchup_seq INTEGER NOT NULL DEFAULT 0;
ALTER TABLE members ADD COLUMN catchup_seen INTEGER NOT NULL DEFAULT 0;
ALTER TABLE members ADD COLUMN catchup_at INTEGER;
CREATE TRIGGER catchup_join AFTER INSERT ON members BEGIN
  UPDATE members SET catchup_seen=(SELECT catchup_seq FROM workspaces WHERE id=NEW.workspace_id) WHERE id=NEW.id;
END;
CREATE TRIGGER catchup_leave AFTER UPDATE OF removed_at ON members WHEN NEW.removed_at IS NOT NULL BEGIN
  UPDATE members SET catchup_seen=0, catchup_at=NULL WHERE id=NEW.id;
END;

-- A reclaimed, restored or newly approved membership starts now. Activity
-- while the user was outside the workspace is not an unread backlog.
CREATE TRIGGER catchup_restore AFTER UPDATE OF tier,removed_at,account_id ON members
WHEN NEW.removed_at IS NULL AND (NEW.account_id IS NOT OLD.account_id OR OLD.removed_at IS NOT NULL
 OR (OLD.tier IN ('wacht','aanhang') AND NEW.tier IN ('lid','invaller'))) BEGIN
  UPDATE members SET catchup_seen=(SELECT catchup_seq FROM workspaces WHERE id=NEW.workspace_id),catchup_at=NULL WHERE id=NEW.id;
END;

ALTER TABLE conversations ADD COLUMN catchup_seq INTEGER NOT NULL DEFAULT 0;
CREATE TRIGGER catchup_decision AFTER UPDATE OF outcome ON conversations
WHEN NEW.outcome='applied' AND OLD.outcome IS NOT 'applied' AND NEW.scope IN ('internal','band') AND NEW.kind IN ('add','drop') BEGIN
  UPDATE workspaces SET catchup_seq=catchup_seq+1 WHERE id=NEW.workspace_id;
  UPDATE conversations SET catchup_seq=(SELECT catchup_seq FROM workspaces WHERE id=NEW.workspace_id) WHERE id=NEW.id;
END;
ALTER TABLE song_role_revisions ADD COLUMN catchup_seq INTEGER NOT NULL DEFAULT 0;
CREATE TRIGGER catchup_role AFTER INSERT ON song_role_revisions BEGIN
  UPDATE workspaces SET catchup_seq=catchup_seq+1 WHERE id=NEW.workspace_id;
  UPDATE song_role_revisions SET catchup_seq=(SELECT catchup_seq FROM workspaces WHERE id=NEW.workspace_id) WHERE id=NEW.id;
END;
ALTER TABLE song_refs ADD COLUMN catchup_seq INTEGER NOT NULL DEFAULT 0;
CREATE TRIGGER catchup_ref AFTER INSERT ON song_refs BEGIN
  UPDATE workspaces SET catchup_seq=catchup_seq+1 WHERE id=NEW.workspace_id;
  UPDATE song_refs SET catchup_seq=(SELECT catchup_seq FROM workspaces WHERE id=NEW.workspace_id)
    WHERE workspace_id=NEW.workspace_id AND song_id=NEW.song_id;
END;
CREATE TRIGGER catchup_ref_change AFTER UPDATE OF recording_id,chapter ON song_refs
WHEN NEW.recording_id!=OLD.recording_id OR NEW.chapter!=OLD.chapter BEGIN
  UPDATE workspaces SET catchup_seq=catchup_seq+1 WHERE id=NEW.workspace_id;
  UPDATE song_refs SET catchup_seq=(SELECT catchup_seq FROM workspaces WHERE id=NEW.workspace_id)
    WHERE workspace_id=NEW.workspace_id AND song_id=NEW.song_id;
END;
ALTER TABLE recordings ADD COLUMN catchup_seq INTEGER NOT NULL DEFAULT 0;
CREATE INDEX catchup_recordings ON recordings(workspace_id,catchup_seq);
CREATE TRIGGER catchup_recording AFTER INSERT ON recordings
WHEN NEW.visibility='band' AND NEW.parent_id IS NULL AND NEW.state!='uploading' AND NEW.shared_at IS NOT NULL BEGIN
  UPDATE workspaces SET catchup_seq=catchup_seq+1 WHERE id=NEW.workspace_id;
  UPDATE recordings SET catchup_seq=(SELECT catchup_seq FROM workspaces WHERE id=NEW.workspace_id) WHERE id=NEW.id;
END;
CREATE TRIGGER catchup_share AFTER UPDATE OF visibility,shared_at,state,source_rev ON recordings
WHEN NEW.visibility='band' AND NEW.parent_id IS NULL AND NEW.state!='uploading' AND NEW.shared_at IS NOT NULL
AND (OLD.visibility!='band' OR OLD.state='uploading' OR NEW.shared_at IS NOT OLD.shared_at OR NEW.source_rev!=OLD.source_rev) BEGIN
  UPDATE workspaces SET catchup_seq=catchup_seq+1 WHERE id=NEW.workspace_id;
  UPDATE recordings SET catchup_seq=(SELECT catchup_seq FROM workspaces WHERE id=NEW.workspace_id) WHERE id=NEW.id;
END;

-- The existing tip switch, mutes and dismissal history also cover band checks.
CREATE TABLE moment_cards_new (
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind       TEXT    NOT NULL CHECK (kind IN ('member_left', 'gig_gap', 'after_jam', 'be_found', 'sub_list', 'prep')),
  subject    TEXT    NOT NULL,
  shown_at   INTEGER NOT NULL,
  done_at    INTEGER,
  how        TEXT    NOT NULL DEFAULT '' CHECK (how IN ('', 'act', 'dismiss', 'mute')),
  PRIMARY KEY (account_id, kind, subject)
) WITHOUT ROWID;
INSERT INTO moment_cards_new SELECT * FROM moment_cards;
DROP TABLE moment_cards;
ALTER TABLE moment_cards_new RENAME TO moment_cards;

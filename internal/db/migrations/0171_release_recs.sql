-- Recommendations belong to a band or a musician. The actor is for
-- moderation only. A withdrawn id must never identify a future report.
CREATE TABLE release_recs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  release_id INTEGER NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
  workspace_id INTEGER REFERENCES workspaces(id) ON DELETE CASCADE,
  account_id INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
  actor_account INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  note TEXT NOT NULL DEFAULT '' CHECK(length(note)<=280),
  created_at INTEGER NOT NULL,
  CHECK ((workspace_id IS NULL) <> (account_id IS NULL)),
  UNIQUE (workspace_id,release_id),
  UNIQUE (account_id,release_id)
);
CREATE INDEX release_recs_release ON release_recs(release_id,created_at DESC);
CREATE UNIQUE INDEX scene_rec_band_day ON scene_notices(account_id,workspace_id,day) WHERE kind='rec';
CREATE UNIQUE INDEX scene_rec_card_day ON scene_notices(account_id,owner_account,day) WHERE kind='rec';

CREATE TRIGGER release_recs_withdraw AFTER UPDATE OF state,mod_hidden ON releases
WHEN NEW.state!='live' OR NEW.mod_hidden BEGIN
  DELETE FROM release_recs WHERE release_id=NEW.id;
END;
CREATE TRIGGER release_recs_remove_card BEFORE DELETE ON musician_cards BEGIN
  DELETE FROM release_recs WHERE account_id=OLD.account_id;
  DELETE FROM scene_notices WHERE kind='rec' AND owner_account=OLD.account_id;
END;
CREATE TRIGGER release_recs_hide_card AFTER UPDATE OF shown ON musician_cards
WHEN NEW.shown=0 BEGIN
  DELETE FROM release_recs WHERE account_id=NEW.account_id;
END;
CREATE TRIGGER release_recs_hide AFTER INSERT ON mod_hidden
WHEN NEW.kind IN ('rec','release','card','band') BEGIN
  DELETE FROM release_recs WHERE
    (NEW.kind='rec' AND id=NEW.target_id) OR
    (NEW.kind='release' AND release_id=NEW.target_id) OR
    (NEW.kind='card' AND account_id=(SELECT account_id FROM musician_cards WHERE id=NEW.target_id)) OR
    (NEW.kind='band' AND workspace_id=NEW.target_id);
END;

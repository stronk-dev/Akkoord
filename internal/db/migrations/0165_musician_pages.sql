-- The signed-in card and its public page have independent consent.
ALTER TABLE musician_cards ADD COLUMN public_on INTEGER NOT NULL DEFAULT 0;
ALTER TABLE musician_cards ADD COLUMN public_slug TEXT;
ALTER TABLE musician_cards ADD COLUMN public_photo INTEGER NOT NULL DEFAULT 0;
ALTER TABLE musician_cards ADD COLUMN indexable INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX musician_public_slug ON musician_cards(public_slug);
CREATE UNIQUE INDEX releases_live_card_take ON releases(card_recording_id) WHERE state = 'live' AND card_recording_id IS NOT NULL;
CREATE INDEX releases_card ON releases(account_id,state,day) WHERE account_id IS NOT NULL;

CREATE TRIGGER musician_unpublish AFTER UPDATE OF shown ON musician_cards
WHEN NEW.shown = 0 BEGIN
  UPDATE musician_cards SET public_on=0,public_photo=0,indexable=0 WHERE id=NEW.id;
END;

CREATE TRIGGER card_take_withdraw BEFORE DELETE ON card_recordings BEGIN
  UPDATE releases SET card_recording_id=NULL, state='withdrawn', download=0,
    withdrawn_at=coalesce(withdrawn_at,unixepoch()*1000), updated_at=unixepoch()*1000
    WHERE account_id=OLD.account_id AND card_recording_id=OLD.id;
END;

-- A new card must never revive the previous channel or its audience.
CREATE TRIGGER musician_remove_channel BEFORE DELETE ON musician_cards BEGIN
  DELETE FROM channel_log WHERE workspace_id IS NULL AND actor_account=OLD.account_id;
  DELETE FROM conversations WHERE workspace_id IS NULL AND scope='kanaal' AND owner_account=OLD.account_id;
  DELETE FROM releases WHERE account_id=OLD.account_id;
  DELETE FROM card_follows WHERE card_account_id=OLD.account_id;
  DELETE FROM scene_notices WHERE owner_account=OLD.account_id AND kind IN ('release','post');
END;
CREATE TRIGGER account_remove_channel BEFORE DELETE ON accounts BEGIN
  DELETE FROM conversations WHERE workspace_id IS NULL AND scope='kanaal' AND owner_account=OLD.id;
END;

-- One member-entered address, sealed for the operator. Distinct from an
-- account's contact address. The request id must never be reused after a
-- withdrawal: an old operator page cannot complete the replacement.
CREATE TABLE spotify_slots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  address_ct BLOB NOT NULL
);

-- No name left in the operator's bell after resolution or withdrawal.
CREATE TRIGGER spotify_slot_closed AFTER DELETE ON spotify_slots BEGIN
  DELETE FROM scene_notices WHERE kind='server' AND what='spotify' AND about_account=OLD.account_id;
END;

-- Linking can succeed independently, e.g. after the operator uses the
-- dashboard but before they mark the request done.
CREATE TRIGGER spotify_slot_linked AFTER INSERT ON provider_links WHEN NEW.provider='spotify' BEGIN
  DELETE FROM spotify_slots WHERE account_id=NEW.account_id;
  DELETE FROM scene_notices WHERE kind='spotify' AND account_id=NEW.account_id;
END;
CREATE TRIGGER spotify_slot_renewed AFTER UPDATE OF refresh_ct ON provider_links
WHEN NEW.provider='spotify' AND NEW.refresh_ct IS NOT NULL BEGIN
  DELETE FROM spotify_slots WHERE account_id=NEW.account_id;
  DELETE FROM scene_notices WHERE kind='spotify' AND account_id=NEW.account_id;
END;
CREATE TRIGGER spotify_slot_off AFTER UPDATE OF value ON server_settings
WHEN CASE WHEN NEW.key='spotify_link' AND json_valid(NEW.value) THEN json_extract(NEW.value,'$.on')=0 END BEGIN
  DELETE FROM spotify_slots;
  DELETE FROM scene_notices WHERE kind='spotify';
END;

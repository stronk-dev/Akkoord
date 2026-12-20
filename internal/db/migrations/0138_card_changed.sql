-- The agreement card of a mediated evening says when it last changed
-- ("Gewijzigd op …", DESIGN §10.14) instead of a revision number. Every
-- change to the card raises card_rev; the trigger stamps the time.
ALTER TABLE evening_requests ADD COLUMN card_changed_at INTEGER NOT NULL DEFAULT 0;
UPDATE evening_requests SET card_changed_at = coalesce(proposal_at, 0) WHERE card_rev > 0;
CREATE TRIGGER evening_card_changed AFTER UPDATE OF card_rev ON evening_requests
WHEN NEW.card_rev <> OLD.card_rev
BEGIN
	UPDATE evening_requests SET card_changed_at = CAST(strftime('%s', 'now') AS INTEGER) WHERE id = NEW.id;
END;

-- A group starts as one request. Existing codes keep their old hash.
ALTER TABLE evening_requests ADD COLUMN owner_hash BLOB;
UPDATE evening_requests SET owner_hash = status_hash WHERE deleted_at IS NULL;
CREATE INDEX evening_owner ON evening_requests(owner_hash, expires_at);
CREATE TABLE evening_handover (
 owner_hash BLOB PRIMARY KEY,
 claim_hash BLOB NOT NULL UNIQUE,
 until_at INTEGER NOT NULL
);
-- Consent belongs to one request and one contact. No account linkage.
CREATE TABLE evening_mail (
 request_id INTEGER PRIMARY KEY REFERENCES evening_requests(id) ON DELETE CASCADE,
 address TEXT NOT NULL,
 verify_hash BLOB UNIQUE,
 added_at INTEGER NOT NULL,
 failed INTEGER NOT NULL DEFAULT 0,
 last_notice TEXT NOT NULL DEFAULT ''
);
CREATE TABLE evening_mail_links (
 request_id INTEGER NOT NULL REFERENCES evening_mail(request_id) ON DELETE CASCADE,
 read_hash BLOB NOT NULL UNIQUE,
 stop_hash BLOB NOT NULL UNIQUE
);
CREATE INDEX evening_links_request ON evening_mail_links(request_id);
CREATE TRIGGER evening_forget AFTER UPDATE OF deleted_at ON evening_requests
WHEN NEW.deleted_at IS NOT NULL
BEGIN
 DELETE FROM evening_mail WHERE request_id = NEW.id;
 DELETE FROM evening_handover WHERE owner_hash = OLD.owner_hash;
 UPDATE evening_requests SET owner_hash = NULL WHERE id = NEW.id;
END;
CREATE TRIGGER evening_stop AFTER UPDATE OF cancelled_at ON evening_requests
WHEN NEW.cancelled_at IS NOT NULL
BEGIN
 DELETE FROM evening_mail WHERE request_id = NEW.id;
END;

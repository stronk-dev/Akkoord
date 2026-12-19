-- The band page edited in place (DESIGN §6.6, UX §4ad).
--
-- A group photo next to the logo, behind the same "Logo" switch as the logo
-- (show_logo). Stored like the logo; its location data is stripped on upload.
CREATE TABLE workspace_photos (
  workspace_id INTEGER PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  mime         TEXT    NOT NULL CHECK (mime IN ('image/png', 'image/jpeg', 'image/webp')),
  bytes        BLOB    NOT NULL,
  updated_at   INTEGER NOT NULL -- unix ms; doubles as the photo URL's version (?v=)
);

-- "Vraag het de band" on the public page: on unless a lid switches it off.
ALTER TABLE band_pages ADD COLUMN show_ask INTEGER NOT NULL DEFAULT 1;

-- A visitor's question from the public page (store/bandquestions.go). It lands
-- in the band's channel Algemeen as a card that points here; only the band's
-- lids and invallers see it. Kept bandQuestionKeep (90 days), or until a lid
-- removes it. No address, device or other trace of the visitor is stored.
-- notices.kind gains 'vraag' (db.go widens the CHECK in place).
CREATE TABLE band_questions (
  id           INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name         TEXT    NOT NULL,
  contact      TEXT    NOT NULL,
  period       TEXT    NOT NULL DEFAULT '',
  body         TEXT    NOT NULL,
  created_at   INTEGER NOT NULL -- unix ms
);
CREATE INDEX band_questions_band ON band_questions(workspace_id, created_at);

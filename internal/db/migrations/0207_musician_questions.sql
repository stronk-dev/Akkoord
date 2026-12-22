-- Vraag deze muzikant (E59; DESIGN §6.6): an organiser or a fan asks a
-- musician something from the public musician page (/muzikant/{slug}),
-- without an account, the same way Vraag het de band works for a band.
--
-- show_ask: the form on the public page; on unless the musician switches
-- it off (Ik → Muzikantkaart → Openbare pagina).
ALTER TABLE musician_cards ADD COLUMN show_ask INTEGER NOT NULL DEFAULT 1;

-- A visitor's question (store/musicianquestions.go). Only the musician sees
-- it, in Ik → Muzikantkaart, with a notice in their bell. Kept 90 days or
-- until the musician removes it; nothing else of the visitor is stored.
CREATE TABLE musician_questions (
  id         INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name       TEXT    NOT NULL,
  contact    TEXT    NOT NULL,
  period     TEXT    NOT NULL DEFAULT '',
  body       TEXT    NOT NULL,
  created_at INTEGER NOT NULL -- unix ms
);
CREATE INDEX musician_questions_account ON musician_questions(account_id, created_at);

-- The bell notice of a question goes with it. scene_notices.kind gains
-- 'vraag' (db.go widens the CHECK in place).
ALTER TABLE scene_notices ADD COLUMN question_id INTEGER REFERENCES musician_questions(id) ON DELETE CASCADE;

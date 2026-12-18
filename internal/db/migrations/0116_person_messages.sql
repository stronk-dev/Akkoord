-- Ownership step 3 (route C): messages without a band. A person's words in
-- a Gesprek (1-on-1) and their own posts on a plein are theirs, not a
-- band's: they keep no band context, and reads and notices about them
-- hang on the account, so they need no band membership row.
--
-- Before this file runs, db.go edits the schema text in place (removing a
-- constraint does not change stored data; a rebuild of messages would
-- cascade-delete reactions and notices inside this transaction):
--   messages.workspace_id    NOT NULL dropped: NULL = no band context
--   plein_held.member_id     NOT NULL dropped: held notices go by account
--   scene_notices.kind       + mention, reply, dm (the account's bell)
--
-- messages.author_label: the author's name when they wrote it, for when
-- the member row is gone (a band closed for good) or there never was one
-- (someone in no band writing in their Gesprek).

ALTER TABLE messages ADD COLUMN author_label TEXT NOT NULL DEFAULT '';
UPDATE messages SET author_label = coalesce((SELECT display_name FROM members WHERE id = messages.author_id), '') WHERE author_id IS NOT NULL;

-- A message without a band never carries a card (a card is band material).
CREATE TRIGGER messages_card_needs_band BEFORE INSERT ON messages
WHEN NEW.workspace_id IS NULL AND NEW.card_json != '' BEGIN
  SELECT RAISE(ABORT, 'a message without a band carries no card');
END;
CREATE TRIGGER messages_card_needs_band_upd BEFORE UPDATE OF workspace_id, card_json ON messages
WHEN NEW.workspace_id IS NULL AND NEW.card_json != '' BEGIN
  SELECT RAISE(ABORT, 'a message without a band carries no card');
END;

-- The person's conversations: every Gesprek and every plein.
CREATE TEMP TABLE person_convs AS
  SELECT conversation_id AS id FROM direct_pairs
  UNION SELECT c.id FROM conversations c JOIN pleinen p ON p.space_id = c.space_id;

UPDATE messages SET workspace_id = NULL
  WHERE as_band = 0 AND card_json = '' AND conversation_id IN (SELECT id FROM person_convs);

-- Read marks of the person's conversations, per account (the newest of
-- their members' marks).
CREATE TABLE account_reads (
  account_id      INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  seen_at         INTEGER NOT NULL, -- unix ms
  muted           INTEGER NOT NULL DEFAULT 0 CHECK (muted IN (0, 1)),
  PRIMARY KEY (account_id, conversation_id)
) WITHOUT ROWID;
INSERT INTO account_reads(account_id, conversation_id, seen_at, muted)
  SELECT m.account_id, r.conversation_id, max(r.seen_at), max(r.muted)
  FROM conversation_reads r JOIN members m ON m.id = r.member_id
  WHERE m.account_id IS NOT NULL AND r.conversation_id IN (SELECT id FROM person_convs)
  GROUP BY m.account_id, r.conversation_id;
DELETE FROM conversation_reads WHERE conversation_id IN (SELECT id FROM person_convs);

-- Mentions, replies and openings in them go to the account's bell.
ALTER TABLE scene_notices ADD COLUMN conversation_id INTEGER REFERENCES conversations(id) ON DELETE CASCADE;
ALTER TABLE scene_notices ADD COLUMN message_id INTEGER REFERENCES messages(id) ON DELETE CASCADE;
CREATE INDEX scene_notices_conv ON scene_notices(account_id, conversation_id) WHERE conversation_id IS NOT NULL;
INSERT INTO scene_notices(account_id, kind, conversation_id, message_id, created_at, read_at)
  SELECT m.account_id, n.kind, n.conversation_id, n.message_id, n.created_at, n.read_at
  FROM notices n JOIN members m ON m.id = n.member_id
  WHERE m.account_id IS NOT NULL AND n.kind IN ('mention', 'reply', 'dm') AND n.conversation_id IN (SELECT id FROM person_convs)
  ORDER BY n.id;
DELETE FROM notices WHERE kind IN ('mention', 'reply', 'dm') AND conversation_id IN (SELECT id FROM person_convs);

ALTER TABLE plein_held ADD COLUMN account_id INTEGER REFERENCES accounts(id) ON DELETE CASCADE;
UPDATE plein_held SET account_id = (SELECT account_id FROM members WHERE id = plein_held.member_id), member_id = NULL;
DELETE FROM plein_held WHERE account_id IS NULL;

DROP TABLE person_convs;

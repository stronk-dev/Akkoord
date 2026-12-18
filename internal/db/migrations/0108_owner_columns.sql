-- Ownership step 2 (route C: the person owns what they make, the band is
-- its context). Rows a person made carry that person's account next to the
-- member ("hat") they made it as, so they stay findable as theirs once the
-- member row is gone (a band closed for good, a member merge or purge):
--
-- messages.author_account          author_id
-- message_reactions.account_id     member_id
-- conversations.owner_account      created_by
-- recordings.owner_account         uploaded_by
-- media.owner_account              uploader_id
-- revisions.author_account         author_id
-- wbw_expenses.payer_account       payer
-- wbw_expenses.created_account     created_by
-- wbw_parts.account_id             member_id
-- wbw_payments.from_account        from_member
-- wbw_payments.to_account          to_member
-- wbw_payments.created_account     created_by
-- wbw_log.by_account               by_member
--
-- Additive only: no table is rebuilt (a rebuild of messages or recordings
-- would cascade-delete reactions, notices and recording rows inside this
-- transaction). The columns are filled from members.account_id now, and
-- triggers keep them filled: on every insert that names a member and no
-- account, when a row moves to another member (a member merge), and when a
-- member moves to another account (a reclaim or an account merge). A member
-- row that goes later (SET NULL on the member column) leaves the account.
-- workspace_id stays required here; a later step loosens it.

ALTER TABLE messages ADD COLUMN author_account INTEGER REFERENCES accounts(id) ON DELETE SET NULL;
ALTER TABLE message_reactions ADD COLUMN account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL;
ALTER TABLE conversations ADD COLUMN owner_account INTEGER REFERENCES accounts(id) ON DELETE SET NULL;
ALTER TABLE recordings ADD COLUMN owner_account INTEGER REFERENCES accounts(id) ON DELETE SET NULL;
ALTER TABLE media ADD COLUMN owner_account INTEGER REFERENCES accounts(id) ON DELETE SET NULL;
ALTER TABLE revisions ADD COLUMN author_account INTEGER REFERENCES accounts(id) ON DELETE SET NULL;
ALTER TABLE wbw_expenses ADD COLUMN payer_account INTEGER REFERENCES accounts(id) ON DELETE SET NULL;
ALTER TABLE wbw_expenses ADD COLUMN created_account INTEGER REFERENCES accounts(id) ON DELETE SET NULL;
ALTER TABLE wbw_parts ADD COLUMN account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL;
ALTER TABLE wbw_payments ADD COLUMN from_account INTEGER REFERENCES accounts(id) ON DELETE SET NULL;
ALTER TABLE wbw_payments ADD COLUMN to_account INTEGER REFERENCES accounts(id) ON DELETE SET NULL;
ALTER TABLE wbw_payments ADD COLUMN created_account INTEGER REFERENCES accounts(id) ON DELETE SET NULL;
ALTER TABLE wbw_log ADD COLUMN by_account INTEGER REFERENCES accounts(id) ON DELETE SET NULL;

UPDATE messages SET author_account = (SELECT account_id FROM members WHERE id = messages.author_id) WHERE author_id IS NOT NULL;
UPDATE message_reactions SET account_id = (SELECT account_id FROM members WHERE id = message_reactions.member_id) WHERE member_id IS NOT NULL;
UPDATE conversations SET owner_account = (SELECT account_id FROM members WHERE id = conversations.created_by) WHERE created_by IS NOT NULL;
UPDATE recordings SET owner_account = (SELECT account_id FROM members WHERE id = recordings.uploaded_by) WHERE uploaded_by IS NOT NULL;
UPDATE media SET owner_account = (SELECT account_id FROM members WHERE id = media.uploader_id) WHERE uploader_id IS NOT NULL;
UPDATE revisions SET author_account = (SELECT account_id FROM members WHERE id = revisions.author_id) WHERE author_id IS NOT NULL;
UPDATE wbw_expenses SET payer_account = (SELECT account_id FROM members WHERE id = wbw_expenses.payer) WHERE payer IS NOT NULL;
UPDATE wbw_expenses SET created_account = (SELECT account_id FROM members WHERE id = wbw_expenses.created_by) WHERE created_by IS NOT NULL;
UPDATE wbw_parts SET account_id = (SELECT account_id FROM members WHERE id = wbw_parts.member_id) WHERE member_id IS NOT NULL;
UPDATE wbw_payments SET from_account = (SELECT account_id FROM members WHERE id = wbw_payments.from_member) WHERE from_member IS NOT NULL;
UPDATE wbw_payments SET to_account = (SELECT account_id FROM members WHERE id = wbw_payments.to_member) WHERE to_member IS NOT NULL;
UPDATE wbw_payments SET created_account = (SELECT account_id FROM members WHERE id = wbw_payments.created_by) WHERE created_by IS NOT NULL;
UPDATE wbw_log SET by_account = (SELECT account_id FROM members WHERE id = wbw_log.by_member) WHERE by_member IS NOT NULL;

CREATE INDEX messages_author_account ON messages(author_account) WHERE author_account IS NOT NULL;
CREATE INDEX conversations_owner_account ON conversations(owner_account) WHERE owner_account IS NOT NULL;
CREATE INDEX recordings_owner_account ON recordings(owner_account) WHERE owner_account IS NOT NULL;
CREATE INDEX media_owner_account ON media(owner_account) WHERE owner_account IS NOT NULL;
CREATE INDEX revisions_author_account ON revisions(author_account) WHERE author_account IS NOT NULL;
CREATE INDEX message_reactions_account_id ON message_reactions(account_id) WHERE account_id IS NOT NULL;

CREATE TRIGGER owner_messages_author_id_new AFTER INSERT ON messages
WHEN NEW.author_account IS NULL AND NEW.author_id IS NOT NULL BEGIN
  UPDATE messages SET author_account = (SELECT account_id FROM members WHERE id = NEW.author_id) WHERE id = NEW.id;
END;
CREATE TRIGGER owner_messages_author_id_moved AFTER UPDATE OF author_id ON messages
WHEN NEW.author_id IS NOT NULL AND NEW.author_id IS NOT OLD.author_id BEGIN
  UPDATE messages SET author_account = (SELECT account_id FROM members WHERE id = NEW.author_id) WHERE id = NEW.id;
END;
CREATE TRIGGER owner_message_reactions_member_id_new AFTER INSERT ON message_reactions
WHEN NEW.account_id IS NULL AND NEW.member_id IS NOT NULL BEGIN
  UPDATE message_reactions SET account_id = (SELECT account_id FROM members WHERE id = NEW.member_id) WHERE message_id = NEW.message_id AND member_id = NEW.member_id AND reaction = NEW.reaction;
END;
CREATE TRIGGER owner_message_reactions_member_id_moved AFTER UPDATE OF member_id ON message_reactions
WHEN NEW.member_id IS NOT NULL AND NEW.member_id IS NOT OLD.member_id BEGIN
  UPDATE message_reactions SET account_id = (SELECT account_id FROM members WHERE id = NEW.member_id) WHERE message_id = NEW.message_id AND member_id = NEW.member_id AND reaction = NEW.reaction;
END;
CREATE TRIGGER owner_conversations_created_by_new AFTER INSERT ON conversations
WHEN NEW.owner_account IS NULL AND NEW.created_by IS NOT NULL BEGIN
  UPDATE conversations SET owner_account = (SELECT account_id FROM members WHERE id = NEW.created_by) WHERE id = NEW.id;
END;
CREATE TRIGGER owner_conversations_created_by_moved AFTER UPDATE OF created_by ON conversations
WHEN NEW.created_by IS NOT NULL AND NEW.created_by IS NOT OLD.created_by BEGIN
  UPDATE conversations SET owner_account = (SELECT account_id FROM members WHERE id = NEW.created_by) WHERE id = NEW.id;
END;
CREATE TRIGGER owner_recordings_uploaded_by_new AFTER INSERT ON recordings
WHEN NEW.owner_account IS NULL AND NEW.uploaded_by IS NOT NULL BEGIN
  UPDATE recordings SET owner_account = (SELECT account_id FROM members WHERE id = NEW.uploaded_by) WHERE id = NEW.id;
END;
CREATE TRIGGER owner_recordings_uploaded_by_moved AFTER UPDATE OF uploaded_by ON recordings
WHEN NEW.uploaded_by IS NOT NULL AND NEW.uploaded_by IS NOT OLD.uploaded_by BEGIN
  UPDATE recordings SET owner_account = (SELECT account_id FROM members WHERE id = NEW.uploaded_by) WHERE id = NEW.id;
END;
CREATE TRIGGER owner_media_uploader_id_new AFTER INSERT ON media
WHEN NEW.owner_account IS NULL AND NEW.uploader_id IS NOT NULL BEGIN
  UPDATE media SET owner_account = (SELECT account_id FROM members WHERE id = NEW.uploader_id) WHERE id = NEW.id;
END;
CREATE TRIGGER owner_media_uploader_id_moved AFTER UPDATE OF uploader_id ON media
WHEN NEW.uploader_id IS NOT NULL AND NEW.uploader_id IS NOT OLD.uploader_id BEGIN
  UPDATE media SET owner_account = (SELECT account_id FROM members WHERE id = NEW.uploader_id) WHERE id = NEW.id;
END;
CREATE TRIGGER owner_revisions_author_id_new AFTER INSERT ON revisions
WHEN NEW.author_account IS NULL AND NEW.author_id IS NOT NULL BEGIN
  UPDATE revisions SET author_account = (SELECT account_id FROM members WHERE id = NEW.author_id) WHERE id = NEW.id;
END;
CREATE TRIGGER owner_revisions_author_id_moved AFTER UPDATE OF author_id ON revisions
WHEN NEW.author_id IS NOT NULL AND NEW.author_id IS NOT OLD.author_id BEGIN
  UPDATE revisions SET author_account = (SELECT account_id FROM members WHERE id = NEW.author_id) WHERE id = NEW.id;
END;
CREATE TRIGGER owner_wbw_expenses_payer_new AFTER INSERT ON wbw_expenses
WHEN NEW.payer_account IS NULL AND NEW.payer IS NOT NULL BEGIN
  UPDATE wbw_expenses SET payer_account = (SELECT account_id FROM members WHERE id = NEW.payer) WHERE id = NEW.id;
END;
CREATE TRIGGER owner_wbw_expenses_payer_moved AFTER UPDATE OF payer ON wbw_expenses
WHEN NEW.payer IS NOT NULL AND NEW.payer IS NOT OLD.payer BEGIN
  UPDATE wbw_expenses SET payer_account = (SELECT account_id FROM members WHERE id = NEW.payer) WHERE id = NEW.id;
END;
CREATE TRIGGER owner_wbw_expenses_created_by_new AFTER INSERT ON wbw_expenses
WHEN NEW.created_account IS NULL AND NEW.created_by IS NOT NULL BEGIN
  UPDATE wbw_expenses SET created_account = (SELECT account_id FROM members WHERE id = NEW.created_by) WHERE id = NEW.id;
END;
CREATE TRIGGER owner_wbw_expenses_created_by_moved AFTER UPDATE OF created_by ON wbw_expenses
WHEN NEW.created_by IS NOT NULL AND NEW.created_by IS NOT OLD.created_by BEGIN
  UPDATE wbw_expenses SET created_account = (SELECT account_id FROM members WHERE id = NEW.created_by) WHERE id = NEW.id;
END;
CREATE TRIGGER owner_wbw_parts_member_id_new AFTER INSERT ON wbw_parts
WHEN NEW.account_id IS NULL AND NEW.member_id IS NOT NULL BEGIN
  UPDATE wbw_parts SET account_id = (SELECT account_id FROM members WHERE id = NEW.member_id) WHERE expense_id = NEW.expense_id AND member_id = NEW.member_id;
END;
CREATE TRIGGER owner_wbw_parts_member_id_moved AFTER UPDATE OF member_id ON wbw_parts
WHEN NEW.member_id IS NOT NULL AND NEW.member_id IS NOT OLD.member_id BEGIN
  UPDATE wbw_parts SET account_id = (SELECT account_id FROM members WHERE id = NEW.member_id) WHERE expense_id = NEW.expense_id AND member_id = NEW.member_id;
END;
CREATE TRIGGER owner_wbw_payments_from_member_new AFTER INSERT ON wbw_payments
WHEN NEW.from_account IS NULL AND NEW.from_member IS NOT NULL BEGIN
  UPDATE wbw_payments SET from_account = (SELECT account_id FROM members WHERE id = NEW.from_member) WHERE id = NEW.id;
END;
CREATE TRIGGER owner_wbw_payments_from_member_moved AFTER UPDATE OF from_member ON wbw_payments
WHEN NEW.from_member IS NOT NULL AND NEW.from_member IS NOT OLD.from_member BEGIN
  UPDATE wbw_payments SET from_account = (SELECT account_id FROM members WHERE id = NEW.from_member) WHERE id = NEW.id;
END;
CREATE TRIGGER owner_wbw_payments_to_member_new AFTER INSERT ON wbw_payments
WHEN NEW.to_account IS NULL AND NEW.to_member IS NOT NULL BEGIN
  UPDATE wbw_payments SET to_account = (SELECT account_id FROM members WHERE id = NEW.to_member) WHERE id = NEW.id;
END;
CREATE TRIGGER owner_wbw_payments_to_member_moved AFTER UPDATE OF to_member ON wbw_payments
WHEN NEW.to_member IS NOT NULL AND NEW.to_member IS NOT OLD.to_member BEGIN
  UPDATE wbw_payments SET to_account = (SELECT account_id FROM members WHERE id = NEW.to_member) WHERE id = NEW.id;
END;
CREATE TRIGGER owner_wbw_payments_created_by_new AFTER INSERT ON wbw_payments
WHEN NEW.created_account IS NULL AND NEW.created_by IS NOT NULL BEGIN
  UPDATE wbw_payments SET created_account = (SELECT account_id FROM members WHERE id = NEW.created_by) WHERE id = NEW.id;
END;
CREATE TRIGGER owner_wbw_payments_created_by_moved AFTER UPDATE OF created_by ON wbw_payments
WHEN NEW.created_by IS NOT NULL AND NEW.created_by IS NOT OLD.created_by BEGIN
  UPDATE wbw_payments SET created_account = (SELECT account_id FROM members WHERE id = NEW.created_by) WHERE id = NEW.id;
END;
CREATE TRIGGER owner_wbw_log_by_member_new AFTER INSERT ON wbw_log
WHEN NEW.by_account IS NULL AND NEW.by_member IS NOT NULL BEGIN
  UPDATE wbw_log SET by_account = (SELECT account_id FROM members WHERE id = NEW.by_member) WHERE id = NEW.id;
END;
CREATE TRIGGER owner_wbw_log_by_member_moved AFTER UPDATE OF by_member ON wbw_log
WHEN NEW.by_member IS NOT NULL AND NEW.by_member IS NOT OLD.by_member BEGIN
  UPDATE wbw_log SET by_account = (SELECT account_id FROM members WHERE id = NEW.by_member) WHERE id = NEW.id;
END;

CREATE TRIGGER owner_member_account AFTER UPDATE OF account_id ON members
WHEN NEW.account_id IS NOT NULL AND NEW.account_id IS NOT OLD.account_id BEGIN
  UPDATE messages SET author_account = NEW.account_id WHERE author_id = NEW.id;
  UPDATE message_reactions SET account_id = NEW.account_id WHERE member_id = NEW.id;
  UPDATE conversations SET owner_account = NEW.account_id WHERE created_by = NEW.id;
  UPDATE recordings SET owner_account = NEW.account_id WHERE uploaded_by = NEW.id;
  UPDATE media SET owner_account = NEW.account_id WHERE uploader_id = NEW.id;
  UPDATE revisions SET author_account = NEW.account_id WHERE author_id = NEW.id;
  UPDATE wbw_expenses SET payer_account = NEW.account_id WHERE payer = NEW.id;
  UPDATE wbw_expenses SET created_account = NEW.account_id WHERE created_by = NEW.id;
  UPDATE wbw_parts SET account_id = NEW.account_id WHERE member_id = NEW.id;
  UPDATE wbw_payments SET from_account = NEW.account_id WHERE from_member = NEW.id;
  UPDATE wbw_payments SET to_account = NEW.account_id WHERE to_member = NEW.id;
  UPDATE wbw_payments SET created_account = NEW.account_id WHERE created_by = NEW.id;
  UPDATE wbw_log SET by_account = NEW.account_id WHERE by_member = NEW.id;
END;

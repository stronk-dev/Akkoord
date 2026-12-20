-- Ownership step 4 (route C, U32 choice 3; DESIGN §10.2 "A home without a
-- band"): the whole home for anyone the server ever let in, also in no band
-- at all.
--
-- accounts.let_in_at: when the account first had a membership in any tier
-- but wacht (lid, invaller, aanhang, oud-lid). It is kept on the account, so
-- a band closed for good (its member rows deleted) or a last membership
-- ended does not take the home away. Someone who only ever waited for
-- approval has none: newcomers still come in by invitation. Triggers set it
-- on every membership that starts or becomes one of those tiers; it is
-- never cleared.
--
-- Backfill: every account with such a member row now (live or removed), and
-- every account that left traces only someone let in can leave (a card, the
-- invallerlijst, a prikbord post, a message, a recording or a reaction),
-- for accounts whose band was already wiped.

ALTER TABLE accounts ADD COLUMN let_in_at INTEGER;

UPDATE accounts SET let_in_at = unixepoch() WHERE let_in_at IS NULL AND (
  EXISTS (SELECT 1 FROM members m WHERE m.account_id = accounts.id AND m.tier != 'wacht')
  OR EXISTS (SELECT 1 FROM musician_cards c WHERE c.account_id = accounts.id)
  OR EXISTS (SELECT 1 FROM invaller_optin o WHERE o.account_id = accounts.id)
  OR EXISTS (SELECT 1 FROM prikbord_posts p WHERE p.account_id = accounts.id)
  OR EXISTS (SELECT 1 FROM messages x WHERE x.author_account = accounts.id)
  OR EXISTS (SELECT 1 FROM recordings r WHERE r.owner_account = accounts.id));

CREATE TRIGGER members_let_in_new AFTER INSERT ON members
WHEN NEW.account_id IS NOT NULL AND NEW.tier != 'wacht' BEGIN
  UPDATE accounts SET let_in_at = unixepoch() WHERE id = NEW.account_id AND let_in_at IS NULL;
END;
CREATE TRIGGER members_let_in_tier AFTER UPDATE OF tier, account_id ON members
WHEN NEW.account_id IS NOT NULL AND NEW.tier != 'wacht' BEGIN
  UPDATE accounts SET let_in_at = unixepoch() WHERE id = NEW.account_id AND let_in_at IS NULL;
END;

-- Reactions per account (U34's open point): someone in no band reacts as
-- the person. member_id becomes optional (NULL: reacted from no band, or
-- the member row went with a closed band) and SET NULL, so a reaction
-- stays under the person's name like their messages (U32 choice 4); label
-- is the name it was given under. The table is rebuilt (its primary key
-- named member_id); nothing references it. One reaction per member, and
-- per account where no member is named.
CREATE TABLE message_reactions_new (
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  member_id  INTEGER REFERENCES members(id) ON DELETE SET NULL,
  reaction   TEXT    NOT NULL,
  at         INTEGER NOT NULL,
  account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  label      TEXT    NOT NULL DEFAULT ''
);
INSERT INTO message_reactions_new(message_id, member_id, reaction, at, account_id, label)
  SELECT r.message_id, r.member_id, r.reaction, r.at, r.account_id, coalesce((SELECT display_name FROM members WHERE id = r.member_id), '')
  FROM message_reactions r;
PRAGMA legacy_alter_table = ON;
DROP TABLE message_reactions;
ALTER TABLE message_reactions_new RENAME TO message_reactions;
PRAGMA legacy_alter_table = OFF;
CREATE UNIQUE INDEX message_reactions_member ON message_reactions(message_id, member_id, reaction) WHERE member_id IS NOT NULL;
CREATE UNIQUE INDEX message_reactions_person ON message_reactions(message_id, account_id, reaction) WHERE member_id IS NULL AND account_id IS NOT NULL;
CREATE INDEX message_reactions_account_id ON message_reactions(account_id) WHERE account_id IS NOT NULL;
-- Dropped with the old table (0108_owner_columns.sql): put back unchanged.
CREATE TRIGGER owner_message_reactions_member_id_new AFTER INSERT ON message_reactions
WHEN NEW.account_id IS NULL AND NEW.member_id IS NOT NULL BEGIN
  UPDATE message_reactions SET account_id = (SELECT account_id FROM members WHERE id = NEW.member_id) WHERE message_id = NEW.message_id AND member_id = NEW.member_id AND reaction = NEW.reaction;
END;
CREATE TRIGGER owner_message_reactions_member_id_moved AFTER UPDATE OF member_id ON message_reactions
WHEN NEW.member_id IS NOT NULL AND NEW.member_id IS NOT OLD.member_id BEGIN
  UPDATE message_reactions SET account_id = (SELECT account_id FROM members WHERE id = NEW.member_id) WHERE message_id = NEW.message_id AND member_id = NEW.member_id AND reaction = NEW.reaction;
END;

-- Keep the existing request ids, answers and live bell references. Only
-- a card or a band member can receive and answer a credit request.
DROP TRIGGER release_credit_removed;
DROP TRIGGER release_credit_withdrawn;
CREATE TABLE new_release_credits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  release_id INTEGER NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
  card_id INTEGER REFERENCES musician_cards(id) ON DELETE CASCADE,
  member_id INTEGER REFERENCES members(id) ON DELETE CASCADE,
  name TEXT CHECK(name IS NULL OR length(trim(name)) BETWEEN 1 AND 80),
  role TEXT NOT NULL DEFAULT '',
  consent_at INTEGER,
  public_at INTEGER,
  declined_at INTEGER,
  notice_id INTEGER REFERENCES scene_notices(id) ON DELETE SET NULL,
  UNIQUE(release_id,card_id),
  UNIQUE(release_id,member_id),
  UNIQUE(release_id,name,role),
  CHECK((card_id IS NOT NULL)+(member_id IS NOT NULL)+(name IS NOT NULL)=1),
  CHECK(public_at IS NULL OR consent_at IS NOT NULL),
  CHECK(name IS NULL OR (length(trim(role))>0 AND notice_id IS NULL AND consent_at IS NULL AND declined_at IS NULL))
);
INSERT INTO new_release_credits(id,release_id,card_id,role,consent_at,public_at,declined_at,notice_id)
 SELECT id,release_id,card_id,role,consent_at,public_at,declined_at,notice_id FROM release_credits;
-- A stale bell action cannot match a new request after migration.
UPDATE sqlite_sequence SET seq=max(seq,coalesce((SELECT seq FROM sqlite_sequence WHERE name='release_credits'),0))
 WHERE name='new_release_credits';
DROP TABLE release_credits;
ALTER TABLE new_release_credits RENAME TO release_credits;
CREATE INDEX release_credit_card ON release_credits(card_id);
CREATE INDEX release_credit_member ON release_credits(member_id);
CREATE TRIGGER release_credit_removed AFTER DELETE ON release_credits
BEGIN
  DELETE FROM scene_notices WHERE id=old.notice_id;
END;
CREATE TRIGGER release_credit_withdrawn AFTER UPDATE OF state ON releases WHEN new.state='withdrawn'
BEGIN
  DELETE FROM release_credits WHERE release_id=new.id;
END;
-- A band membership can be reclaimed. A new account cannot inherit the
-- previous singer's consent, pending requests or role.
CREATE TRIGGER release_credit_membership AFTER UPDATE OF account_id,removed_at ON members
 WHEN new.account_id IS NOT old.account_id OR new.removed_at IS NOT NULL BEGIN
  DELETE FROM release_credits WHERE member_id=old.id;
END;

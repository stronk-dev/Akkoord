-- A credit names a card only while its owner agrees. Changing the role
-- replaces the request, so an old bell action cannot approve a new role.
CREATE TABLE release_credits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  release_id INTEGER NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
  card_id INTEGER NOT NULL REFERENCES musician_cards(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT '',
  consent_at INTEGER,
  public_at INTEGER,
  declined_at INTEGER,
  notice_id INTEGER REFERENCES scene_notices(id) ON DELETE SET NULL,
  UNIQUE(release_id,card_id),
  CHECK(public_at IS NULL OR consent_at IS NOT NULL)
);
CREATE INDEX release_credit_card ON release_credits(card_id);
CREATE TRIGGER release_credit_removed AFTER DELETE ON release_credits
BEGIN
  DELETE FROM scene_notices WHERE id=old.notice_id;
END;
CREATE TRIGGER release_credit_withdrawn AFTER UPDATE OF state ON releases WHEN new.state='withdrawn'
BEGIN
  DELETE FROM release_credits WHERE release_id=new.id;
END;
CREATE TABLE release_links (
  release_id INTEGER NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  kind TEXT NOT NULL,
  url TEXT NOT NULL,
  PRIMARY KEY(release_id,position),
  UNIQUE(release_id,url)
);

-- Volgen per e-mail for a musician (M64; band leader's decision of 25 Dec
-- 2026, "Ja, zelfde regels"): someone without an account follows a public
-- Muzikantkaart (/muzikant/{slug}) by mail under the band rules
-- (0213_mail_follows.sql): the admin's use (Beheer → E-mail → Volgen per
-- e-mail), the musician's own switch, double opt-in from a single-use link,
-- an unconfirmed address gone after a day, only new public releases and new
-- public gigs, RFC 8058 one-click unsubscribe that deletes the row, and the
-- musician sees a count, never an address. Provisional number (lane public2).
CREATE TABLE card_mail_follows (
  id           INTEGER PRIMARY KEY,
  account_id   INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  address      TEXT    NOT NULL,
  lookup       BLOB    NOT NULL,
  lang         TEXT    NOT NULL DEFAULT 'nl',
  added_at     INTEGER NOT NULL,
  asked_at     INTEGER NOT NULL,
  verify_hash  BLOB UNIQUE,
  verify_until INTEGER NOT NULL DEFAULT 0,
  verified_at  INTEGER,
  mark         INTEGER NOT NULL DEFAULT 0,
  failures     INTEGER NOT NULL DEFAULT 0,
  UNIQUE (account_id, lookup)
);
CREATE INDEX card_mail_follows_lookup ON card_mail_follows(lookup, asked_at);

-- What the musician has made public, in the order first seen while someone
-- followed: "release:<id>" or "gig:<event id>".
CREATE TABLE card_mail_follow_items (
  id         INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  item       TEXT    NOT NULL,
  seen_at    INTEGER NOT NULL,
  UNIQUE (account_id, item)
);

-- The musician's own switch (Ik → Muzikantkaart → Openbare pagina, "Fans
-- kunnen me volgen per e-mail"): on unless switched off. Off hides the form
-- and stops the mails; who already follows stays.
ALTER TABLE musician_cards ADD COLUMN show_follow INTEGER NOT NULL DEFAULT 1;

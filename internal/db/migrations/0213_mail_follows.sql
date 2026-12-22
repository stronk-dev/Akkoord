-- Volgen per e-mail (DESIGN §10.15): someone without an account follows a
-- band's public page by mail. Only new public releases and new public gigs;
-- double opt-in; one-click unsubscribe deletes the row.
--
-- mail_follows: one row per band and address. lookup is the HMAC of the
-- lower-cased address under the server's mail secret (as mail_addresses).
-- verify_hash is the SHA-256 of the single-use confirm link (NULL once
-- used); an unconfirmed row goes after a day. lang is the language the
-- visitor's browser asked for, for the mails. mark is the newest
-- mail_follow_items.id this follower has had (or skipped). failures counts
-- refused deliveries in a row; three stop the mails.
CREATE TABLE mail_follows (
  id           INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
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
  UNIQUE (workspace_id, lookup)
);
CREATE INDEX mail_follows_lookup ON mail_follows(lookup, asked_at);

-- What a band has made public, in the order the server first saw it while
-- someone followed it: "release:<id>" or "gig:<event id>". A follower gets
-- the items after their mark that are still public when the mail goes.
CREATE TABLE mail_follow_items (
  id           INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  item         TEXT    NOT NULL,
  seen_at      INTEGER NOT NULL,
  UNIQUE (workspace_id, item)
);

-- The band's own switch in Band → Bandpagina, "Fans kunnen ons volgen per
-- e-mail": on unless a lid switches it off. Off hides the form and stops the
-- mails; who already follows stays and hears again once it is on.
ALTER TABLE band_pages ADD COLUMN show_follow INTEGER NOT NULL DEFAULT 1;

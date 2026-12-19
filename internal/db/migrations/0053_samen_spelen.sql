-- "Nog eens samen spelen?" after an open jam or open rehearsal (DESIGN
-- §7.0.3, docs/DISCOVERY.md §2 item 6). The day after the event, each
-- accepted player sees the people they shared a line-up with and may tick,
-- privately, "Nog eens samen spelen". Only a mutual tick is ever revealed. No
-- ratings, no counts.
--
-- samen_rounds: the event's round was prepared (once, the first time anyone
-- came by in its window). day: the event day it was made for.
CREATE TABLE samen_rounds (
  event_id INTEGER PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
  day      TEXT    NOT NULL,
  made_at  INTEGER NOT NULL -- unix ms
);

-- samen_pairs: who shared a line-up at the event (a snapshot taken when the
-- round was prepared; a < b). The members are the profiles they signed up
-- as ("Naam · Band"). Bandmates and anyone marked jonger dan 16 never get a
-- pair.
CREATE TABLE samen_pairs (
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  a        INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  a_member INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  b        INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  b_member INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  PRIMARY KEY (event_id, a, b),
  CHECK (a < b)
) WITHOUT ROWID;
CREATE INDEX samen_pairs_b ON samen_pairs(b, event_id);

-- samen_ticks: one person's private tick. Never shown to anyone, never
-- counted; withdrawn freely until it is mutual. One-sided ticks are deleted
-- when the 14-day window closes.
CREATE TABLE samen_ticks (
  event_id     INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  from_account INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  to_account   INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_at   INTEGER NOT NULL, -- unix ms
  PRIMARY KEY (event_id, from_account, to_account)
) WITHOUT ROWID;
CREATE INDEX samen_ticks_to ON samen_ticks(to_account);

-- samen_matches: two people who both ticked (a < b), once per pair. The
-- event they first matched at stays as context (band_name, day survive its
-- deletion). a_hidden / b_hidden: that person hid the "Speelde al met je"
-- hint for themselves. space_id: the space their contact opened in.
CREATE TABLE samen_matches (
  a         INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  b         INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  event_id  INTEGER REFERENCES events(id) ON DELETE SET NULL,
  band_name TEXT    NOT NULL DEFAULT '',
  day       TEXT    NOT NULL DEFAULT '',
  a_hidden  INTEGER NOT NULL DEFAULT 0,
  b_hidden  INTEGER NOT NULL DEFAULT 0,
  space_id  INTEGER REFERENCES spaces(id) ON DELETE SET NULL,
  made_at   INTEGER NOT NULL, -- unix ms
  PRIMARY KEY (a, b),
  CHECK (a < b)
) WITHOUT ROWID;
CREATE INDEX samen_matches_b ON samen_matches(b);

-- Bell notices: kind samen (in-app only, never a push):
--   what   prompt  the round opened for you (count: how many people)
--          mutual  you both ticked (band_name: "Naam · Band" of the other,
--                  about_account: the other, so it goes with their account)
-- about_account is new: the person a notice is about (NULL for other kinds).
-- Keeps everything 0052 (prikbord) added: kind prikbord and post_id.
CREATE TABLE scene_notices_new (
  id            INTEGER PRIMARY KEY,
  account_id    INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind          TEXT    NOT NULL CHECK (kind IN ('rsvp', 'event', 'request', 'digest', 'wbw', 'prikbord', 'samen')),
  event_id      INTEGER REFERENCES events(id) ON DELETE SET NULL,
  post_id       INTEGER REFERENCES prikbord_posts(id) ON DELETE SET NULL,
  band_name     TEXT    NOT NULL DEFAULT '',
  day           TEXT    NOT NULL DEFAULT '',
  what          TEXT    NOT NULL DEFAULT '',
  count         INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL,
  read_at       INTEGER,
  about_account INTEGER REFERENCES accounts(id) ON DELETE CASCADE
);
INSERT INTO scene_notices_new(id, account_id, kind, event_id, post_id, band_name, day, what, count, created_at, read_at)
  SELECT id, account_id, kind, event_id, post_id, band_name, day, what, count, created_at, read_at FROM scene_notices;
DROP TABLE scene_notices;
ALTER TABLE scene_notices_new RENAME TO scene_notices;
CREATE INDEX scene_notices_account ON scene_notices(account_id, id);

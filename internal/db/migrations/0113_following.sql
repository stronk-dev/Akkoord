-- Following tells you (DESIGN §7.0.5, "Following and telling").
--
-- card_follows: a person follows a Muzikantkaart, the musician's twin of
-- band_follows. Private to the follower: the musician only ever gets a
-- total, nobody sees who.
CREATE TABLE card_follows (
  account_id      INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, -- the follower
  card_account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, -- the musician
  created_at      INTEGER NOT NULL, -- unix ms
  PRIMARY KEY (account_id, card_account_id)
) WITHOUT ROWID;
CREATE INDEX card_follows_card ON card_follows(card_account_id);
CREATE INDEX band_follows_band ON band_follows(workspace_id);

-- scene_notices gains the follow kinds and what they point at:
--   kind release  a band or musician you follow released something you may
--                 hear: one row per follower per owner per day; a second
--                 release that day updates the row (count, what = the latest
--                 title, release_id) and makes it unread again
--        post     the same for a post (the band channel, later)
--   workspace_id  the band that released it (the owner)
--   owner_account the musician who released it (the owner)
--   release_id    the latest release of the row
--   detail        JSON: the weekly digest's "Nieuw van wie je volgt" lines
-- Keeps everything 0056 had.
CREATE TABLE scene_notices_new (
  id            INTEGER PRIMARY KEY,
  account_id    INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind          TEXT    NOT NULL CHECK (kind IN ('rsvp', 'event', 'request', 'digest', 'wbw', 'prikbord', 'samen', 'inval', 'release', 'post')),
  event_id      INTEGER REFERENCES events(id) ON DELETE SET NULL,
  post_id       INTEGER REFERENCES prikbord_posts(id) ON DELETE SET NULL,
  band_name     TEXT    NOT NULL DEFAULT '',
  day           TEXT    NOT NULL DEFAULT '',
  what          TEXT    NOT NULL DEFAULT '',
  count         INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL,
  read_at       INTEGER,
  about_account INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
  request_id    INTEGER REFERENCES invaller_requests(id) ON DELETE SET NULL,
  workspace_id  INTEGER REFERENCES workspaces(id) ON DELETE CASCADE,
  owner_account INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
  release_id    INTEGER REFERENCES releases(id) ON DELETE SET NULL,
  detail        TEXT    NOT NULL DEFAULT ''
);
INSERT INTO scene_notices_new(id, account_id, kind, event_id, post_id, band_name, day, what, count, created_at, read_at, about_account, request_id)
  SELECT id, account_id, kind, event_id, post_id, band_name, day, what, count, created_at, read_at, about_account, request_id FROM scene_notices;
DROP TABLE scene_notices;
ALTER TABLE scene_notices_new RENAME TO scene_notices;
CREATE INDEX scene_notices_account ON scene_notices(account_id, id);

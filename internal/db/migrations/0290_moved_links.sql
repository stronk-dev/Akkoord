-- After a band moved (DESIGN §9f; band leader's decision of 25 Dec 2026,
-- "Mail wacht, links uitleggen").
--
-- The band's old secret links explain where the band went also after the
-- old server deleted its rows: at the release the hash of every link token
-- the band had is kept here, with the move and until when. Links handed
-- to people outside the band (share links, secret listens, gig briefs,
-- stage plots, lesbrieven, kijklinks, invites, consent links) for 90 days;
-- the members' own links (calendar feeds, date rounds and votes of the
-- group chat) for 12 months. Hashes only: a row cannot open anything, it
-- only lets the old server recognise a link it once issued.
CREATE TABLE band_moved_links (
  kind       TEXT    NOT NULL,
  token_hash BLOB    NOT NULL,
  move       TEXT    NOT NULL REFERENCES band_moves(move) ON DELETE CASCADE,
  members    INTEGER NOT NULL DEFAULT 0 CHECK (members IN (0, 1)), -- 1: a members' link (12 months)
  until      INTEGER NOT NULL,
  PRIMARY KEY (kind, token_hash)
) WITHOUT ROWID;
CREATE INDEX band_moved_links_until ON band_moved_links(until);

-- The followers' last mail waits until the band page is public on the new
-- server, at most 30 days after the release. The new server says so with
-- one signed request when a lid switches the page on (peer_public_at on
-- the old server; public_told_at on the new one, so it is said once).
ALTER TABLE band_moves ADD COLUMN peer_public_at INTEGER;
ALTER TABLE band_moves ADD COLUMN public_told_at INTEGER;

-- A request that cannot start at its moment tells the two lids and the
-- admins once per reason (the error it last told).
ALTER TABLE band_move_requests ADD COLUMN error_told TEXT NOT NULL DEFAULT '';

-- The key check compares the two servers' versions (OPR-7): a bundle is
-- read only by a server on the same database schema. Which server must be
-- updated first ('here' or 'there', '' when they match) and the other
-- server's version, until the next key check.
ALTER TABLE band_move_requests ADD COLUMN target_update TEXT NOT NULL DEFAULT '';
ALTER TABLE band_move_requests ADD COLUMN target_version TEXT NOT NULL DEFAULT '';

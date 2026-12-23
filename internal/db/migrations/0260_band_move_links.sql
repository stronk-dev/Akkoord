-- Direct hand-off between two servers (V16, product/V09/design.md §9.2,
-- AGENTS.md rule 5 "Band moves"). When both admins entered each other's
-- address for a move, a tap sends that move's statements and the bundle to
-- that one origin as signed requests. Provisional number: allocated at
-- integration.
--
-- band_move_links  one row per address an admin entered, with the key the
--                  admin's tap pinned from that server's /.well-known/akkoord.
--                  role source: the old server's link for its move. role
--                  target: the new server's; move is NULL while it waits for
--                  the verhuisbrief from that address (one waiting link per
--                  address, expires after 72 hours), and is set when it
--                  arrives. Incoming requests are verified only against
--                  these keys. bundle_*: the bundle arriving in chunks
--                  (declared size, bytes in, sha-256 once complete).
-- band_move_inbox  the statements that arrived directly, kept for the admin
--                  who still confirms (and types the code for an
--                  ontvangstbewijs or a weigering). Each kind once per move.
-- Both are global like band_moves: they are read and written while the band
-- is fenced, and a waiting link has no band yet.
CREATE TABLE band_move_links (
  id            INTEGER PRIMARY KEY,
  role          TEXT    NOT NULL CHECK (role IN ('source', 'target')),
  move          TEXT,
  peer_origin   TEXT    NOT NULL,
  peer_key      TEXT    NOT NULL,
  peer_pub      BLOB    NOT NULL,
  created_by    INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  created_at    INTEGER NOT NULL,
  expires_at    INTEGER NOT NULL,
  bundle_size   INTEGER NOT NULL DEFAULT 0,
  bundle_have   INTEGER NOT NULL DEFAULT 0,
  bundle_sha256 TEXT    NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX band_move_links_move ON band_move_links(move) WHERE move IS NOT NULL;
CREATE UNIQUE INDEX band_move_links_waiting ON band_move_links(peer_origin) WHERE move IS NULL;

CREATE TABLE band_move_inbox (
  id          INTEGER PRIMARY KEY,
  move        TEXT    NOT NULL,
  kind        TEXT    NOT NULL CHECK (kind IN ('verhuisbrief', 'ontvangstbewijs', 'vrijgave', 'weigering', 'afbreking')),
  file        TEXT    NOT NULL,
  received_at INTEGER NOT NULL,
  applied_at  INTEGER,
  UNIQUE (move, kind)
);

-- Followers' last mail (band leader's decision of 23 Dec 2026; AGENTS.md
-- rule 5, e-mail): at the release every confirmed follower of the band
-- moves from mail_follows into this queue (its mail_follows row goes at
-- once), gets one last mail "{band} is verhuisd" with the band's new public
-- page when the band chose public redirects, and the row is deleted once that mail went (or
-- was refused for good, or after 30 days). Addresses never travel to the
-- new server. Global: it outlives the band's rows (Meteen wissen).
CREATE TABLE mail_follow_moved (
  id         INTEGER PRIMARY KEY,
  move       TEXT    NOT NULL,
  band       TEXT    NOT NULL,
  address    TEXT    NOT NULL,
  lookup     BLOB    NOT NULL,
  lang       TEXT    NOT NULL DEFAULT 'nl',
  link       TEXT    NOT NULL DEFAULT '', -- the new server's resolver of the band page ('' without public redirects)
  queued_at  INTEGER NOT NULL
);

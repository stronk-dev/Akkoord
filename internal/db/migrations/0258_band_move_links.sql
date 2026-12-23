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

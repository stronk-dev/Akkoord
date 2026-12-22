-- Moving a band to another Akkoord server (V09/V10, DESIGN §9f "Moving a
-- band"). The band is writable on exactly one server: the source fences it
-- (workspaces.status 'readonly', reason 'move'; db.go widens that CHECK) and
-- only a release it signed lets the target write. Four small signed files
-- carry the baton between the admins by hand; no server calls the other.
-- Provisional numbers: allocated at integration.
--
-- band_moves       one row per move on each side (role source or target).
--                  The signed statements are stored as written, so a rerun
--                  writes the same bytes. peer_key and peer_pub pin the other
--                  server's federation key (the code people compared). The
--                  row outlives the band (workspace_id SET NULL): a declined
--                  or dropped move id stays refused, and a wiped source keeps
--                  answering where the band went.
-- band_move_map    bundle id ↔ row id per kind, on both sides: deep links and
--                  pending edits on the old base are resolved through it.
--                  Ids only, never content. kind 'account' keeps, on the
--                  source, which accounts held a seat, so a former member is
--                  told where the band went after the rows are wiped.
-- band_tombstones  the source's "Verhuisd naar" for the band's old slug:
--                  target_origin only when the band chose public redirects
--                  and the target said its page is public; public_slug is the
--                  band's /p/ name when it had a public page; band is its name
--                  for the former members' page; the dates end
--                  the public redirect, the members' pages and the slug.
CREATE TABLE band_moves (
  id            INTEGER PRIMARY KEY,
  move          TEXT    NOT NULL UNIQUE CHECK (length(move) = 32),
  role          TEXT    NOT NULL CHECK (role IN ('source', 'target')),
  workspace_id  INTEGER REFERENCES workspaces(id) ON DELETE SET NULL,
  state         TEXT    NOT NULL CHECK (state IN ('fenced', 'released', 'active', 'wiped',
                          'received', 'accepted', 'home', 'declined', 'dropped')),
  peer_origin   TEXT    NOT NULL,
  peer_key      TEXT    NOT NULL DEFAULT '',
  peer_pub      BLOB,
  offer         TEXT    NOT NULL DEFAULT '',
  receipt       TEXT    NOT NULL DEFAULT '',
  release       TEXT    NOT NULL DEFAULT '',
  abort         TEXT    NOT NULL DEFAULT '',
  decline       TEXT    NOT NULL DEFAULT '',
  public_redirect INTEGER NOT NULL DEFAULT 0 CHECK (public_redirect IN (0, 1)),
  fenced_at     INTEGER,
  accept_until  INTEGER,
  settle_until  INTEGER,
  released_at   INTEGER,
  done_at       INTEGER,
  prev_status   TEXT    NOT NULL DEFAULT '',
  prev_reason   TEXT    NOT NULL DEFAULT '',
  prev_note     TEXT    NOT NULL DEFAULT ''
);
CREATE INDEX band_moves_band ON band_moves(workspace_id) WHERE workspace_id IS NOT NULL;

CREATE TABLE band_move_map (
  move      TEXT    NOT NULL REFERENCES band_moves(move) ON DELETE CASCADE,
  kind      TEXT    NOT NULL CHECK (kind IN ('song', 'revision', 'setlist', 'recording', 'media', 'person', 'account')),
  bundle_id INTEGER NOT NULL,
  row_id    INTEGER NOT NULL,
  PRIMARY KEY (move, kind, bundle_id)
) WITHOUT ROWID;
CREATE INDEX band_move_map_row ON band_move_map(move, kind, row_id);

CREATE TABLE band_tombstones (
  slug          TEXT    NOT NULL PRIMARY KEY,
  move          TEXT    NOT NULL UNIQUE REFERENCES band_moves(move) ON DELETE CASCADE,
  band          TEXT    NOT NULL DEFAULT '', -- the band's name, for its former members' Verhuisd page
  public_slug   TEXT    UNIQUE,
  target_origin TEXT,
  public_until  INTEGER NOT NULL,
  members_until INTEGER NOT NULL,
  slug_until    INTEGER NOT NULL
) WITHOUT ROWID;

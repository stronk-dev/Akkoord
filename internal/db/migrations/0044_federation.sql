-- Federation, phase 0 (docs/FEDERATION.md, docs/federation/CONTRACT.md).
-- Nothing here makes a network call; federation itself is off by default
-- (server_settings 'fed_on'). The settings live in server_settings.

-- The server's Ed25519 keys (internal/fed). The newest key without
-- retired_at signs; a retired key stays published for 30 days. A key that
-- replaced another carries a succession statement signed by the old key.
CREATE TABLE fed_keys (
  id          TEXT    PRIMARY KEY,           -- base64url(sha-256(public))[:16]
  public      BLOB    NOT NULL,
  private     BLOB    NOT NULL,              -- the 32-byte seed
  created     INTEGER NOT NULL,              -- unix seconds
  retired_at  INTEGER,
  succession  TEXT    NOT NULL DEFAULT '',   -- JSON statement {t,v,old,new,at}
  succession_sig TEXT NOT NULL DEFAULT ''    -- base64 Ed25519 by the old key
) WITHOUT ROWID;

-- "Verhuisd naar": a band that moved to another server. Old links
-- (/b/{slug}/…, /p/{slug}, share links) redirect to the new place until
-- `until`; the band stays here read-only for its members, with a notice.
CREATE TABLE band_moves (
  workspace_id INTEGER PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  slug         TEXT    NOT NULL,             -- the slug when it moved
  to_url       TEXT    NOT NULL,             -- https://new.example/b/newslug
  record       TEXT    NOT NULL,             -- the signed JSON record
  sig          TEXT    NOT NULL,             -- base64 Ed25519 over record
  key_id       TEXT    NOT NULL,
  moved_by     INTEGER REFERENCES members(id) ON DELETE SET NULL,
  moved_at     INTEGER NOT NULL,
  until        INTEGER NOT NULL
);
CREATE INDEX band_moves_slug ON band_moves(slug);

-- A band that came here with a move bundle: where from, signed by which key.
CREATE TABLE band_imports (
  workspace_id INTEGER PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  from_band    TEXT    NOT NULL,             -- band@domain on the old server
  from_origin  TEXT    NOT NULL,
  key_id       TEXT    NOT NULL,
  public       BLOB    NOT NULL,
  manifest     TEXT    NOT NULL,
  imported_by  INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  imported_at  INTEGER NOT NULL
);

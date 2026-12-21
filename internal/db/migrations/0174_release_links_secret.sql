-- One private, expiring preview of a release. The reporting handle grants
-- no access to the stream. Never recycle moderation target ids.
CREATE TABLE release_links_secret (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  release_id INTEGER NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
  token_hash BLOB UNIQUE NOT NULL,
  report_ref TEXT UNIQUE NOT NULL,
  created_by INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  plays_left INTEGER NOT NULL CHECK(plays_left>=0),
  plays_used INTEGER NOT NULL DEFAULT 0,
  revoked INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX secret_release ON release_links_secret(release_id);
-- A browser can request many ranges from one playback. The ticket is
-- minted per page and recorded only when the player first requests audio.
CREATE TABLE release_secret_streams (
  link_id INTEGER NOT NULL REFERENCES release_links_secret(id) ON DELETE CASCADE,
  ticket_hash BLOB NOT NULL,
  until_at INTEGER NOT NULL,
  PRIMARY KEY(link_id,ticket_hash)
);
CREATE INDEX secret_stream_expiry ON release_secret_streams(until_at);
CREATE TRIGGER close_release_previews AFTER UPDATE OF state, mod_hidden ON releases
WHEN NEW.state!='live' OR NEW.mod_hidden
BEGIN
  UPDATE release_links_secret SET revoked=1 WHERE release_id=NEW.id;
END;

-- Preserve existing reports and allow private previews in the signed-out form.
CREATE TABLE public_notices_new (
  id            INTEGER PRIMARY KEY,
  code          TEXT    NOT NULL UNIQUE,
  report_id     INTEGER REFERENCES reports(id) ON DELETE SET NULL,
  target_kind   TEXT    NOT NULL CHECK (target_kind IN ('release', 'page', 'lesbrief', 'post', 'secret_link')),
  target_id     INTEGER NOT NULL,
  category      TEXT    NOT NULL,
  explanation   TEXT    NOT NULL DEFAULT '',
  work          TEXT    NOT NULL DEFAULT '',
  role          TEXT    NOT NULL DEFAULT '' CHECK (role IN ('', 'rechthebbende', 'namens')),
  name          TEXT    NOT NULL DEFAULT '',
  contact       TEXT    NOT NULL DEFAULT '',
  good_faith_at INTEGER NOT NULL,
  state         TEXT    NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'decided')),
  decision      TEXT    NOT NULL DEFAULT '',
  reasons       TEXT    NOT NULL DEFAULT '',
  decided_at    INTEGER,
  purged        INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL -- unix s
);
INSERT INTO public_notices_new SELECT id, code, report_id, target_kind, target_id, category, explanation, work, role, name, contact,
  good_faith_at, state, decision, reasons, decided_at, purged, created_at FROM public_notices;
DROP TABLE public_notices;
ALTER TABLE public_notices_new RENAME TO public_notices;
CREATE INDEX public_notices_report ON public_notices(report_id);
CREATE INDEX public_notices_created ON public_notices(created_at);

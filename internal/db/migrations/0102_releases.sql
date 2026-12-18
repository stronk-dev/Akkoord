-- Releases (DESIGN §7.0.5): a band publishes one of its published takes as a
-- release with its own page: a title, a cover, a note and a day, for an
-- audience. Built for bands first; the musician's own channel (account_id,
-- card_recording_id) and the announcing post (post_id) come later and use
-- the same row.
--
-- workspace_id       the band that releases it (exactly one of workspace_id
--                    and account_id)
-- account_id         a musician's release (later)
-- recording_id       the band's published take; NULL once the take is gone
-- card_recording_id  a musician's own recording (later; no table yet)
-- title              at most 80 characters, by default the song's title
-- note               plain text, at most 1000 characters; never a line of
--                    the song's text (the server refuses it)
-- day                YYYY-MM-DD, by default the take's day
-- cover              none (initials) | logo (the band's logo) | image
--                    (release_covers)
-- audience           aanhang (the band and its aanhang) | scene (everyone
--                    signed in) | public (also without an account, later;
--                    only own work)
-- download           0/1, off by default, only for own work
-- own_work           the take's "eigen werk" tick when it was released; the
--                    server reads the take's tick again on every request
-- replies            on | aanhang | off, for the band's posts (later)
-- take_rev           the take's source revision when released: a re-cut
--                    shows "Bijgewerkt"
-- state              live | withdrawn (by a lid, or because the take left
--                    the band or was deleted)
-- mod_hidden         a moderator hid it (Melden): a 404 for everyone
-- post_id            the announcing post (later)
CREATE TABLE releases (
  id                INTEGER PRIMARY KEY,
  workspace_id      INTEGER REFERENCES workspaces(id) ON DELETE CASCADE,
  account_id        INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
  recording_id      INTEGER REFERENCES recordings(id) ON DELETE SET NULL,
  card_recording_id INTEGER,
  title             TEXT    NOT NULL,
  note              TEXT    NOT NULL DEFAULT '',
  day               TEXT    NOT NULL,
  cover             TEXT    NOT NULL DEFAULT 'none' CHECK (cover IN ('none', 'logo', 'image')),
  audience          TEXT    NOT NULL DEFAULT 'aanhang' CHECK (audience IN ('aanhang', 'scene', 'public')),
  download          INTEGER NOT NULL DEFAULT 0,
  own_work          INTEGER NOT NULL DEFAULT 0,
  replies           TEXT    NOT NULL DEFAULT 'on' CHECK (replies IN ('on', 'aanhang', 'off')),
  take_rev          INTEGER NOT NULL DEFAULT 0,
  state             TEXT    NOT NULL DEFAULT 'live' CHECK (state IN ('live', 'withdrawn')),
  mod_hidden        INTEGER NOT NULL DEFAULT 0,
  post_id           INTEGER,
  created_by        INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at        INTEGER NOT NULL, -- unix ms
  updated_at        INTEGER NOT NULL, -- unix ms
  withdrawn_at      INTEGER,          -- unix ms
  CHECK ((workspace_id IS NULL) <> (account_id IS NULL)),
  CHECK (audience <> 'aanhang' OR workspace_id IS NOT NULL),
  CHECK (download = 0 OR own_work = 1)
);
-- A take has at most one live release.
CREATE UNIQUE INDEX releases_live_take ON releases(recording_id) WHERE state = 'live' AND recording_id IS NOT NULL;
CREATE INDEX releases_ws ON releases(workspace_id, state, day) WHERE workspace_id IS NOT NULL;

-- The cover image: one per release, re-encoded by the server to a square
-- JPEG without metadata.
CREATE TABLE release_covers (
  release_id INTEGER PRIMARY KEY REFERENCES releases(id) ON DELETE CASCADE,
  mime       TEXT    NOT NULL,
  bytes      BLOB    NOT NULL,
  updated_at INTEGER NOT NULL -- unix ms, also the cache version
);

-- The take follows: a take taken out of the band, or deleted, withdraws its
-- release (the server also checks the take on every request).
CREATE TRIGGER releases_take_private AFTER UPDATE OF visibility ON recordings
WHEN NEW.visibility <> 'band' BEGIN
  UPDATE releases SET state = 'withdrawn', withdrawn_at = CAST(unixepoch('subsec') * 1000 AS INTEGER),
    updated_at = CAST(unixepoch('subsec') * 1000 AS INTEGER)
  WHERE recording_id = NEW.id AND state = 'live';
END;
CREATE TRIGGER releases_take_deleted BEFORE DELETE ON recordings BEGIN
  UPDATE releases SET state = 'withdrawn', withdrawn_at = CAST(unixepoch('subsec') * 1000 AS INTEGER),
    updated_at = CAST(unixepoch('subsec') * 1000 AS INTEGER)
  WHERE recording_id = OLD.id AND state = 'live';
END;

-- Melden gains the category auteursrecht (db.go widens reports' CHECK) and
-- the kind release (kinds are not checked in the schema).

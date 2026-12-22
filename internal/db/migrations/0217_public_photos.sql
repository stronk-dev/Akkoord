-- Photos of the night on the public band page (DESIGN §6.6 "Photos of the
-- night", docs/SESSION_PHOTOS.md §3). The one public path for media: its own
-- routes and checks, never mayViewMedia.
--
-- media_public   one photo a lid put on the band page.
--   night        the media item's night key (store.NightKey), kept equal by
--                the triggers below
--   pos          its stable place on the night's page (1..12); the public
--                image URL is /p/{slug}/avond/{key}/{pos}.jpg
--   basis        band: only band people recognisable; known: others too, they
--                agreed; link: others too, asked with a consent link
--   state        on: public | wait: a consent link has not said yes |
--                off: taken down by a member, invaller or the uploader (the
--                lock: only off_by_member puts it back) | none: the link said
--                no or expired
-- public_nights  per night that ever went public: its random page key (never a
--                date or an id), one caption line, a revision for the editor.
-- photo_asks     a consent link: code_hash is the SHA-256 of the code in the
--                link; label is "Voor wie?" (only the band sees it). Opening
--                the link answers nothing; the answer is a form.
-- photo_requests "Sta jij hierop?" (via page) or a consent link that said yes
--                and changed its mind (via link): a notice to the band with
--                the photo. It never changes media_public by itself; a lid
--                decides (weg: taken down, staan: left up). Kept 90 days.
CREATE TABLE media_public (
  media_id      INTEGER PRIMARY KEY REFERENCES media(id) ON DELETE CASCADE,
  workspace_id  INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  night         TEXT    NOT NULL,
  pos           INTEGER NOT NULL,
  basis         TEXT    NOT NULL CHECK (basis IN ('band', 'known', 'link')),
  state         TEXT    NOT NULL CHECK (state IN ('on', 'wait', 'off', 'none')),
  by_member     INTEGER REFERENCES members(id) ON DELETE SET NULL,
  at            INTEGER NOT NULL, -- unix ms
  off_by_member INTEGER REFERENCES members(id) ON DELETE SET NULL,
  off_at        INTEGER
);
CREATE INDEX media_public_night ON media_public(workspace_id, night, pos);

CREATE TABLE public_nights (
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  night        TEXT    NOT NULL,
  key          TEXT    NOT NULL UNIQUE,
  caption      TEXT    NOT NULL DEFAULT '',
  rev          INTEGER NOT NULL DEFAULT 0,
  since        INTEGER NOT NULL, -- unix ms, first public
  PRIMARY KEY (workspace_id, night)
);

CREATE TABLE photo_asks (
  id           INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  night        TEXT    NOT NULL,
  code_hash    TEXT    NOT NULL UNIQUE,
  label        TEXT    NOT NULL DEFAULT '',
  by_member    INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at   INTEGER NOT NULL, -- unix ms
  expires_at   INTEGER NOT NULL, -- unix ms
  answer       TEXT    NOT NULL DEFAULT '' CHECK (answer IN ('', 'yes', 'no')),
  answered_at  INTEGER
);
CREATE INDEX photo_asks_night ON photo_asks(workspace_id, night);

CREATE TABLE photo_ask_items (
  ask_id   INTEGER NOT NULL REFERENCES photo_asks(id) ON DELETE CASCADE,
  media_id INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
  PRIMARY KEY (ask_id, media_id)
);
CREATE INDEX photo_ask_items_media ON photo_ask_items(media_id);

CREATE TABLE photo_requests (
  id           INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  media_id     INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
  via          TEXT    NOT NULL DEFAULT 'page' CHECK (via IN ('page', 'link')),
  message      TEXT    NOT NULL DEFAULT '',
  contact      TEXT    NOT NULL DEFAULT '',
  at           INTEGER NOT NULL, -- unix ms
  told         INTEGER NOT NULL DEFAULT 0, -- 1: this one made the notice (one per photo per 30 days)
  decided      TEXT    NOT NULL DEFAULT '' CHECK (decided IN ('', 'weg', 'staan')),
  decided_by   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  decided_at   INTEGER
);
CREATE INDEX photo_requests_media ON photo_requests(media_id, at);
CREATE INDEX photo_requests_band ON photo_requests(workspace_id, at);

-- The block's own switch in the page editor (on until a lid switches it off).
ALTER TABLE band_pages ADD COLUMN show_photos INTEGER NOT NULL DEFAULT 1;

-- No longer shared with the band: no longer public either.
CREATE TRIGGER media_public_unshared AFTER UPDATE OF shared_at ON media WHEN new.shared_at IS NULL BEGIN
  DELETE FROM media_public WHERE media_id = new.id;
END;

-- A photo moved to another night (or its planner event went, which sets
-- event_id 0): it follows, so the night's page keeps it.
CREATE TRIGGER media_public_night AFTER UPDATE OF day, part, event_id ON media
WHEN old.day != new.day OR old.part != new.part OR old.event_id != new.event_id BEGIN
  UPDATE media_public SET night = 'n' || new.day || '_' || new.part || '_' || new.event_id WHERE media_id = new.id;
END;

-- A deleted planner event: its nights' pages keep their key under event 0.
CREATE TRIGGER public_nights_event_gone AFTER DELETE ON events BEGIN
  UPDATE OR IGNORE public_nights SET night = substr(night, 1, length(night) - length(CAST(old.id AS TEXT))) || '0'
    WHERE workspace_id = old.workspace_id AND night LIKE 'n%\_' || old.id ESCAPE '\';
  UPDATE photo_asks SET night = substr(night, 1, length(night) - length(CAST(old.id AS TEXT))) || '0'
    WHERE workspace_id = old.workspace_id AND night LIKE 'n%\_' || old.id ESCAPE '\';
END;

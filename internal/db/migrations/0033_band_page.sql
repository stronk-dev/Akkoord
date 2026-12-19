-- The band page and the opt-in public band page (docs/SOCIAL.md §6, agent P
-- of the social build, docs/SOCIAL.md §9, DESIGN §6.5), and the Muzikantkaart.

-- The band page's extras next to workspaces.bio and band_profiles (the
-- directory entry): a region from the fixed list (regions.go), genres, links
-- (Spotify, Bandcamp, YouTube, Instagram, website: plain links, never
-- fetched) and the public page: off by default; when on, what it shows. The
-- public slug is fixed the first time the page goes on.
CREATE TABLE band_pages (
  workspace_id INTEGER PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  region       TEXT    NOT NULL DEFAULT '',
  genres_json  TEXT    NOT NULL DEFAULT '[]',
  links_json   TEXT    NOT NULL DEFAULT '{}',
  public_on    INTEGER NOT NULL DEFAULT 0,
  public_slug  TEXT    UNIQUE,
  show_bio     INTEGER NOT NULL DEFAULT 1,
  show_links   INTEGER NOT NULL DEFAULT 1,
  show_logo    INTEGER NOT NULL DEFAULT 1,
  show_gigs    INTEGER NOT NULL DEFAULT 1,
  show_takes   INTEGER NOT NULL DEFAULT 1,
  indexable    INTEGER NOT NULL DEFAULT 0, -- "vindbaar voor zoekmachines"
  public_by    INTEGER REFERENCES members(id) ON DELETE SET NULL,
  public_at    INTEGER,                    -- unix ms
  updated_at   INTEGER NOT NULL            -- unix ms
);

-- Confirmed gigs the band shares: on its band page for signed-in musicians,
-- and when public = 1 also on the public page and its .ics.
CREATE TABLE band_page_gigs (
  event_id     INTEGER PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  public       INTEGER NOT NULL DEFAULT 0,
  marked_by    INTEGER REFERENCES members(id) ON DELETE SET NULL,
  marked_at    INTEGER NOT NULL
);
CREATE INDEX band_page_gigs_ws ON band_page_gigs(workspace_id);

-- Published takes on the band page: pinned (signed-in musicians may play it)
-- and/or Openbaar (the public page), the latter only with own_work ticked
-- ("eigen werk / we mogen dit delen").
CREATE TABLE band_page_takes (
  recording_id INTEGER PRIMARY KEY REFERENCES recordings(id) ON DELETE CASCADE,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  pinned       INTEGER NOT NULL DEFAULT 0,
  public       INTEGER NOT NULL DEFAULT 0,
  own_work     INTEGER NOT NULL DEFAULT 0,
  marked_by    INTEGER REFERENCES members(id) ON DELETE SET NULL,
  marked_at    INTEGER NOT NULL
);
CREATE INDEX band_page_takes_ws ON band_page_takes(workspace_id);

-- A member's own opt-in: show my name (and roles) on the public page.
CREATE TABLE band_page_names (
  member_id    INTEGER PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  at           INTEGER NOT NULL
);

-- The Muzikantkaart: one per account, off by default. Initials of the
-- chosen name, never the account picture; bands_json holds only the bands
-- the person ticked.
CREATE TABLE musician_cards (
  id               INTEGER PRIMARY KEY,
  account_id       INTEGER NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
  shown            INTEGER NOT NULL DEFAULT 0,
  name             TEXT    NOT NULL DEFAULT '',
  instruments_json TEXT    NOT NULL DEFAULT '[]',
  region           TEXT    NOT NULL DEFAULT '',
  genres_json      TEXT    NOT NULL DEFAULT '[]',
  availability     TEXT    NOT NULL DEFAULT '',
  about            TEXT    NOT NULL DEFAULT '',
  bands_json       TEXT    NOT NULL DEFAULT '[]',
  updated_at       INTEGER NOT NULL
);

-- A plan may disallow the public page.
ALTER TABLE plans ADD COLUMN may_public INTEGER NOT NULL DEFAULT 1;

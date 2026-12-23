-- The press kit (E98, leader's decision C29, 22 Dec 2026): one link next to
-- the public band page, /p/{slug}/perskit, for venues and press without an
-- account. Only the band's picks are stored; the parts themselves (bio, group
-- photo and logo, public releases, public replays, the stage plot) are read
-- from the band's current data at each request. Off by default and every part
-- unticked by default: nothing becomes public by default. contact_text is the
-- one typed field (a booking line, at most 300 characters); contact_at says
-- when it was last changed so the page can date it. Provisional number:
-- allocated at integration.
CREATE TABLE band_presskits (
  workspace_id INTEGER PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  kit_on       INTEGER NOT NULL DEFAULT 0 CHECK (kit_on IN (0, 1)),
  show_bio     INTEGER NOT NULL DEFAULT 0 CHECK (show_bio IN (0, 1)),
  show_photos  INTEGER NOT NULL DEFAULT 0 CHECK (show_photos IN (0, 1)),
  show_tracks  INTEGER NOT NULL DEFAULT 0 CHECK (show_tracks IN (0, 1)),
  show_live    INTEGER NOT NULL DEFAULT 0 CHECK (show_live IN (0, 1)),
  show_plot    INTEGER NOT NULL DEFAULT 0 CHECK (show_plot IN (0, 1)),
  show_contact INTEGER NOT NULL DEFAULT 0 CHECK (show_contact IN (0, 1)),
  contact_text TEXT    NOT NULL DEFAULT '',
  contact_at   INTEGER,                   -- unix ms, when contact_text last changed
  updated_by   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  updated_at   INTEGER NOT NULL           -- unix ms
);

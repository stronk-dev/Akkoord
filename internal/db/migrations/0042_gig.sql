-- Gig-band gaps (docs/DESIGN.md §12): the draaiboek of a gig, PDFs attached
-- to a song (bulk import, "overtypen"), and the band's stage plot with input
-- list plus its revocable read-only links for the sound engineer.

-- Draaiboek: load-in, soundcheck, doors, set start, curfew, contact person and
-- phone (band-internal), address, parking, catering and notes, as one JSON
-- object written with the event (same rev).
ALTER TABLE events ADD COLUMN details TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(details));

-- Files attached to a song (PDF charts). Band-only, like the song.
CREATE TABLE song_files (
  id           INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  song_id      INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  name         TEXT    NOT NULL,
  mime         TEXT    NOT NULL,
  size         INTEGER NOT NULL,
  data         BLOB    NOT NULL,
  created_by   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at   INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX song_files_song ON song_files(workspace_id, song_id);

-- One stage plot per band: positions on a grid and the input list.
CREATE TABLE stage_plots (
  workspace_id INTEGER PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  body_json    TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(body_json)),
  rev          INTEGER NOT NULL DEFAULT 1,
  updated_by   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  updated_at   INTEGER NOT NULL DEFAULT (unixepoch())
);

-- Read-only links to the stage plot (no lyrics, no member contacts). Only the
-- hash of the token is stored; ref names a link for revoking.
CREATE TABLE stage_plot_links (
  token_hash   BLOB    PRIMARY KEY,
  ref          TEXT    NOT NULL UNIQUE,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  created_by   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at   INTEGER NOT NULL DEFAULT (unixepoch())
) WITHOUT ROWID;
CREATE INDEX stage_plot_links_workspace ON stage_plot_links(workspace_id);

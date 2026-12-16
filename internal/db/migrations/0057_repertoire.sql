-- Repertoire answers: "kent 9 van de 14" (DESIGN §10.12, docs/DISCOVERY.md
-- §2 item 4, Decision 2, docs/discovery/06 §2.4).
--
-- workspaces.repertoire: Bandinstellingen → "Repertoire-overlap tonen bij
-- invallers en het prikbord", off by default, a lid switches it. On: the
-- band's song titles plus artists may be compared on this server (never
-- lyrics, chords or sheets), and the band sees fractions about others.
-- workspaces.repertoire_at: when the band's snapshot below was last taken
-- (unix s, 0 = never). Switching off deletes the snapshot rows but keeps this
-- time, so switching off and on cannot force a fresh comparison list.
ALTER TABLE workspaces ADD COLUMN repertoire INTEGER NOT NULL DEFAULT 0;
ALTER TABLE workspaces ADD COLUMN repertoire_at INTEGER NOT NULL DEFAULT 0;

-- repertoire_band: a band's repertoire as comparisons see it, a snapshot
-- retaken at most once per RepertoireRefresh (24 hours), so a change to the
-- song list counts only from the next day (the probing limit). One row per
-- song (not a version, not a suggestie). song_key: the normalised
-- "title|artist"; '' for an original (no artist, or the band's own name as
-- artist), which never matches outside the band. active: not archived (the
-- band's "actieve nummers"; archived songs still count as known).
CREATE TABLE repertoire_band (
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  song_id      INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  song_key     TEXT    NOT NULL,
  active       INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (workspace_id, song_id)
) WITHOUT ROWID;
CREATE INDEX repertoire_band_key ON repertoire_band(song_key) WHERE song_key != '';

-- tunebook: a person's own list, "Nummers die ik ken" on Ik → Muzikantkaart.
-- Private: only its owner ever sees it; comparisons use only its keys.
-- Title and artist are both required. song_key: the normalised pair.
CREATE TABLE tunebook (
  id         INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  title      TEXT    NOT NULL,
  artist     TEXT    NOT NULL,
  song_key   TEXT    NOT NULL,
  created_at INTEGER NOT NULL, -- unix s
  UNIQUE (account_id, song_key)
);

-- tunebook_snap: the keys comparisons use for a person's own list, retaken
-- at most once per RepertoireRefresh like a band's. taken_at lives in
-- tunebook_snap_at (kept when the list is emptied).
CREATE TABLE tunebook_snap (
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  song_key   TEXT    NOT NULL,
  PRIMARY KEY (account_id, song_key)
) WITHOUT ROWID;
CREATE TABLE tunebook_snap_at (
  account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  taken_at   INTEGER NOT NULL
);

-- repertoire_lists: which comparison lists a band was answered for (a hash
-- of the sorted song ids: a setlist, or the active songs), so a band gets
-- answers for at most RepertoireListsPerDay different lists in 24 hours
-- (the other probing limit). Only the band's own list, never a result or a
-- person. Rows older than a day are deleted.
CREATE TABLE repertoire_lists (
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  hash         TEXT    NOT NULL,
  at           INTEGER NOT NULL, -- unix s, first answered
  PRIMARY KEY (workspace_id, hash)
) WITHOUT ROWID;

-- Band transitions (docs/DESIGN.md §10.2b, docs/BANDS.md §20): a member
-- leaves (the Overdracht kit), a newcomer learns the set (Leerlijst), the
-- band rests and wakes (Rustend / Wekken), and the band's agreement
-- (Bandafspraken).
--
-- Two CHECK constraints are widened by the migration runner before this file
-- runs (db.go widenChecks; SQLite cannot ALTER a CHECK, and rebuilding
-- members or workspaces would cascade-delete through their foreign keys):
--   members.tier            + 'oud-lid'   a former member: reads nothing current
--                                         except an optional afscheidsmap
--   workspaces.status_reason + 'rustend'  read-only because the band rests

-- A member leaving. Open (done_at NULL) while the leaver chooses per item;
-- done: the member is oud-lid. prev_tier: what they were (Wekken gives it back).
CREATE TABLE departures (
  id           INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  member_id    INTEGER NOT NULL UNIQUE REFERENCES members(id) ON DELETE CASCADE,
  started_by   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  prev_tier    TEXT    NOT NULL DEFAULT 'lid',
  part         TEXT    NOT NULL DEFAULT '',   -- "drums": names their kept parts ("Partij van Sanne (drums)")
  afscheid     INTEGER NOT NULL DEFAULT 0,    -- the band leaves the afscheidsmap open (own recordings and photos)
  takeaway     TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(takeaway)), -- what they took along (download after leaving)
  started_at   INTEGER NOT NULL,              -- unix ms
  done_at      INTEGER                        -- unix ms; NULL = open
);
CREATE INDEX departures_ws ON departures(workspace_id);

-- The leaver's choice per song with their ink layer:
--   keep  stays as a read-only band layer, named after them (band_parts)
--   give  merged into the band's shared layer (layer 0)
--   take  goes with them (takeaway) and leaves the band
-- No row: keep.
CREATE TABLE departure_items (
  departure_id INTEGER NOT NULL REFERENCES departures(id) ON DELETE CASCADE,
  song_id      INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  choice       TEXT    NOT NULL CHECK (choice IN ('keep', 'give', 'take')),
  PRIMARY KEY (departure_id, song_id)
) WITHOUT ROWID;

-- A kept part: the former member's ink layer (ink.layer = member_id) stays,
-- read-only, under this label.
CREATE TABLE band_parts (
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  song_id      INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  member_id    INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  label        TEXT    NOT NULL,
  kept_at      INTEGER NOT NULL, -- unix ms
  PRIMARY KEY (song_id, member_id)
) WITHOUT ROWID;
CREATE INDEX band_parts_ws ON band_parts(workspace_id);

-- A Leerlijst for a newcomer (or an invaller for a gig): songs of the active
-- setlists, ordered by the next gig. Ticks are private; the band sees only
-- "klaar voor de gig: 9 van 14", and only when share = 1. No scores.
CREATE TABLE learn_lists (
  id           INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  member_id    INTEGER NOT NULL UNIQUE REFERENCES members(id) ON DELETE CASCADE,
  made_by      INTEGER REFERENCES members(id) ON DELETE SET NULL,
  event_id     INTEGER REFERENCES events(id) ON DELETE SET NULL, -- the next gig it was made for
  predecessor  INTEGER REFERENCES members(id) ON DELETE SET NULL, -- whose parts to learn from (0: any kept part)
  share        INTEGER NOT NULL DEFAULT 0,
  created_at   INTEGER NOT NULL -- unix ms
);
CREATE TABLE learn_items (
  list_id INTEGER NOT NULL REFERENCES learn_lists(id) ON DELETE CASCADE,
  song_id INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  pos     INTEGER NOT NULL,
  done_at INTEGER, -- unix ms; NULL = not yet
  PRIMARY KEY (list_id, song_id)
) WITHOUT ROWID;

-- Rustend: the band rests (workspaces.status = 'readonly', reason 'rustend').
-- hidden: not in the band directory (unless the band chose otherwise).
CREATE TABLE band_rest (
  workspace_id INTEGER PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  since        INTEGER NOT NULL, -- unix ms
  hidden       INTEGER NOT NULL DEFAULT 1
);
-- The tiers at the moment the band went to rest (Wekken restores them).
CREATE TABLE rest_members (
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  member_id    INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  tier         TEXT    NOT NULL,
  PRIMARY KEY (workspace_id, member_id)
) WITHOUT ROWID;
-- Votes: 'rest' by lids of an active band; 'wake' by former lids of a resting one.
CREATE TABLE rest_votes (
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind         TEXT    NOT NULL CHECK (kind IN ('rest', 'wake')),
  member_id    INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  at           INTEGER NOT NULL, -- unix ms
  PRIMARY KEY (workspace_id, kind, member_id)
) WITHOUT ROWID;
-- The band's history of resting and waking (the Bandkroniek reads it).
CREATE TABLE rest_log (
  id           INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind         TEXT    NOT NULL CHECK (kind IN ('rest', 'wake')),
  names        TEXT    NOT NULL DEFAULT '', -- who decided, frozen
  at           INTEGER NOT NULL -- unix ms
);

-- Bandafspraken: a versioned text per band; a version is accepted by the
-- lids like a proposal (store.ProposalResult over the lids).
CREATE TABLE band_agreements (
  id           INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  version      INTEGER NOT NULL,
  body         TEXT    NOT NULL,
  created_by   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at   INTEGER NOT NULL, -- unix ms
  accepted_at  INTEGER,          -- unix ms; NULL = open or rejected
  UNIQUE (workspace_id, version)
);
CREATE TABLE agreement_votes (
  agreement_id INTEGER NOT NULL REFERENCES band_agreements(id) ON DELETE CASCADE,
  member_id    INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  choice       TEXT    NOT NULL CHECK (choice IN ('ja', 'nee')),
  at           INTEGER NOT NULL, -- unix ms
  PRIMARY KEY (agreement_id, member_id)
) WITHOUT ROWID;

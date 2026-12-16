-- The band pot and shared costs (DESIGN §10.6). A ledger only: no payments,
-- no payment links, no bank numbers. Amounts are euro cents (integers).
-- Member references without a foreign key (holder, to_member, pot_shares)
-- use 0 for the pot itself; merging members moves them (mergeMemberTx).

-- Costs shared between bands: a cost on a planner event (the jam room, a PA,
-- a sound engineer) or a shared rehearsal room's rent for a month. The split
-- is fixed when it is proposed; each band's share is a proposal in its pot.
CREATE TABLE rooms (
  id            INTEGER PRIMARY KEY,
  name          TEXT    NOT NULL,
  rent          INTEGER NOT NULL DEFAULT 0 CHECK (rent >= 0), -- cents a month
  note          TEXT    NOT NULL DEFAULT '',
  created_by_ws INTEGER REFERENCES workspaces(id) ON DELETE SET NULL,
  created_at    INTEGER NOT NULL
);

-- Bands in a room, each with its agreed share (a weight) of the rent.
CREATE TABLE room_bands (
  room_id      INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  share        INTEGER NOT NULL DEFAULT 1 CHECK (share BETWEEN 0 AND 1000),
  joined_by    TEXT    NOT NULL DEFAULT '', -- the lid's name at the time
  joined_at    INTEGER NOT NULL,
  PRIMARY KEY (room_id, workspace_id)
) WITHOUT ROWID;
CREATE INDEX room_bands_ws ON room_bands(workspace_id);

-- Join codes, lid to lid: single use, only the hash is stored.
CREATE TABLE room_codes (
  code_hash    BLOB    PRIMARY KEY,
  room_id      INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, -- the band that made it
  expires_at   INTEGER NOT NULL
) WITHOUT ROWID;

-- The shared booking calendar: a slot per band. Overlaps are allowed and
-- shown as conflicts.
CREATE TABLE room_bookings (
  id           INTEGER PRIMARY KEY,
  room_id      INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  day          TEXT    NOT NULL,
  start        TEXT    NOT NULL, -- HH:MM
  until        TEXT    NOT NULL, -- HH:MM, after start
  note         TEXT    NOT NULL DEFAULT '',
  created_by   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at   INTEGER NOT NULL
);
CREATE INDEX room_bookings_day ON room_bookings(room_id, day);

CREATE TABLE shared_costs (
  id           INTEGER PRIMARY KEY,
  origin_ws    INTEGER REFERENCES workspaces(id) ON DELETE SET NULL, -- the band that proposed it
  event_id     INTEGER REFERENCES events(id) ON DELETE SET NULL,     -- the origin band's event
  room_id      INTEGER REFERENCES rooms(id) ON DELETE CASCADE,       -- or a room's rent ...
  month        TEXT,                                                 -- ... for this YYYY-MM
  day          TEXT    NOT NULL,
  description  TEXT    NOT NULL,
  amount       INTEGER NOT NULL CHECK (amount > 0),
  split        TEXT    NOT NULL CHECK (split IN ('band', 'players', 'shares')),
  created_by   TEXT    NOT NULL DEFAULT '', -- name, for the other bands
  created_at   INTEGER NOT NULL
);
CREATE UNIQUE INDEX shared_costs_rent ON shared_costs(room_id, month) WHERE room_id IS NOT NULL;

CREATE TABLE shared_cost_bands (
  cost_id      INTEGER NOT NULL REFERENCES shared_costs(id) ON DELETE CASCADE,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  players      INTEGER NOT NULL DEFAULT 1 CHECK (players BETWEEN 0 AND 100),
  amount       INTEGER NOT NULL, -- this band's share, cents
  status       TEXT    NOT NULL DEFAULT 'voorstel' CHECK (status IN ('voorstel', 'geaccepteerd', 'afgewezen')),
  decided_by   TEXT    NOT NULL DEFAULT '',
  decided_at   INTEGER,
  PRIMARY KEY (cost_id, workspace_id)
) WITHOUT ROWID;
CREATE INDEX shared_cost_bands_ws ON shared_cost_bands(workspace_id, status);

-- The pot: income (a gage), costs and settlements (verrekend).
CREATE TABLE pot_entries (
  id           INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind         TEXT    NOT NULL CHECK (kind IN ('inkomst', 'kosten', 'verrekend')),
  category     TEXT    NOT NULL DEFAULT '' CHECK (category IN ('', 'gage', 'inkomst', 'oefenruimte', 'gear', 'studio', 'rijden', 'gedeeld', 'overig')),
  day          TEXT    NOT NULL,
  event_id     INTEGER REFERENCES events(id) ON DELETE SET NULL,
  description  TEXT    NOT NULL DEFAULT '',
  amount       INTEGER NOT NULL CHECK (amount > 0),
  holder       INTEGER NOT NULL DEFAULT 0, -- received (inkomst), paid (kosten), paid out (verrekend); 0 = the pot
  to_member    INTEGER NOT NULL DEFAULT 0, -- verrekend: received it; 0 = the pot
  split        TEXT    NOT NULL DEFAULT 'equal' CHECK (split IN ('equal', 'fixed', 'custom')),
  km           INTEGER, -- rijden: km × rate
  rate         INTEGER, -- cents per km
  seats        INTEGER, -- rijden: people in the car (for the record)
  shared_cost_id INTEGER REFERENCES shared_costs(id) ON DELETE SET NULL,
  created_by   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL,
  rev          INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX pot_entries_day ON pot_entries(workspace_id, day);

-- Who shares an entry: weight (custom) and fixed fee (fixed; NULL = none).
CREATE TABLE pot_shares (
  entry_id  INTEGER NOT NULL REFERENCES pot_entries(id) ON DELETE CASCADE,
  member_id INTEGER NOT NULL, -- 0 = the pot
  weight    INTEGER NOT NULL DEFAULT 1 CHECK (weight BETWEEN 0 AND 1000),
  fee       INTEGER CHECK (fee >= 0),
  PRIMARY KEY (entry_id, member_id)
) WITHOUT ROWID;

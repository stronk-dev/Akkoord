-- Datum prikken with one group link (G18). A round is a subset of day parts
-- a lid shares in the band's group app, a deadline and one link that opens
-- the round's grid without sign-in. The answers themselves are ordinary
-- availability rows (kan / misschien / niet, answered_by for someone else's
-- hand); a round only remembers which dates it asked and its link.
CREATE TABLE date_rounds (
  id            INTEGER PRIMARY KEY,
  workspace_id  INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind          TEXT    NOT NULL DEFAULT 'repetitie' CHECK (kind IN ('repetitie', 'optreden')),
  title         TEXT    NOT NULL DEFAULT '',
  start         TEXT    NOT NULL DEFAULT '', -- HH:MM, the usual start
  place         TEXT    NOT NULL DEFAULT '',
  deadline      TEXT    NOT NULL,            -- YYYY-MM-DD, answers through that day
  -- The group link: the hash of the current token (store.roundToken derives
  -- it from the server's link secret, the round id and gen). Nieuwe link
  -- bumps gen, so an older link stops working.
  token_hash    BLOB    UNIQUE,
  gen           INTEGER NOT NULL DEFAULT 1,
  state         TEXT    NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'gekozen', 'gestopt')),
  chosen_event  INTEGER REFERENCES events(id) ON DELETE SET NULL,
  created_by    INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at    INTEGER NOT NULL DEFAULT (unixepoch()),
  closed_at     INTEGER
);
CREATE INDEX date_rounds_ws ON date_rounds(workspace_id, state);

-- The dates a round shares, lettered in order (pos 0 = A).
CREATE TABLE date_round_options (
  id       INTEGER PRIMARY KEY,
  round_id INTEGER NOT NULL REFERENCES date_rounds(id) ON DELETE CASCADE,
  day      TEXT    NOT NULL,
  part     TEXT    NOT NULL CHECK (part IN ('middag', 'avond')),
  pos      INTEGER NOT NULL,
  UNIQUE (round_id, day, part)
);

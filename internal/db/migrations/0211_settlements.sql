-- Verrekenen (DESIGN §10.6): the transfers a lid proposed to bring the
-- band's running balances to zero, and which of them the receiver marked
-- Betaald. A record only: Akkoord moves no money and links no payment
-- service. Amounts are euro cents; member 0 is the pot. Only a betaald row
-- moves a balance; an open row is a proposal that a new Verrekenen replaces.
-- Member columns carry no foreign key (like the pot): merging members moves
-- them (mergeMemberTx).
CREATE TABLE settlements (
  id           INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  from_member  INTEGER NOT NULL,  -- pays; 0 = the pot
  to_member    INTEGER NOT NULL,  -- receives and marks Betaald; 0 = the pot (any lid)
  amount       INTEGER NOT NULL CHECK (amount > 0),
  state        TEXT    NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'betaald')),
  created_by   INTEGER,           -- member: the lid who proposed it
  created_at   INTEGER NOT NULL,  -- unix ms
  paid_by      INTEGER,           -- member who marked it Betaald
  paid_at      INTEGER,
  CHECK (from_member <> to_member)
);
CREATE INDEX settlements_ws ON settlements(workspace_id, state, id);

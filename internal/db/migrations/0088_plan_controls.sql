-- Band-facing plan text, plans a band may ask for, and an optional end of
-- the band's current plan period (unix seconds). No prices or payment
-- state: the operator writes any terms in the description and bills
-- outside Akkoord.
ALTER TABLE plans ADD COLUMN description TEXT NOT NULL DEFAULT '' CHECK(length(description)<=600);
ALTER TABLE plans ADD COLUMN offered INTEGER NOT NULL DEFAULT 1;
ALTER TABLE workspaces ADD COLUMN plan_until INTEGER;

-- A band asks the operator for another plan. One open request per band.
-- The member link is cleared when the member is removed; the name stays.
CREATE TABLE plan_requests (
 id INTEGER PRIMARY KEY,
 workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 member_id INTEGER REFERENCES members(id) ON DELETE SET NULL,
 by_name TEXT NOT NULL,
 plan_key TEXT NOT NULL,
 note TEXT NOT NULL DEFAULT '',
 state TEXT NOT NULL DEFAULT 'open' CHECK(state IN ('open','approved','rejected','withdrawn')),
 decided_by TEXT NOT NULL DEFAULT '',
 decision_note TEXT NOT NULL DEFAULT '',
 decided_at INTEGER,
 created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX plan_requests_open ON plan_requests(workspace_id) WHERE state='open';
CREATE INDEX plan_requests_band ON plan_requests(workspace_id,id);

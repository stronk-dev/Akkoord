-- The mediated evening (first slice). An organiser asks for an evening
-- with live music through a public form; a mediator (an account role an
-- admin grants, separate from admin) asks bands that switched on Boekbaar,
-- composes a proposal and keeps one agreement card per evening. No money
-- moves: amounts are agreed records, the payment status is a text slot.

ALTER TABLE accounts ADD COLUMN mediator_at INTEGER;

-- Boekbaar: a band's wishes for mediated evenings. Off by default. Amounts
-- in cents. own_pa: own sound up to about that many guests (0: none).
CREATE TABLE boekbaar (
 workspace_id INTEGER PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
 active INTEGER NOT NULL DEFAULT 0,
 kinds TEXT NOT NULL DEFAULT '[]',
 region TEXT NOT NULL DEFAULT '',
 wider INTEGER NOT NULL DEFAULT 0,
 for_fun INTEGER NOT NULL DEFAULT 0,
 min_fee INTEGER NOT NULL DEFAULT 0 CHECK(min_fee >= 0),
 own_pa INTEGER NOT NULL DEFAULT 0 CHECK(own_pa >= 0),
 set_length TEXT NOT NULL DEFAULT '' CHECK(length(set_length) <= 40),
 contact_member INTEGER REFERENCES members(id) ON DELETE SET NULL,
 contact_phone TEXT NOT NULL DEFAULT '' CHECK(length(contact_phone) <= 30),
 updated_at INTEGER NOT NULL
);

-- One request from an organiser. The status code is stored hashed; the
-- phone is for the mediator only.
CREATE TABLE evening_requests (
 id INTEGER PRIMARY KEY,
 status_hash BLOB NOT NULL UNIQUE,
 state TEXT NOT NULL DEFAULT 'nieuw' CHECK(state IN ('nieuw','gebeld','voorstel','afspraken','rond','afgezegd','afgewezen')),
 kind TEXT NOT NULL,
 day TEXT NOT NULL,
 start TEXT NOT NULL,
 end_time TEXT NOT NULL,
 recurring INTEGER NOT NULL DEFAULT 0,
 has_place INTEGER NOT NULL DEFAULT 1,
 place TEXT NOT NULL DEFAULT '',
 town TEXT NOT NULL DEFAULT '',
 region TEXT NOT NULL DEFAULT '',
 indoor INTEGER NOT NULL DEFAULT 1,
 guests INTEGER NOT NULL DEFAULT 0,
 present TEXT NOT NULL DEFAULT '[]',
 style TEXT NOT NULL DEFAULT '',
 bands INTEGER NOT NULL DEFAULT 1,
 budget INTEGER NOT NULL DEFAULT 0,
 for_fun INTEGER NOT NULL DEFAULT 0,
 wishes TEXT NOT NULL DEFAULT '',
 name TEXT NOT NULL,
 org TEXT NOT NULL DEFAULT '',
 phone TEXT NOT NULL,
 via TEXT NOT NULL DEFAULT '',
 client TEXT NOT NULL DEFAULT '',
 created_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 called_at INTEGER,
 call_note TEXT NOT NULL DEFAULT '',
 mediator_account INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
 mediator_name TEXT NOT NULL DEFAULT '',
 proposal_at INTEGER,
 proposal_note TEXT NOT NULL DEFAULT '',
 answer TEXT NOT NULL DEFAULT '' CHECK(answer IN ('','goed','anders','niet')),
 answer_note TEXT NOT NULL DEFAULT '',
 answer_at INTEGER,
 buma TEXT NOT NULL DEFAULT 'organisator',
 cancel_terms TEXT NOT NULL DEFAULT 'standaard',
 card_rev INTEGER NOT NULL DEFAULT 0,
 rond_at INTEGER,
 cancelled_at INTEGER,
 replace_needed INTEGER NOT NULL DEFAULT 0,
 decision_note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX evening_requests_state ON evening_requests(state, day);

-- A band asked for a request. No answer by the deadline means no; there is
-- no "no answer" state. role: picked for the proposal or kept as reserve.
-- fee_state: the gage proposal in the band's pot once the card is rond.
CREATE TABLE evening_asks (
 request_id INTEGER NOT NULL REFERENCES evening_requests(id) ON DELETE CASCADE,
 workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 asked_at INTEGER NOT NULL,
 asked_by TEXT NOT NULL DEFAULT '',
 deadline INTEGER NOT NULL,
 fee_low INTEGER NOT NULL DEFAULT 0,
 fee_high INTEGER NOT NULL DEFAULT 0,
 again INTEGER NOT NULL DEFAULT 0,
 answer TEXT NOT NULL DEFAULT '' CHECK(answer IN ('','interesse','nietnu')),
 answer_note TEXT NOT NULL DEFAULT '' CHECK(length(answer_note) <= 200),
 answered_at INTEGER,
 answered_by TEXT NOT NULL DEFAULT '',
 role TEXT NOT NULL DEFAULT '' CHECK(role IN ('','gekozen','reserve')),
 member_id INTEGER REFERENCES members(id) ON DELETE SET NULL,
 event_id INTEGER REFERENCES events(id) ON DELETE SET NULL,
 fee_state TEXT NOT NULL DEFAULT '' CHECK(fee_state IN ('','voorstel','geaccepteerd','afgewezen')),
 fee_amount INTEGER NOT NULL DEFAULT 0,
 fee_by TEXT NOT NULL DEFAULT '',
 PRIMARY KEY(request_id, workspace_id)
);
CREATE INDEX evening_asks_band ON evening_asks(workspace_id, asked_at);
CREATE INDEX evening_asks_event ON evening_asks(event_id) WHERE event_id IS NOT NULL;

-- The agreement card: one line per party. Each party confirms its own
-- line; a change to a line clears that line's confirmation and keeps what
-- changed (old → new) to show.
CREATE TABLE evening_lines (
 id INTEGER PRIMARY KEY,
 request_id INTEGER NOT NULL REFERENCES evening_requests(id) ON DELETE CASCADE,
 position INTEGER NOT NULL DEFAULT 0,
 party TEXT NOT NULL CHECK(party IN ('band','organisator','productie','bemiddeling')),
 workspace_id INTEGER REFERENCES workspaces(id) ON DELETE SET NULL,
 label TEXT NOT NULL DEFAULT '',
 set_start TEXT NOT NULL DEFAULT '',
 set_end TEXT NOT NULL DEFAULT '',
 fee INTEGER NOT NULL DEFAULT 0 CHECK(fee >= 0),
 fee_note TEXT NOT NULL DEFAULT '',
 vat TEXT NOT NULL DEFAULT '',
 included TEXT NOT NULL DEFAULT '',
 fee_form TEXT NOT NULL DEFAULT '',
 pay_status TEXT NOT NULL DEFAULT '',
 confirmed_at INTEGER,
 confirmed_by TEXT NOT NULL DEFAULT '',
 changed TEXT NOT NULL DEFAULT '',
 cancelled_at INTEGER,
 cancel_reason TEXT NOT NULL DEFAULT ''
);
CREATE INDEX evening_lines_request ON evening_lines(request_id, position);

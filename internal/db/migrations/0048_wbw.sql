-- Wie betaalde wat (DESIGN §10.7): who paid what at an event (a rehearsal, a
-- gig, a jam), split among the people who were there, from any band. A
-- ledger only: Akkoord moves no money and links no payment service. Amounts
-- are euro cents. People are members (the hat they were ticked as, "Naam ·
-- Band"); balances add up per account on the server, and never leave it as
-- account ids. Member columns carry no foreign key (like the pot): merging
-- members moves them (mergeMemberTx), a deleted member shows as "oud lid".

-- An expense: paid by one person for a set of people.
--   mode        weights (a weight per person) | exact (an amount per person)
--   event_label the event as it was ("14 dec · Open jam · De Wolven"), kept
--               when the event goes
--   updated_by  set on an edit: the people involved see "aangepast door …"
--   deleted_*   a removal stays as a struck line for the people involved
CREATE TABLE wbw_expenses (
  id          INTEGER PRIMARY KEY,
  event_id    INTEGER REFERENCES events(id) ON DELETE SET NULL,
  event_label TEXT    NOT NULL DEFAULT '',
  day         TEXT    NOT NULL,
  description TEXT    NOT NULL,
  amount      INTEGER NOT NULL CHECK (amount > 0),
  mode        TEXT    NOT NULL DEFAULT 'weights' CHECK (mode IN ('weights', 'exact')),
  payer       INTEGER NOT NULL, -- member
  created_by  INTEGER NOT NULL, -- member
  updated_by  INTEGER,          -- member
  created_at  INTEGER NOT NULL, -- unix ms
  updated_at  INTEGER NOT NULL,
  deleted_by  INTEGER,
  deleted_at  INTEGER,
  rev         INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX wbw_expenses_event ON wbw_expenses(event_id);
CREATE INDEX wbw_expenses_payer ON wbw_expenses(payer);

-- Who shares an expense: a weight in halves (0, 1 = ½, 2 = 1, 4 = 2, 6 = 3)
-- and the amount it came to (cents; fixed when saved).
CREATE TABLE wbw_parts (
  expense_id INTEGER NOT NULL REFERENCES wbw_expenses(id) ON DELETE CASCADE,
  member_id  INTEGER NOT NULL,
  weight     INTEGER NOT NULL DEFAULT 2 CHECK (weight BETWEEN 0 AND 6),
  amount     INTEGER NOT NULL CHECK (amount >= 0),
  PRIMARY KEY (expense_id, member_id)
) WITHOUT ROWID;
CREATE INDEX wbw_parts_member ON wbw_parts(member_id);

-- A Betaling: from_member paid to_member outside the app. Recorded by one
-- side; the other answers klopt / klopt niet. Open and klopt move balances,
-- klopt niet does not (until the recorder fixes or removes it).
CREATE TABLE wbw_payments (
  id          INTEGER PRIMARY KEY,
  from_member INTEGER NOT NULL,
  to_member   INTEGER NOT NULL,
  amount      INTEGER NOT NULL CHECK (amount > 0),
  note        TEXT    NOT NULL DEFAULT '',
  state       TEXT    NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'klopt', 'klopt_niet')),
  created_by  INTEGER NOT NULL, -- member: one of the two
  created_at  INTEGER NOT NULL, -- unix ms
  decided_at  INTEGER,
  deleted_at  INTEGER
);
CREATE INDEX wbw_payments_from ON wbw_payments(from_member);
CREATE INDEX wbw_payments_to ON wbw_payments(to_member);

-- Every create, edit and removal of an expense: who and when.
CREATE TABLE wbw_log (
  id         INTEGER PRIMARY KEY,
  expense_id INTEGER NOT NULL REFERENCES wbw_expenses(id) ON DELETE CASCADE,
  by_member  INTEGER NOT NULL,
  action     TEXT    NOT NULL CHECK (action IN ('aangemaakt', 'aangepast', 'weggehaald')),
  summary    TEXT    NOT NULL DEFAULT '', -- "€ 48,00 · 4 mensen"
  at         INTEGER NOT NULL -- unix ms
);
CREATE INDEX wbw_log_expense ON wbw_log(expense_id, id);

-- The red flag: from how far in the red (cents) a band's members see it.
ALTER TABLE workspaces ADD COLUMN wbw_red INTEGER NOT NULL DEFAULT 3000;

-- Bell notices for Wie betaalde wat (kind wbw), per person like the scene's:
--   what       expense (someone added an expense with you) | payment (someone
--              recorded a Betaling with you) | klopt | klopt_niet (the other
--              side answered your Betaling)
--   band_name  who did it ("Sanne · Koperkapel")
--   day        what it was about ("Pizza na de jam" or "€ 20,00")
CREATE TABLE scene_notices_new (
  id         INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind       TEXT    NOT NULL CHECK (kind IN ('rsvp', 'event', 'request', 'digest', 'wbw')),
  event_id   INTEGER REFERENCES events(id) ON DELETE SET NULL,
  band_name  TEXT    NOT NULL DEFAULT '',
  day        TEXT    NOT NULL DEFAULT '',
  what       TEXT    NOT NULL DEFAULT '',
  count      INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  read_at    INTEGER
);
INSERT INTO scene_notices_new SELECT id, account_id, kind, event_id, band_name, day, what, count, created_at, read_at FROM scene_notices;
DROP TABLE scene_notices;
ALTER TABLE scene_notices_new RENAME TO scene_notices;
CREATE INDEX scene_notices_account ON scene_notices(account_id, id);

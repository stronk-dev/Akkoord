-- Invaller zoeken, the invallerlijst and the jam-oproep (DESIGN §10.11,
-- docs/DISCOVERY.md §2 items 3 and 7, Decision 1).
--
-- invaller_optin: a person is on the invallerlijst (Ik → Muzikantkaart),
-- off by default. Their region is the one on their Muzikantkaart (the one
-- region list). last_minute: "Ook last-minute (binnen 48 uur)".
-- member_id: the profile people see ("Naam · instrument") and that a
-- 1-on-1 opens with; the store falls back to another of their bands when it
-- is gone. Nobody marked jonger dan 16 can switch it on.
CREATE TABLE invaller_optin (
  account_id  INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  member_id   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  last_minute INTEGER NOT NULL DEFAULT 0,
  updated_at  INTEGER NOT NULL -- unix ms
);

-- One switch per instrument ("Beschikbaar als invaller: bas"), from the
-- prikbord's instrument list.
CREATE TABLE invaller_instruments (
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  instrument TEXT    NOT NULL,
  PRIMARY KEY (account_id, instrument)
) WITHOUT ROWID;
CREATE INDEX invaller_instruments_inst ON invaller_instruments(instrument);

-- invaller_requests: a band asks for one instrument on one planner event
-- (kind invaller: a bevestigd gig or rehearsal, today or later) or the host
-- of an open jam calls for one (kind jam). The row keeps no person: it is
-- what the limits count (distinct dates per band per week, one last-minute
-- request per band per week, one jam call per instrument per event).
-- day/part: the event's when it was asked; if the event moves or is
-- cancelled the request closes. last_minute: asked within 48 hours of the
-- start, so only people with last_minute were asked.
-- state: open | found (someone was picked) | closed (withdrawn, moved,
-- cancelled or past).
CREATE TABLE invaller_requests (
  id           INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  event_id     INTEGER REFERENCES events(id) ON DELETE SET NULL,
  kind         TEXT    NOT NULL CHECK (kind IN ('invaller', 'jam')),
  instrument   TEXT    NOT NULL,
  region       TEXT    NOT NULL,
  day          TEXT    NOT NULL,
  part         TEXT    NOT NULL,
  last_minute  INTEGER NOT NULL DEFAULT 0,
  note         TEXT    NOT NULL DEFAULT '',
  asked_by     INTEGER REFERENCES members(id) ON DELETE SET NULL,
  state        TEXT    NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'found', 'closed')),
  created_at   INTEGER NOT NULL, -- unix ms
  closed_at    INTEGER
);
CREATE INDEX invaller_requests_ws ON invaller_requests(workspace_id, created_at);
CREATE INDEX invaller_requests_event ON invaller_requests(event_id);

-- invaller_asks: who was asked, and their answer ('' = none yet: silence
-- is no). Being on this list says the person was free that day part, so
-- it lives only as long as the request: when it closes, every row but the
-- picked one goes; after the day, all of them. The band only ever sees
-- rows with answer kan.
CREATE TABLE invaller_asks (
  id          INTEGER PRIMARY KEY,
  request_id  INTEGER NOT NULL REFERENCES invaller_requests(id) ON DELETE CASCADE,
  account_id  INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  answer      TEXT    NOT NULL DEFAULT '' CHECK (answer IN ('', 'kan', 'niet')),
  answered_at INTEGER,
  picked      INTEGER NOT NULL DEFAULT 0,
  picked_by   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  conv_id     INTEGER REFERENCES conversations(id) ON DELETE SET NULL,
  space_id    INTEGER REFERENCES spaces(id) ON DELETE SET NULL,
  UNIQUE (request_id, account_id)
);
CREATE INDEX invaller_asks_account ON invaller_asks(account_id);

-- Bell notices: kind inval (request_id: the request; what "ask:bas"):
--   ask        a band asks you (push: requests)
--   lastminute the same, within 48 hours (Invallerlijn vanavond)
--   jam        a jam host calls for your instrument
--   kan        to the asker: someone can (band_name "Naam · instrument")
--   picked     the band picked you
--   found      someone else was picked: "Er is al iemand gevonden, dank je"
--   closed     the band no longer needs anyone
-- Keeps everything 0053 had (about_account, post_id).
CREATE TABLE scene_notices_new (
  id            INTEGER PRIMARY KEY,
  account_id    INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind          TEXT    NOT NULL CHECK (kind IN ('rsvp', 'event', 'request', 'digest', 'wbw', 'prikbord', 'samen', 'inval')),
  event_id      INTEGER REFERENCES events(id) ON DELETE SET NULL,
  post_id       INTEGER REFERENCES prikbord_posts(id) ON DELETE SET NULL,
  band_name     TEXT    NOT NULL DEFAULT '',
  day           TEXT    NOT NULL DEFAULT '',
  what          TEXT    NOT NULL DEFAULT '',
  count         INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL,
  read_at       INTEGER,
  about_account INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
  request_id    INTEGER REFERENCES invaller_requests(id) ON DELETE SET NULL
);
INSERT INTO scene_notices_new(id, account_id, kind, event_id, post_id, band_name, day, what, count, created_at, read_at, about_account)
  SELECT id, account_id, kind, event_id, post_id, band_name, day, what, count, created_at, read_at, about_account FROM scene_notices;
DROP TABLE scene_notices;
ALTER TABLE scene_notices_new RENAME TO scene_notices;
CREATE INDEX scene_notices_account ON scene_notices(account_id, id);

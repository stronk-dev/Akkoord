-- Social events and open jams (docs/social/BUILD.md agent E, docs/DESIGN.md §7.0.2).
-- Self-contained: depends on nothing of 0032/0033/0035.
--
-- social_events  the scene side of a planner event (one row, or none = band only).
--   visibility   band     the band (its aanhang still sees gigs, as before)
--                aanhang  also the band's aanhang, for any kind
--                hub      every signed-in musician and aanhang on the server;
--                         only while the event is bevestigd (enforced on save
--                         and on every read)
--   hub_kind     gig | jam | open (open repetitie)
--   region       coarse place ("Utrecht"), shown to everyone who sees the event
--   address      the exact place, only to the host band and accepted participants
--   blurb        a short public text (the planner note stays internal)
--   approval     the host approves every RSVP / signup
--   guest_cap    places for publiek (0 = no cap), then a waitlist
--   play_cap     places for meespelen at an open repetitie (0 = no cap)
--   rules        house rules; ticked once when signing up to play
--   share_lyrics "tekst delen met deelnemers": the host's own originals in the
--                pool show their words to accepted participants during the jam window
--   votes_locked the host closed the voting
CREATE TABLE social_events (
  event_id     INTEGER PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  visibility   TEXT    NOT NULL DEFAULT 'band' CHECK (visibility IN ('band', 'aanhang', 'hub')),
  hub_kind     TEXT    NOT NULL DEFAULT 'gig' CHECK (hub_kind IN ('gig', 'jam', 'open')),
  region       TEXT    NOT NULL DEFAULT '',
  address      TEXT    NOT NULL DEFAULT '',
  blurb        TEXT    NOT NULL DEFAULT '',
  approval     INTEGER NOT NULL DEFAULT 0,
  guest_cap    INTEGER NOT NULL DEFAULT 0,
  play_cap     INTEGER NOT NULL DEFAULT 0,
  rules        TEXT    NOT NULL DEFAULT '',
  share_lyrics INTEGER NOT NULL DEFAULT 0,
  votes_locked INTEGER NOT NULL DEFAULT 0,
  created_at   INTEGER NOT NULL, -- unix ms: first shared beyond the band (the digest)
  updated_at   INTEGER NOT NULL
);
CREATE INDEX social_events_vis ON social_events(visibility, workspace_id);

-- One answer per person (account) per event, made as one of their band
-- profiles (member_id: shown as "Naam · Band").
--   category   meespelen (a lid/invaller profile) | publiek (anyone, aanhang labelled)
--   instrument jam signups: the instrument (lowercase), else ''
--   status     going | waitlist | pending (waits for the host) | removed (by the host: stays, so no re-signup)
--   show_name  "Laat mijn naam zien" in Wie komt er
CREATE TABLE event_rsvps (
  id         INTEGER PRIMARY KEY,
  event_id   INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  member_id  INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  category   TEXT    NOT NULL CHECK (category IN ('meespelen', 'publiek')),
  instrument TEXT    NOT NULL DEFAULT '',
  status     TEXT    NOT NULL CHECK (status IN ('going', 'waitlist', 'pending', 'removed')),
  show_name  INTEGER NOT NULL DEFAULT 0,
  note       TEXT    NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL, -- unix ms: the queue order
  updated_at INTEGER NOT NULL,
  UNIQUE (event_id, account_id)
);
CREATE INDEX event_rsvps_account ON event_rsvps(account_id);

-- Open jam: places per instrument.
CREATE TABLE jam_instruments (
  event_id   INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  instrument TEXT    NOT NULL,
  cap        INTEGER NOT NULL DEFAULT 0, -- 0 = no cap
  PRIMARY KEY (event_id, instrument)
) WITHOUT ROWID;

-- Open jam: the song pool. A song of the host band (added by the host), or a
-- suggestion by a participant: a song of their own band (crosses as scat) or
-- just a title. added = in the pool (host songs at once; suggestions once the
-- host takes them). original = the host marked it their own song (lyrics may
-- be shared with participants when the event's share_lyrics is on). seed:
-- random, server-only (the scat seed).
CREATE TABLE jam_pool (
  id           INTEGER PRIMARY KEY,
  event_id     INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  workspace_id INTEGER REFERENCES workspaces(id) ON DELETE CASCADE,
  song_id      INTEGER REFERENCES songs(id) ON DELETE CASCADE,
  title        TEXT    NOT NULL,
  suggested_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
  added        INTEGER NOT NULL DEFAULT 0,
  original     INTEGER NOT NULL DEFAULT 0,
  seed         TEXT    NOT NULL,
  created_at   INTEGER NOT NULL
);
CREATE INDEX jam_pool_event ON jam_pool(event_id);

-- Open jam: at most 3 votes per person per jam.
CREATE TABLE jam_votes (
  event_id   INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  pool_id    INTEGER NOT NULL REFERENCES jam_pool(id) ON DELETE CASCADE,
  PRIMARY KEY (event_id, account_id, pool_id)
) WITHOUT ROWID;

-- After the jam: the host band's takes of the night, for participants.
CREATE TABLE event_takes (
  event_id     INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  recording_id INTEGER NOT NULL REFERENCES recordings(id) ON DELETE CASCADE,
  added_at     INTEGER NOT NULL,
  PRIMARY KEY (event_id, recording_id)
) WITHOUT ROWID;

-- "Volgen": a person follows a band. Private to the person; no counts anywhere.
CREATE TABLE band_follows (
  account_id   INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  created_at   INTEGER NOT NULL,
  PRIMARY KEY (account_id, workspace_id)
) WITHOUT ROWID;

-- Scene notices, per person (kept apart from notices so the other social
-- migrations need not rebuild that table; listed with it, ids negated).
--   kind  rsvp    your RSVP or signup changed (what: going | waitlist | pending | removed)
--         event   an event you RSVP'd to moved or was cancelled (what: moved | cancelled)
--         request someone asks to join your band's event (host approval)
--         digest  "Deze week in de scene": new events of followed bands (count)
CREATE TABLE scene_notices (
  id         INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind       TEXT    NOT NULL CHECK (kind IN ('rsvp', 'event', 'request', 'digest')),
  event_id   INTEGER REFERENCES events(id) ON DELETE SET NULL, -- NULL: deleted since (band_name and day still say which)
  band_name  TEXT    NOT NULL DEFAULT '',
  day        TEXT    NOT NULL DEFAULT '',
  what       TEXT    NOT NULL DEFAULT '',
  count      INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, -- unix ms
  read_at    INTEGER
);
CREATE INDEX scene_notices_account ON scene_notices(account_id, id);

-- When a person's last weekly digest was made (unix ms).
CREATE TABLE scene_digests (
  account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  last_at    INTEGER NOT NULL
);

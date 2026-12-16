-- Browser notifications (DESIGN §10.8): Web Push subscriptions per person
-- and device, the push watermark per person, and two new band notice kinds.
--
-- push_subscriptions: one browser's subscription. session_hash ties it to the
-- device's session, so signing out (or Mijn apparaten → afmelden, or deleting
-- the account) removes it. endpoint, p256dh and auth come from the browser's
-- PushSubscription; kinds is the device's choice (comma list of talk,
-- requests, events, wbw). device is the session's coarse label.
CREATE TABLE push_subscriptions (
  id           INTEGER PRIMARY KEY,
  account_id   INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  session_hash BLOB    NOT NULL REFERENCES sessions(token_hash) ON DELETE CASCADE,
  endpoint     TEXT    NOT NULL UNIQUE,
  p256dh       BLOB    NOT NULL,
  auth         BLOB    NOT NULL,
  kinds        TEXT    NOT NULL DEFAULT '',
  device       TEXT    NOT NULL DEFAULT '',
  created_at   INTEGER NOT NULL, -- unix ms
  last_ok_at   INTEGER,          -- unix ms: the push service last accepted a message
  fails        INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX push_subscriptions_account ON push_subscriptions(account_id);
CREATE INDEX push_subscriptions_session ON push_subscriptions(session_hash);

-- The newest notice (band and scene) already considered for push, per person.
CREATE TABLE push_marks (
  account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  band_mark  INTEGER NOT NULL DEFAULT 0,
  scene_mark INTEGER NOT NULL DEFAULT 0
);

-- notices: kinds dm (a message in a two-person private conversation) and
-- event (a planned gig or rehearsal of the band was moved or cancelled),
-- with the event, its day and what happened.
CREATE TABLE notices_new (
  id              INTEGER PRIMARY KEY,
  member_id       INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  kind            TEXT    NOT NULL CHECK (kind IN ('mention', 'reply', 'share', 'connect', 'space', 'takes', 'comment', 'approval', 'dm', 'event')),
  conversation_id INTEGER REFERENCES conversations(id) ON DELETE CASCADE,
  message_id      INTEGER REFERENCES messages(id) ON DELETE CASCADE,
  connection_id   INTEGER REFERENCES band_connections(id) ON DELETE CASCADE,
  space_id        INTEGER REFERENCES spaces(id) ON DELETE CASCADE,
  batch_id        INTEGER REFERENCES publish_batches(id) ON DELETE CASCADE,
  recording_id    INTEGER REFERENCES recordings(id) ON DELETE CASCADE,
  tier_request_id INTEGER REFERENCES tier_requests(id) ON DELETE CASCADE,
  event_id        INTEGER REFERENCES events(id) ON DELETE SET NULL,
  day             TEXT    NOT NULL DEFAULT '',
  what            TEXT    NOT NULL DEFAULT '',
  by_member       INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at      INTEGER NOT NULL, -- unix ms
  read_at         INTEGER
);
INSERT INTO notices_new(id, member_id, kind, conversation_id, message_id, connection_id, space_id, batch_id, recording_id, tier_request_id, by_member, created_at, read_at)
  SELECT id, member_id, kind, conversation_id, message_id, connection_id, space_id, batch_id, recording_id, tier_request_id, by_member, created_at, read_at FROM notices;
DROP TABLE notices;
ALTER TABLE notices_new RENAME TO notices;
CREATE INDEX notices_member ON notices(member_id, id);

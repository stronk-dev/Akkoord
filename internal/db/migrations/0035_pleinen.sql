-- Pleinen (docs/SOCIAL.md §6, docs/social/01 §2.1, 04 §2–5): signed-in
-- channels for the scene, by region, genre, instrument or topic. Admins seed
-- them in /beheer; a band (a lid) proposes one and an admin approves it.
--
-- A plein reuses the conversation model (DESIGN §10): its messages are one
-- conversation of scope 'space' in a spaces row of its own that no band is in
-- (space_bands stays empty), so no band's space endpoints ever reach it. The
-- store reads such a conversation as scope "plein" and applies the plein's
-- audience (CanSeeConversation):
--   muzikanten  lid and invaller of any band read and write; aanhang never sees it
--   iedereen    aanhang read and write too
-- wacht sees nothing. The conversations CHECKs stay as they are (no rebuild).
CREATE TABLE pleinen (
  id           INTEGER PRIMARY KEY,
  space_id     INTEGER NOT NULL UNIQUE REFERENCES spaces(id) ON DELETE CASCADE,
  title        TEXT    NOT NULL,
  kind         TEXT    NOT NULL CHECK (kind IN ('regio', 'genre', 'instrument', 'onderwerp')),
  region       TEXT    NOT NULL DEFAULT '', -- kind regio: one of the fixed list (server/pleinen.go)
  about        TEXT    NOT NULL DEFAULT '',
  audience     TEXT    NOT NULL DEFAULT 'muzikanten' CHECK (audience IN ('muzikanten', 'iedereen')),
  -- voorgesteld: a band's proposal waiting for an admin; open; afgewezen; gesloten (read-only)
  state        TEXT    NOT NULL DEFAULT 'open' CHECK (state IN ('voorgesteld', 'open', 'afgewezen', 'gesloten')),
  owner_ws     INTEGER REFERENCES workspaces(id) ON DELETE SET NULL, -- the band that runs it
  slow_secs    INTEGER NOT NULL DEFAULT 0, -- slow mode, set by its moderators
  proposed_by  INTEGER REFERENCES members(id) ON DELETE SET NULL,
  note         TEXT    NOT NULL DEFAULT '', -- the admin's note on a decision
  home         TEXT,                         -- federation (04 §3): NULL = this server
  created_at   INTEGER NOT NULL, -- unix ms
  decided_at   INTEGER,
  decided_by   INTEGER REFERENCES accounts(id) ON DELETE SET NULL
);
CREATE INDEX pleinen_state ON pleinen(state);

-- 1–3 moderators per plein: members of the owner band.
CREATE TABLE plein_moderators (
  plein_id  INTEGER NOT NULL REFERENCES pleinen(id) ON DELETE CASCADE,
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  PRIMARY KEY (plein_id, member_id)
) WITHOUT ROWID;

-- Joining is explicit and per person (account): it switches the unread dot
-- and the weekly digest on for that plein. Nobody sees who joined.
CREATE TABLE plein_joins (
  plein_id   INTEGER NOT NULL REFERENCES pleinen(id) ON DELETE CASCADE,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  joined_at  INTEGER NOT NULL,
  PRIMARY KEY (plein_id, account_id)
) WITHOUT ROWID;
CREATE INDEX plein_joins_account ON plein_joins(account_id);

-- Every moderation step and setting change, with a snapshot of what was hidden.
CREATE TABLE plein_log (
  id            INTEGER PRIMARY KEY,
  plein_id      INTEGER NOT NULL REFERENCES pleinen(id) ON DELETE CASCADE,
  at            INTEGER NOT NULL, -- unix ms
  actor_account INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  actor_name    TEXT    NOT NULL DEFAULT '',
  action        TEXT    NOT NULL,
  message_id    INTEGER REFERENCES messages(id) ON DELETE SET NULL,
  reason        TEXT    NOT NULL DEFAULT '',
  snapshot      TEXT    NOT NULL DEFAULT ''
);
CREATE INDEX plein_log_plein ON plein_log(plein_id, id);

-- Quiet hours and the weekly digest, per person. Quiet hours are on by
-- default (23:00–09:00 in the person's time zone, tz_min east of UTC).
CREATE TABLE plein_prefs (
  account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  quiet      INTEGER NOT NULL DEFAULT 1,
  quiet_from INTEGER NOT NULL DEFAULT 23,
  quiet_to   INTEGER NOT NULL DEFAULT 9,
  tz_min     INTEGER NOT NULL DEFAULT 60,
  digest     INTEGER NOT NULL DEFAULT 0
);

-- A notice (mention, reply) from a plein that arrived in quiet hours: held,
-- and delivered into notices once release_at has passed.
CREATE TABLE plein_held (
  id              INTEGER PRIMARY KEY,
  member_id       INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  kind            TEXT    NOT NULL,
  conversation_id INTEGER REFERENCES conversations(id) ON DELETE CASCADE,
  message_id      INTEGER REFERENCES messages(id) ON DELETE CASCADE,
  by_member       INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at      INTEGER NOT NULL,
  release_at      INTEGER NOT NULL
);
CREATE INDEX plein_held_release ON plein_held(release_at);

-- Takes a band put "in de hub": the only recordings a plein card may carry.
CREATE TABLE hub_takes (
  recording_id INTEGER PRIMARY KEY REFERENCES recordings(id) ON DELETE CASCADE,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  by_member    INTEGER REFERENCES members(id) ON DELETE SET NULL,
  at           INTEGER NOT NULL
);

-- A plein message: posted "als band" (lid only), or hidden by a moderator
-- (the author sees the reason; others see that it was hidden).
ALTER TABLE messages ADD COLUMN as_band INTEGER NOT NULL DEFAULT 0;
ALTER TABLE messages ADD COLUMN hidden_at INTEGER;
ALTER TABLE messages ADD COLUMN hidden_reason TEXT NOT NULL DEFAULT '';

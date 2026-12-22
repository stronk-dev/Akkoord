-- Walk-ins on a jam's night list (DESIGN §7.0.3): someone who walked in
-- without signing up, put on the list by the host with a name and an
-- instrument, so the rotation counts them. Only the night's hosts see the
-- rows; they go with the night, or WalkInKeepDays after it (store/walkins.go).
-- invite_id: the musician invite the host made for this walk-in ("Nodig uit
-- voor de volgende keer"), on the host's own invite quota.
CREATE TABLE event_walkins (
  id          INTEGER PRIMARY KEY,
  event_id    INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  name        TEXT    NOT NULL,
  instrument  TEXT    NOT NULL DEFAULT '',
  added_by    INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  created_at  INTEGER NOT NULL,
  invite_id   INTEGER REFERENCES account_invites(id) ON DELETE SET NULL
);
CREATE INDEX event_walkins_event ON event_walkins(event_id, created_at);
CREATE INDEX event_walkins_invite ON event_walkins(invite_id) WHERE invite_id IS NOT NULL;

-- A musician invite made from a night: the night it came from, so the
-- account it makes lands on the night's series (its next date).
ALTER TABLE account_invites ADD COLUMN event_id INTEGER REFERENCES events(id) ON DELETE SET NULL;

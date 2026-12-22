-- The kladblok of an evening (docs/DESIGN.md §10.17, UX §4kb): loose typed
-- lines per night, not tied to a song or a section. A night is the key of
-- Agenda → Geweest (store.NightKey): a day, its part and the appointment, or
-- no appointment (event_id NULL, part '') for a loose evening such as a jam
-- outside the agenda. LinkNight moves a loose evening's lines onto the
-- appointment made from it.
--
-- scope 'me': only the author ever sees the line (nobody else learns it
-- exists, not even an admin in the app). scope 'band': the band's lid and
-- invaller tier; never aanhang, a share link, a brief or a public page.
-- Lines never make a notice, a push or a mail.
--
-- taken_at: when the line was typed on the device (a line typed offline is
-- sent later from the device's queue). client: the device's random id for
-- the line, so a resent queue entry is stored once.
CREATE TABLE pad_lines (
  id             INTEGER PRIMARY KEY,
  workspace_id   INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  day            TEXT    NOT NULL,
  part           TEXT    NOT NULL DEFAULT '' CHECK (part IN ('', 'middag', 'avond')),
  event_id       INTEGER REFERENCES events(id) ON DELETE SET NULL,
  author_id      INTEGER REFERENCES members(id) ON DELETE SET NULL,
  author_account INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  author_label   TEXT    NOT NULL DEFAULT '',
  scope          TEXT    NOT NULL CHECK (scope IN ('me', 'band')),
  body           TEXT    NOT NULL,
  client         TEXT    NOT NULL DEFAULT '',
  taken_at       INTEGER NOT NULL, -- unix ms, the device's clock when typed
  created_at     INTEGER NOT NULL, -- unix ms
  edited_at      INTEGER,          -- unix ms
  CHECK (length(body) BETWEEN 1 AND 2000)
);
CREATE INDEX pad_lines_night ON pad_lines(workspace_id, day, part, event_id);
CREATE INDEX pad_lines_author ON pad_lines(author_id);
CREATE UNIQUE INDEX pad_lines_client ON pad_lines(author_id, client) WHERE client != '';

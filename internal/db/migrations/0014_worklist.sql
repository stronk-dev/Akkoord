-- Oefenen without scheduling: a plain personal work list ("werklijst") per
-- member. An item is a song or a song section ('' = the whole song) with an
-- optional note; done_at set = ticked off ("Klaar"). pos is the member's own
-- order among open items. Private to the member, like practice_log.
CREATE TABLE work_items (
  id           INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  member_id    INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  song_id      INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  section      TEXT    NOT NULL DEFAULT '',
  note         TEXT    NOT NULL DEFAULT '',
  pos          INTEGER NOT NULL DEFAULT 0,
  created_at   INTEGER NOT NULL, -- unix seconds
  done_at      INTEGER           -- unix seconds; NULL = open
);
CREATE INDEX work_items_member ON work_items(member_id, done_at);

-- The SM-2 schedule goes. What it flagged as hard (last rating opnieuw or
-- moeilijk) carries over as open work items.
INSERT INTO work_items(workspace_id, member_id, song_id, section, pos, created_at)
  SELECT workspace_id, member_id, song_id, section, row_number() OVER (PARTITION BY member_id ORDER BY due), last_at
  FROM practice_items WHERE last_rating <= 2;
DROP TABLE practice_items;
-- practice_log keeps the chord-change drill scores; ratings are no longer used.
DELETE FROM practice_log WHERE kind = 'rating';

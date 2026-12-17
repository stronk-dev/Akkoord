-- Immutable exception snapshots, independent from lyric revisions.
-- NULL setlist/event/version = inherit a wider scope. A set's NULL version
-- follows the band version, while a pinned item keeps its own substitutions.
CREATE TABLE song_role_revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  song_id INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  version_id INTEGER REFERENCES songs(id) ON DELETE CASCADE,
  setlist_id INTEGER REFERENCES setlists(id) ON DELETE CASCADE,
  event_id INTEGER REFERENCES events(id) ON DELETE CASCADE,
  author_id INTEGER REFERENCES members(id) ON DELETE SET NULL,
  base TEXT NOT NULL,
  part_key TEXT NOT NULL,
  body TEXT NOT NULL CHECK(json_valid(body)),
  retired INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT(unixepoch())
);
CREATE INDEX song_role_target ON song_role_revisions(workspace_id,song_id,version_id,setlist_id,event_id,retired,id);

-- A removed item cannot silently restore a substitute if added back later.
CREATE TRIGGER song_role_set AFTER UPDATE OF body_json ON setlists BEGIN
  UPDATE song_role_revisions SET retired=1 WHERE setlist_id=NEW.id AND retired=0
  AND NOT EXISTS (SELECT 1 FROM json_each(NEW.body_json,'$.items')
    WHERE value->>'song'=song_id AND coalesce(value->>'version',0)=coalesce(version_id,0));
END;
CREATE TRIGGER song_role_event AFTER UPDATE OF setlist_id ON events WHEN NEW.setlist_id IS NOT OLD.setlist_id BEGIN
  UPDATE song_role_revisions SET retired=1 WHERE event_id=NEW.id AND retired=0;
END;
CREATE TRIGGER song_role_agenda AFTER UPDATE OF body_json ON agendas BEGIN
  UPDATE song_role_revisions SET retired=1 WHERE event_id=NEW.event_id AND setlist_id IS NULL AND retired=0
  AND NOT EXISTS (SELECT 1 FROM json_each(NEW.body_json,'$.items') WHERE value->>'song'=song_id);
END;

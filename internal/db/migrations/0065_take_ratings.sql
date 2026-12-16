-- A published excerpt and its chapter must keep the same identity even
-- after the original is removed (source_id becomes NULL and IDs may be
-- reused). This random salt never leaves the server.
ALTER TABLE recordings ADD COLUMN judge_origin TEXT NOT NULL DEFAULT '';
UPDATE recordings SET judge_origin = hex(randomblob(16));
UPDATE recordings AS t SET judge_origin = (SELECT s.judge_origin FROM recordings s WHERE s.id = t.source_id)
  WHERE t.source_id IS NOT NULL AND t.source_rev > 0;
CREATE INDEX recordings_judge ON recordings(workspace_id, judge_origin);
CREATE TRIGGER recording_judge_origin AFTER INSERT ON recordings BEGIN
  UPDATE recordings SET judge_origin = coalesce(
    (SELECT judge_origin FROM recordings WHERE workspace_id = NEW.workspace_id
      AND id = NEW.source_id AND NEW.source_rev > 0), hex(randomblob(16)))
    WHERE id = NEW.id;
END;

-- Each save appends a full snapshot. A cleared vote still has a revision.
CREATE TABLE take_ratings (
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  origin       TEXT NOT NULL,
  take_key     TEXT NOT NULL,
  member_id    INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  rev          INTEGER NOT NULL,
  rating       INTEGER NOT NULL CHECK (rating BETWEEN 0 AND 3),
  note         TEXT NOT NULL,
  propose      INTEGER NOT NULL,
  created_at   INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, take_key, member_id, rev)
) WITHOUT ROWID;
CREATE INDEX take_ratings_origin ON take_ratings(workspace_id, origin);
CREATE TRIGGER recording_judge_cleanup AFTER DELETE ON recordings
WHEN NOT EXISTS (SELECT 1 FROM recordings WHERE workspace_id = OLD.workspace_id AND judge_origin = OLD.judge_origin)
BEGIN
  DELETE FROM take_ratings WHERE workspace_id = OLD.workspace_id AND origin = OLD.judge_origin;
END;

CREATE TABLE judge_progress (
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  night     TEXT NOT NULL,
  take_key  TEXT NOT NULL,
  PRIMARY KEY (member_id, night)
) WITHOUT ROWID;

-- Legacy choices meant the first chapter of that song.
ALTER TABLE song_refs ADD COLUMN chapter TEXT NOT NULL DEFAULT '';
UPDATE song_refs AS x SET chapter = coalesce((SELECT json_extract(j.value,'$.id')
  FROM recordings r, json_each(r.chapters_json) j
  WHERE r.id = x.recording_id AND json_extract(j.value,'$.song') = x.song_id LIMIT 1), '');

-- One in-app judge invitation per night and member. Re-check availability
-- and compute the number of visible takes each time the bell is opened.
CREATE TABLE notices_new (
  id              INTEGER PRIMARY KEY,
  member_id       INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  kind            TEXT    NOT NULL CHECK (kind IN ('mention', 'reply', 'share', 'connect', 'space', 'takes', 'comment', 'approval', 'dm', 'event', 'judge')),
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
INSERT INTO notices_new SELECT * FROM notices;
DROP TABLE notices;
ALTER TABLE notices_new RENAME TO notices;
CREATE INDEX notices_member ON notices(member_id, id);
CREATE UNIQUE INDEX notices_judge ON notices(member_id, what) WHERE kind = 'judge';

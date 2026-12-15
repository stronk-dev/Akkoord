-- Takes for the band (docs/TAKES.md): a publish batch ("sessie"), the
-- band's reference take per song, and notices about takes.
--
-- publish_batches  one per source recording: every take published from it
--                  joins its batch, so one publish is one notice and one
--                  digest card, and publishing more songs later adds to it.
--                  source_id is never sent to clients (the source may be a
--                  private round); a batch says only what its takes already
--                  carry (day, event, setlist, uploader) plus the uploader's
--                  text. Deleting the source only severs the link.
--   text           the uploader's line for the band ("Lekker strak vandaag")
--   post           post a digest card in Algemeen when it is announced
--   announced_at   when the band was told (the first take was shared)
--   message_id     the digest message, when posted
-- recordings.batch_id  the take's batch.
-- song_refs        the band's reference take of a song: an explicit pick by
--                  any lid, with who and when. Gone with the recording.
-- notices          rebuilt to allow two more kinds: 'takes' (a batch was
--                  published; batch_id) and 'comment' (a comment on a take
--                  you follow: you uploaded, commented on or favourited it;
--                  conversation_id, message_id, recording_id).
CREATE TABLE publish_batches (
  id            INTEGER PRIMARY KEY,
  workspace_id  INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  source_id     INTEGER UNIQUE REFERENCES recordings(id) ON DELETE SET NULL,
  uploader_id   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  text          TEXT    NOT NULL DEFAULT '',
  post          INTEGER NOT NULL DEFAULT 0,
  announced_at  INTEGER,
  message_id    INTEGER REFERENCES messages(id) ON DELETE SET NULL,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);
CREATE INDEX publish_batches_ws ON publish_batches(workspace_id, id);

ALTER TABLE recordings ADD COLUMN batch_id INTEGER REFERENCES publish_batches(id) ON DELETE SET NULL;
CREATE INDEX recordings_batch ON recordings(batch_id) WHERE batch_id IS NOT NULL;

-- Takes published before batches existed: one batch per source that still exists.
INSERT INTO publish_batches(workspace_id, source_id, uploader_id, announced_at, created_at, updated_at)
  SELECT s.workspace_id, s.id, s.uploaded_by, min(t.created_at) * 1000, min(t.created_at) * 1000, min(t.created_at) * 1000
  FROM recordings t JOIN recordings s ON s.id = t.source_id
  WHERE t.source_rev > 0 GROUP BY s.id;
UPDATE recordings SET batch_id = (SELECT b.id FROM publish_batches b WHERE b.source_id = recordings.source_id)
  WHERE source_rev > 0 AND source_id IS NOT NULL;

CREATE TABLE song_refs (
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  song_id      INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  recording_id INTEGER NOT NULL REFERENCES recordings(id) ON DELETE CASCADE,
  set_by       INTEGER REFERENCES members(id) ON DELETE SET NULL,
  set_at       INTEGER NOT NULL, -- unix ms
  PRIMARY KEY (workspace_id, song_id)
);

CREATE TABLE notices_new (
  id              INTEGER PRIMARY KEY,
  member_id       INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  kind            TEXT    NOT NULL CHECK (kind IN ('mention', 'reply', 'share', 'connect', 'space', 'takes', 'comment')),
  conversation_id INTEGER REFERENCES conversations(id) ON DELETE CASCADE,
  message_id      INTEGER REFERENCES messages(id) ON DELETE CASCADE,
  connection_id   INTEGER REFERENCES band_connections(id) ON DELETE CASCADE,
  space_id        INTEGER REFERENCES spaces(id) ON DELETE CASCADE,
  batch_id        INTEGER REFERENCES publish_batches(id) ON DELETE CASCADE,
  recording_id    INTEGER REFERENCES recordings(id) ON DELETE CASCADE,
  by_member       INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at      INTEGER NOT NULL, -- unix ms
  read_at         INTEGER
);
INSERT INTO notices_new(id, member_id, kind, conversation_id, message_id, connection_id, space_id, by_member, created_at, read_at)
  SELECT id, member_id, kind, conversation_id, message_id, connection_id, space_id, by_member, created_at, read_at FROM notices;
DROP TABLE notices;
ALTER TABLE notices_new RENAME TO notices;
CREATE INDEX notices_member ON notices(member_id, id);

-- Overleg, reworked: every message lives in a thread with a subject. A thread
-- is band-wide or anchored to a song (optionally one section), a setlist or a
-- rehearsal. A thread can also be a proposal to add a song to the repertoire or
-- to drop one; members vote ja / nee / neutraal on it, and a person applies the
-- outcome (nothing happens by itself). The status polls of 0011 are gone.

CREATE TABLE threads (
  id           INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind         TEXT    NOT NULL DEFAULT 'topic' CHECK (kind IN ('topic', 'add', 'drop')),
  title        TEXT    NOT NULL,
  song_id      INTEGER REFERENCES songs(id) ON DELETE CASCADE,
  section      TEXT    NOT NULL DEFAULT '',
  setlist_id   INTEGER REFERENCES setlists(id) ON DELETE SET NULL,
  event_id     INTEGER REFERENCES events(id) ON DELETE SET NULL,
  item         TEXT    NOT NULL DEFAULT '', -- the agenda item whose notes this thread collects
  artist       TEXT    NOT NULL DEFAULT '', -- add: the proposed song's artist
  link         TEXT    NOT NULL DEFAULT '', -- add: a recording to listen to
  created_by   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at   INTEGER NOT NULL, -- unix ms
  last_at      INTEGER NOT NULL, -- unix ms: the newest message, or the creation
  closed_at    INTEGER,          -- unix ms; proposals only
  closed_by    INTEGER REFERENCES members(id) ON DELETE SET NULL,
  outcome      TEXT CHECK (outcome IN ('applied', 'closed'))
);
CREATE INDEX threads_workspace ON threads(workspace_id, last_at);
CREATE INDEX threads_song ON threads(song_id);
CREATE UNIQUE INDEX threads_item ON threads(event_id, item) WHERE item != '';

ALTER TABLE comments ADD COLUMN thread_id INTEGER REFERENCES threads(id) ON DELETE CASCADE;

-- Per member, per thread: read up to (unix ms).
CREATE TABLE thread_reads (
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  thread_id INTEGER NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  seen_at   INTEGER NOT NULL,
  PRIMARY KEY (member_id, thread_id)
) WITHOUT ROWID;

-- One vote per member on a proposal; it can change until the proposal is closed.
CREATE TABLE thread_votes (
  thread_id INTEGER NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  choice    TEXT    NOT NULL CHECK (choice IN ('ja', 'nee', 'neutraal')),
  at        INTEGER NOT NULL, -- unix ms
  PRIMARY KEY (thread_id, member_id)
) WITHOUT ROWID;

-- A dropped song is archived, not deleted: it leaves the song lists but keeps
-- its history, threads and links, and can come back.
ALTER TABLE songs ADD COLUMN archived_at INTEGER;

-- Existing messages move into threads. Agenda notes: one thread per agenda
-- item, titled after its topic (song items: "Repetitienotities").
INSERT INTO threads(workspace_id, title, song_id, section, event_id, item, created_by, created_at, last_at)
SELECT c.workspace_id,
  coalesce(nullif((SELECT json_extract(j.value, '$.topic') FROM agendas a, json_each(a.body_json, '$.items') j
    WHERE a.event_id = c.event_id AND json_extract(j.value, '$.id') = c.item), ''), 'Repetitienotities'),
  c.song_id, c.section, c.event_id, c.item, c.author_id, c.created_at,
  (SELECT max(created_at) FROM comments d WHERE d.event_id = c.event_id AND d.item = c.item)
FROM comments c
WHERE c.event_id IS NOT NULL AND c.item != ''
  AND c.id = (SELECT d.id FROM comments d WHERE d.event_id = c.event_id AND d.item = c.item ORDER BY d.created_at, d.id LIMIT 1);
UPDATE comments SET thread_id = (SELECT t.id FROM threads t WHERE t.event_id = comments.event_id AND t.item = comments.item)
WHERE event_id IS NOT NULL AND item != '';

-- Song comments: one thread per song and section ("Algemeen" for the whole song).
INSERT INTO threads(workspace_id, title, song_id, section, created_by, created_at, last_at)
SELECT c.workspace_id, CASE c.section WHEN '' THEN 'Algemeen' ELSE c.section END, c.song_id, c.section, c.author_id, c.created_at,
  (SELECT max(created_at) FROM comments d WHERE d.thread_id IS NULL AND d.song_id = c.song_id AND d.section = c.section)
FROM comments c
WHERE c.thread_id IS NULL AND c.song_id IS NOT NULL
  AND c.id = (SELECT d.id FROM comments d WHERE d.thread_id IS NULL AND d.song_id = c.song_id AND d.section = c.section ORDER BY d.created_at, d.id LIMIT 1);
UPDATE comments SET thread_id = (SELECT t.id FROM threads t WHERE t.song_id = comments.song_id AND t.section = comments.section AND t.item = '')
WHERE thread_id IS NULL AND song_id IS NOT NULL;
DELETE FROM comments WHERE thread_id IS NULL;
CREATE INDEX comments_thread ON comments(thread_id, created_at);

-- What was read stays read.
INSERT OR IGNORE INTO thread_reads(member_id, thread_id, seen_at)
SELECT r.member_id, t.id, r.seen_at FROM comment_reads r JOIN threads t ON t.song_id = r.song_id;
INSERT OR IGNORE INTO thread_reads(member_id, thread_id, seen_at)
SELECT m.id, t.id, t.last_at FROM threads t JOIN members m ON m.workspace_id = t.workspace_id WHERE t.song_id IS NULL;

-- A rehearsal takes the threads of its topic items with it (song items stay with the song).
DROP TRIGGER events_drop_topic_notes;
CREATE TRIGGER events_drop_topic_threads BEFORE DELETE ON events BEGIN
  DELETE FROM threads WHERE event_id = old.id AND item != '' AND song_id IS NULL;
END;

DROP TABLE comment_reads;
DROP TABLE poll_votes;
DROP TABLE polls;

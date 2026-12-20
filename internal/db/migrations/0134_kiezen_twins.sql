-- Kiezen twins: repair for servers that ran 0133 before it looked for the
-- band's own song (0133 step 2 now does). There, an open add-proposal whose
-- band had already added the sheet got a second, empty song: the proposal's
-- votes and thread sat on that stub, the sheet had none, and Liedjes offered
-- to merge the two.
--
-- For each add-proposal whose song is such a stub, the proposal moves to the
-- real song and the stub goes. Votes and the thread live on the
-- conversation, so they move with it.
--
-- A stub is exactly what 0133 made: one revision, its body only the
-- proposal's Title/Artist/Link lines, created at the proposal's moment, the
-- song of no other conversation and referenced by nothing else (db.go fills
-- kiezen_busy from every table with a foreign key to songs before this file
-- runs; the references without a key are checked below). A stub with
-- anything else on it stays as it is.
--
-- The real twin: same band, the same title (spacing and case aside), the
-- same artist when both name one, not deleted or a version, with more than
-- one revision or a longer sheet, and not already the song of another
-- add-proposal. An open proposal on the twin with no messages and no votes
-- does not count: the song page opens one when a member reacts there, and
-- it goes. A twin that is not on nietmeer goes first, then the oldest.

-- References to songs without a foreign key.
INSERT OR IGNORE INTO kiezen_busy(song) SELECT song_id FROM played_songs WHERE song_id IS NOT NULL;
INSERT OR IGNORE INTO kiezen_busy(song) SELECT target_id FROM share_links WHERE kind = 'song';
INSERT OR IGNORE INTO kiezen_busy(song) SELECT ref_id FROM space_items WHERE kind = 'song';
INSERT OR IGNORE INTO kiezen_busy(song) SELECT j.atom FROM setlists, json_tree(setlists.body_json) j
  WHERE json_valid(setlists.body_json) AND j.key IN ('song', 'songId', 'song_id') AND j.type = 'integer';
INSERT OR IGNORE INTO kiezen_busy(song) SELECT j.atom FROM agendas, json_tree(agendas.body_json) j
  WHERE json_valid(agendas.body_json) AND j.key IN ('song', 'songId', 'song_id') AND j.type = 'integer';
INSERT OR IGNORE INTO kiezen_busy(song) SELECT j.atom FROM messages, json_tree(messages.card_json) j
  WHERE messages.card_json IS NOT NULL AND json_valid(messages.card_json) AND j.key IN ('song', 'songId', 'song_id') AND j.type = 'integer';

CREATE TEMP TABLE kiezen_stub AS
  SELECT c.id AS conv, c.closed_at IS NOT NULL AS closed, s.id AS song, s.workspace_id AS ws,
    s.title, s.artist, length(r.body) AS len
  FROM conversations c
  JOIN songs s ON s.id = c.song_id AND s.workspace_id = c.workspace_id
  JOIN revisions r ON r.song_id = s.id
  WHERE c.kind = 'add' AND s.deleted_at IS NULL AND s.version_of IS NULL
    AND (SELECT count(*) FROM revisions x WHERE x.song_id = s.id) = 1
    AND s.created_at = c.created_at / 1000
    AND r.body = 'Title: ' || c.title || char(10)
      || CASE WHEN c.artist != '' THEN 'Artist: ' || c.artist || char(10) ELSE '' END
      || CASE WHEN c.link != '' THEN 'Link: ' || c.link || char(10) ELSE '' END
    AND (SELECT count(*) FROM conversations o WHERE o.song_id = s.id) = 1
    AND s.id NOT IN (SELECT song FROM kiezen_busy);

-- An open add-proposal with nothing in it yet.
CREATE TEMP VIEW kiezen_empty AS
  SELECT o.id, o.song_id FROM conversations o
  WHERE o.kind = 'add' AND o.closed_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = o.id)
    AND NOT EXISTS (SELECT 1 FROM conversation_votes v WHERE v.conversation_id = o.id);

CREATE TEMP TABLE kiezen_pair AS
  SELECT k.conv, k.closed, k.song AS stub,
    (SELECT t.id FROM songs t
      WHERE t.workspace_id = k.ws AND t.id != k.song AND t.deleted_at IS NULL AND t.version_of IS NULL
        AND lower(trim(t.title)) = lower(trim(k.title))
        AND (trim(coalesce(t.artist, '')) = '' OR trim(coalesce(k.artist, '')) = ''
          OR lower(trim(t.artist)) = lower(trim(k.artist)))
        AND ((SELECT count(*) FROM revisions x WHERE x.song_id = t.id) > 1
          OR length(coalesce((SELECT x.body FROM revisions x WHERE x.id = t.head_revision_id), '')) > k.len)
        AND NOT EXISTS (SELECT 1 FROM conversations o WHERE o.kind = 'add' AND o.song_id = t.id
          AND o.id NOT IN (SELECT id FROM kiezen_empty))
        AND t.id NOT IN (SELECT song FROM kiezen_stub)
      ORDER BY t.status = 'nietmeer', t.created_at, t.id LIMIT 1) AS twin
  FROM kiezen_stub k;

-- One proposal per twin: the open one, then the oldest.
DELETE FROM kiezen_pair WHERE twin IS NULL OR EXISTS (SELECT 1 FROM kiezen_pair e
  WHERE e.twin = kiezen_pair.twin AND (e.closed < kiezen_pair.closed OR (e.closed = kiezen_pair.closed AND e.conv < kiezen_pair.conv)));

DELETE FROM conversations WHERE id IN (SELECT id FROM kiezen_empty WHERE song_id IN (SELECT twin FROM kiezen_pair));

UPDATE conversations SET song_id = (SELECT twin FROM kiezen_pair WHERE kiezen_pair.conv = conversations.id)
  WHERE id IN (SELECT conv FROM kiezen_pair);

-- An open proposal on a song on nietmeer makes it a suggestie again (0133 step 3).
UPDATE songs SET status_before = NULL, status = 'suggestie', archived_at = NULL
  WHERE id IN (SELECT twin FROM kiezen_pair WHERE closed = 0) AND status = 'nietmeer';

DELETE FROM songs WHERE id IN (SELECT stub FROM kiezen_pair);

DROP VIEW kiezen_empty;
DROP TABLE kiezen_pair;
DROP TABLE kiezen_stub;
DROP TABLE kiezen_busy;

-- Kiezen happens at the song (UX §1 Muziek maken, step 1; DESIGN §10 Overleg).
--
-- One route: a proposal is a song with status suggestie, and its votes and
-- discussion are that song's add-conversation. "Niet meer" is a status in
-- Liedjes, next to Suggestie, Uitzoeken, Oefenen and Klaar; it replaces the
-- archive that lived in Overleg.
--
-- songs.status gains 'nietmeer' (db.go widens the CHECK in place before this
-- file runs). A song on nietmeer keeps archived_at as the moment it went
-- there, so every list that already left archived songs out (setlist
-- pickers, practice, the start page's counts) leaves it out too.
-- songs.status_before remembers the status it had, so bringing it back
-- (Terughalen) puts it where it was.

ALTER TABLE songs ADD COLUMN status_before TEXT;

-- 1. The archive becomes the status: every archived song is on nietmeer.
UPDATE songs SET status_before = status, status = 'nietmeer'
  WHERE archived_at IS NOT NULL AND status != 'nietmeer';

-- 2. An open proposal to add an archived song back is a suggestie again.
UPDATE songs SET status_before = NULL, status = 'suggestie', archived_at = NULL
  WHERE id IN (SELECT song_id FROM conversations WHERE kind = 'add' AND closed_at IS NULL AND song_id IS NOT NULL)
    AND status = 'nietmeer';

-- 3. A proposal to add a song that has no song yet gets one, made by its
-- proposer from the proposal's title, artist and link (the text an accepted
-- proposal used to create). Open: status suggestie. Closed without being
-- carried out: nietmeer since it was closed, so it stays findable in Liedjes
-- with its thread, votes and outcome. Ids are assigned in order after the
-- current maximum, so the song, its first revision and the conversation are
-- linked in plain SQL.
CREATE TEMP TABLE kiezen_new AS
  SELECT c.id AS conv, c.workspace_id AS ws, c.title, c.artist, c.link, c.created_by AS author,
    c.created_at / 1000 AS at, c.closed_at,
    (SELECT coalesce(max(id), 0) FROM songs) + row_number() OVER (ORDER BY c.id) AS song,
    (SELECT coalesce(max(id), 0) FROM revisions) + row_number() OVER (ORDER BY c.id) AS rev
  FROM conversations c
  WHERE c.kind = 'add' AND c.song_id IS NULL AND c.workspace_id IS NOT NULL;

INSERT INTO songs(id, workspace_id, title, artist, created_at, updated_at, status, archived_at, status_before)
  SELECT song, ws, title, artist, at, at,
    CASE WHEN closed_at IS NULL THEN 'suggestie' ELSE 'nietmeer' END,
    CASE WHEN closed_at IS NULL THEN NULL ELSE closed_at / 1000 END,
    CASE WHEN closed_at IS NULL THEN NULL ELSE 'suggestie' END
  FROM kiezen_new;

INSERT INTO revisions(id, song_id, author_id, body, created_at)
  SELECT rev, song, author,
    'Title: ' || title || char(10)
      || CASE WHEN artist != '' THEN 'Artist: ' || artist || char(10) ELSE '' END
      || CASE WHEN link != '' THEN 'Link: ' || link || char(10) ELSE '' END,
    at
  FROM kiezen_new;

UPDATE songs SET head_revision_id = (SELECT rev FROM kiezen_new WHERE kiezen_new.song = songs.id)
  WHERE id IN (SELECT song FROM kiezen_new);

UPDATE conversations SET song_id = (SELECT song FROM kiezen_new WHERE kiezen_new.conv = conversations.id)
  WHERE id IN (SELECT conv FROM kiezen_new);

DROP TABLE kiezen_new;

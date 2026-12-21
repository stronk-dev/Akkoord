-- The song, not the most recent release, owns its attribution. Empty
-- means nobody has answered. An old unticked box does not prove a cover.
ALTER TABLE songs ADD COLUMN work TEXT NOT NULL DEFAULT '' CHECK(work IN ('','own','cover'));
ALTER TABLE songs ADD COLUMN makers TEXT NOT NULL DEFAULT '' CHECK(length(makers)<=200);
ALTER TABLE releases ADD COLUMN song_id INTEGER REFERENCES songs(id) ON DELETE SET NULL;
CREATE INDEX releases_song ON releases(song_id) WHERE song_id IS NOT NULL;

-- A published session take links its first chapter, a loose recording
-- uses its song_id. Never infer a song by title or across workspaces.
CREATE TEMP TABLE work_sources(recording INTEGER PRIMARY KEY, song INTEGER NOT NULL);
INSERT INTO work_sources SELECT r.id,s.id FROM recordings r
JOIN songs s ON s.workspace_id=r.workspace_id AND s.id=coalesce(r.song_id,
 CASE WHEN r.source_rev>0 AND json_valid(r.chapters_json) THEN json_extract(r.chapters_json,'$[0].song') END);
UPDATE releases AS x SET song_id=w.song FROM work_sources w JOIN songs s ON s.id=w.song
 WHERE x.recording_id=w.recording AND x.workspace_id=s.workspace_id;
UPDATE songs SET work='own' WHERE id IN (
 SELECT song_id FROM releases WHERE own_work=1
 UNION SELECT w.song FROM work_sources w JOIN recordings r ON r.id=w.recording
 LEFT JOIN band_page_takes t ON t.recording_id=r.id WHERE r.own_work=1 OR t.own_work=1
);
DROP TABLE work_sources;
-- The remaining artist names are compared with the band's own name
-- in the same migration by backfillSongArtists (Unicode comparison).
UPDATE releases SET own_work=(SELECT work='own' FROM songs WHERE id=releases.song_id)
 WHERE song_id IS NOT NULL;

-- Retain the requested audience. The playback gate applies its current
-- effective limit, and the download must be explicitly enabled again.
CREATE TRIGGER song_release_work AFTER UPDATE OF work ON songs WHEN NEW.work<>OLD.work BEGIN
 UPDATE releases SET own_work=(NEW.work='own'),download=download AND NEW.work='own'
 WHERE song_id=NEW.id AND workspace_id=NEW.workspace_id;
 UPDATE band_page_takes SET own_work=(NEW.work='own'),public=public AND NEW.work='own'
 WHERE workspace_id=NEW.workspace_id AND recording_id IN
 (SELECT id FROM recordings WHERE workspace_id=NEW.workspace_id AND
  coalesce(song_id,CASE WHEN source_rev>0 AND json_valid(chapters_json) THEN json_extract(chapters_json,'$[0].song') END)=NEW.id);
END;

-- A revision records the attribution at save time. Restoring an old
-- chart restores text and grips only, never release permissions.
ALTER TABLE revisions ADD COLUMN work TEXT;
ALTER TABLE revisions ADD COLUMN makers TEXT;
CREATE TRIGGER revision_work AFTER INSERT ON revisions BEGIN
 UPDATE revisions SET (work,makers)=(SELECT s.work,s.makers FROM songs v
 JOIN songs s ON s.id=coalesce(v.version_of,v.id) WHERE v.id=NEW.song_id)
 WHERE id=NEW.id;
END;

-- An uploaded release source stays with full band members even when its
-- master label changes. Historical studio recordings keep their access.
ALTER TABLE recordings ADD COLUMN release_master INTEGER NOT NULL DEFAULT 0 CHECK(release_master IN (0,1));

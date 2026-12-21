-- An empty day is no night. A song is an optional band-only attachment.
-- Personal uploads have one media original and a card library entry, never
-- a copy in the audio store. Deleting the card revokes display only.
ALTER TABLE media ADD COLUMN song_id INTEGER REFERENCES songs(id) ON DELETE SET NULL;
ALTER TABLE media ADD COLUMN card_video INTEGER NOT NULL DEFAULT 0 CHECK(card_video IN (0,1));
CREATE INDEX media_song ON media(workspace_id,song_id) WHERE song_id IS NOT NULL;
CREATE UNIQUE INDEX media_personal_resume ON media(owner_account,client_key) WHERE card_video AND client_key!='';
ALTER TABLE card_recordings ADD COLUMN kind TEXT NOT NULL DEFAULT 'audio' CHECK(kind IN ('audio','video'));
ALTER TABLE card_recordings ADD COLUMN media_id INTEGER REFERENCES media(id) ON DELETE CASCADE;
ALTER TABLE card_recordings ADD COLUMN shown_on INTEGER REFERENCES musician_cards(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX card_video_id ON card_recordings(media_id) WHERE media_id IS NOT NULL;
CREATE TRIGGER card_video_sync AFTER UPDATE OF size,received,state,duration,ext ON media WHEN NEW.card_video BEGIN
  UPDATE card_recordings SET size=NEW.size,received=NEW.received,ext=NEW.ext,mime=NEW.mime,duration=NEW.duration,
    state=CASE WHEN NEW.state='uploading' THEN 'uploading' ELSE 'ready' END, updated_at=NEW.updated_at
  WHERE media_id=NEW.id;
END;

-- Preserve the existing requirements on all retained, detached originals.
DROP TRIGGER media_bandless_new;
DROP TRIGGER media_bandless_upd;

CREATE TRIGGER media_bandless_new BEFORE INSERT ON media
WHEN (NEW.workspace_id IS NULL AND (NEW.shared_at IS NOT NULL OR NEW.event_id!=0 OR NEW.song_id IS NOT NULL OR
 NEW.owner_account IS NULL OR (NOT NEW.card_video AND NEW.state!='ready')))
 OR (NEW.card_video AND (NEW.workspace_id IS NOT NULL OR NEW.owner_account IS NULL OR NEW.day!='' OR NEW.uploader_id IS NOT NULL))
 OR (NEW.day='' AND (NEW.kind!='video' OR NEW.part!='' OR NEW.event_id!=0))
 OR (NEW.song_id IS NOT NULL AND (NEW.kind!='video' OR
     NOT EXISTS(SELECT 1 FROM songs WHERE id=NEW.song_id AND workspace_id=NEW.workspace_id)))
BEGIN SELECT RAISE(ABORT,'invalid media owner or destination'); END;

CREATE TRIGGER personal_video_job_new BEFORE INSERT ON jobs
WHEN NEW.workspace_id IS NULL AND (
 NEW.kind NOT IN ('mclean','mprep','mstream','storage') OR NOT EXISTS(
 SELECT 1 FROM media m JOIN card_recordings c ON c.media_id=m.id AND c.account_id=m.owner_account
 WHERE m.id=NEW.media_id AND m.card_video AND c.kind='video' AND m.workspace_id IS NULL))
BEGIN SELECT RAISE(ABORT,'only personal videos can have a job without a band'); END;

CREATE TRIGGER media_bandless_upd BEFORE UPDATE OF workspace_id,uploader_id,card_video,kind,day,part,event_id,song_id,shared_at,state ON media
WHEN (NEW.workspace_id IS NULL AND (NEW.shared_at IS NOT NULL OR NEW.event_id!=0 OR NEW.song_id IS NOT NULL OR
 (OLD.workspace_id IS NOT NULL AND NEW.owner_account IS NULL) OR (NOT NEW.card_video AND NEW.state!='ready')))
 OR (NEW.card_video AND (NEW.workspace_id IS NOT NULL OR NEW.owner_account IS NULL OR NEW.day!='' OR NEW.uploader_id IS NOT NULL))
 OR (NEW.day='' AND (NEW.kind!='video' OR NEW.part!='' OR NEW.event_id!=0))
 OR (NEW.song_id IS NOT NULL AND (NEW.kind!='video' OR
     NOT EXISTS(SELECT 1 FROM songs WHERE id=NEW.song_id AND workspace_id=NEW.workspace_id)))
BEGIN SELECT RAISE(ABORT,'invalid media owner or destination'); END;

CREATE TRIGGER personal_video_job_upd BEFORE UPDATE OF workspace_id,kind,media_id ON jobs
WHEN NEW.workspace_id IS NULL AND (
 NEW.kind NOT IN ('mclean','mprep','mstream','storage') OR NOT EXISTS(
 SELECT 1 FROM media m JOIN card_recordings c ON c.media_id=m.id AND c.account_id=m.owner_account
 WHERE m.id=NEW.media_id AND m.card_video AND c.kind='video' AND m.workspace_id IS NULL))
BEGIN SELECT RAISE(ABORT,'only personal videos can have a job without a band'); END;

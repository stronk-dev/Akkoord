-- Ownership step 5 (route C, DESIGN §9 "Without a band"): recordings and media without a
-- band. A recording or a photo or video belongs to the person who uploaded
-- it (owner_account, 0108); the band is its optional context. A row with no
-- band context is its owner's alone: only the owner sees, plays, renames or
-- deletes it (Ik → Opnames, /api/me/recordings and /api/me/media).
--
-- Before this file runs, db.go edits the schema text in place (dropping a
-- NOT NULL does not change stored data; a rebuild of recordings or media
-- would cascade-delete takes, ratings, helpers and copies inside this
-- transaction):
--   recordings.workspace_id   NOT NULL dropped: NULL = no band context
--   media.workspace_id        NOT NULL dropped: NULL = no band context
--
-- The job, copy and cleanup tables keep workspace_id NOT NULL. None of them
-- has a foreign key on it, and a row without a band writes 0 there (as the
-- card recordings of 0125 already do in recording_copies). Server jobs are
-- band work: a row without a band gets none (the sweeps skip it), and it
-- keeps the listening copy, peaks and stored copy it had.
--
-- What a row without a band may be is fixed here, so no code path can make
-- band material personal: it has an owner; it is private and was never
-- shared (a recording that the band heard is the band's, U32 choice 2); it
-- is finished; and it carries no band anchor: no song, version, setlist,
-- night or event link, no published take or condensed version, no helper,
-- and no chapter that points at a song, a version or a setlist item. A
-- recording of someone else's song (Origineel, Instrumentaal, Karaoke) and
-- a Partij stay with the band, like lyrics. Song text never was in a
-- recording; the names the owner typed stay.

CREATE TRIGGER recordings_bandless_new BEFORE INSERT ON recordings
WHEN NEW.workspace_id IS NULL AND (
  NEW.owner_account IS NULL OR NEW.visibility != 'private' OR NEW.shared_at IS NOT NULL OR NEW.state = 'uploading'
  OR NEW.kind NOT IN ('session', 'home') OR NEW.song_id IS NOT NULL OR NEW.version_id IS NOT NULL
  OR NEW.event_id IS NOT NULL OR NEW.setlist_id IS NOT NULL OR NEW.source_id IS NOT NULL OR NEW.source_rev > 0
  OR NEW.batch_id IS NOT NULL OR NEW.parent_id IS NOT NULL OR NEW.sample IS NOT NULL OR NEW.for_aanhang != 0
  OR NEW.stem_group IS NOT NULL OR NEW.continuation_of IS NOT NULL
  OR EXISTS (SELECT 1 FROM json_each(NEW.chapters_json) j
    WHERE coalesce(json_extract(j.value, '$.song'), 0) != 0 OR coalesce(json_extract(j.value, '$.version'), 0) != 0
      OR json_extract(j.value, '$.item') IS NOT NULL))
BEGIN
  SELECT RAISE(ABORT, 'a recording without a band is its owner''s private, finished recording with no band anchors');
END;

-- The same on every update that could break it. owner_account is left out
-- on purpose: an account that goes takes its rows with it first
-- (store.DeleteAccount), and a SET NULL must never abort that.
CREATE TRIGGER recordings_bandless_upd BEFORE UPDATE OF workspace_id, visibility, shared_at, state, kind, song_id,
  version_id, event_id, setlist_id, source_id, source_rev, batch_id, parent_id, sample, for_aanhang, stem_group,
  continuation_of, chapters_json ON recordings
WHEN NEW.workspace_id IS NULL AND (
  (OLD.workspace_id IS NOT NULL AND NEW.owner_account IS NULL)
  OR NEW.visibility != 'private' OR NEW.shared_at IS NOT NULL OR NEW.state = 'uploading'
  OR NEW.kind NOT IN ('session', 'home') OR NEW.song_id IS NOT NULL OR NEW.version_id IS NOT NULL
  OR NEW.event_id IS NOT NULL OR NEW.setlist_id IS NOT NULL OR NEW.source_id IS NOT NULL OR NEW.source_rev > 0
  OR NEW.batch_id IS NOT NULL OR NEW.parent_id IS NOT NULL OR NEW.sample IS NOT NULL OR NEW.for_aanhang != 0
  OR NEW.stem_group IS NOT NULL OR NEW.continuation_of IS NOT NULL
  OR EXISTS (SELECT 1 FROM recordings c WHERE c.parent_id = NEW.id)
  OR EXISTS (SELECT 1 FROM recording_helpers h WHERE h.recording_id = NEW.id)
  OR EXISTS (SELECT 1 FROM json_each(NEW.chapters_json) j
    WHERE coalesce(json_extract(j.value, '$.song'), 0) != 0 OR coalesce(json_extract(j.value, '$.version'), 0) != 0
      OR json_extract(j.value, '$.item') IS NOT NULL))
BEGIN
  SELECT RAISE(ABORT, 'a recording without a band is its owner''s private, finished recording with no band anchors');
END;

-- Nobody is invited into a recording without a band, and nothing of a band
-- is made from one.
CREATE TRIGGER recordings_bandless_helper BEFORE INSERT ON recording_helpers
WHEN EXISTS (SELECT 1 FROM recordings r WHERE r.id = NEW.recording_id AND r.workspace_id IS NULL)
BEGIN
  SELECT RAISE(ABORT, 'a recording without a band has no helpers');
END;
CREATE TRIGGER recordings_bandless_child BEFORE INSERT ON recordings
WHEN NEW.parent_id IS NOT NULL OR NEW.source_id IS NOT NULL OR NEW.continuation_of IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'nothing of a band is made from a recording without a band')
  WHERE EXISTS (SELECT 1 FROM recordings p WHERE p.workspace_id IS NULL
    AND p.id IN (NEW.parent_id, NEW.source_id, NEW.continuation_of));
END;

CREATE TRIGGER media_bandless_new BEFORE INSERT ON media
WHEN NEW.workspace_id IS NULL AND (
  NEW.owner_account IS NULL OR NEW.shared_at IS NOT NULL OR NEW.state != 'ready' OR NEW.event_id != 0)
BEGIN
  SELECT RAISE(ABORT, 'media without a band is its owner''s private, finished item with no band anchors');
END;
CREATE TRIGGER media_bandless_upd BEFORE UPDATE OF workspace_id, shared_at, state, event_id ON media
WHEN NEW.workspace_id IS NULL AND (
  (OLD.workspace_id IS NOT NULL AND NEW.owner_account IS NULL)
  OR NEW.shared_at IS NOT NULL OR NEW.state != 'ready' OR NEW.event_id != 0)
BEGIN
  SELECT RAISE(ABORT, 'media without a band is its owner''s private, finished item with no band anchors');
END;

-- A deleted recording without a band leaves its file cleanup under band 0.
DROP TRIGGER recording_deleted;
CREATE TRIGGER recording_deleted AFTER DELETE ON recordings BEGIN
  INSERT OR REPLACE INTO recording_cleanup(recording_id,workspace_id,token,ext,uploading,received,size)
    VALUES(OLD.id,coalesce(OLD.workspace_id,0),OLD.local_token,OLD.ext,OLD.state='uploading',OLD.received,OLD.size);
END;

CREATE INDEX recordings_bandless ON recordings(owner_account) WHERE workspace_id IS NULL;
CREATE INDEX media_bandless ON media(owner_account) WHERE workspace_id IS NULL;

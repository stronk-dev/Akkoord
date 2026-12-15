-- Published takes (DESIGN §9): "Selectie publiceren" turns each selected
-- chapter of a recording into its own small recording, a take of that song,
-- with its own file, timeline, waveform, conversation and favourites. A take
-- follows the one visibility rule like any recording (visibility,
-- recording_helpers); it is created shared with the band ('band'), whatever
-- the source's round. Publishing the same chapter again replaces the take's
-- audio in place (same id, new file, rev + 1).
--
-- source_id      the recording it was cut from. Never sent to clients (the
--                source may be a private round). Deleting the source only
--                severs the link: a take's audio is its own file.
-- source_chapter the source chapter's stable id: one published take per chapter.
-- source_rev     the source revision it was last published from; > 0 marks a
--                take even after the source is gone.
-- source_spec    what it was cut from (kept spans, gain, title, song,
--                markers), to tell "gewijzigd sinds publicatie" and whether
--                the audio must be made again.
-- kept           "Bewaard": a keeper. Recordings that are not kept (and have
--                no kept chapter) move to the archive view after a while;
--                nothing is deleted automatically. Chapters carry their own
--                "keep" flag in chapters_json, next to "omit" (left out of
--                the selection).
--
-- Unlike the private-draft model this replaces (commit 27321ad), whole
-- recordings can still be shared with the band ("Delen met band"): nothing
-- is demoted, there is no trigger against sharing and no "one edition per
-- source" index.
ALTER TABLE recordings ADD COLUMN source_id INTEGER REFERENCES recordings(id) ON DELETE SET NULL;
ALTER TABLE recordings ADD COLUMN source_chapter TEXT NOT NULL DEFAULT '';
ALTER TABLE recordings ADD COLUMN source_rev INTEGER NOT NULL DEFAULT 0;
ALTER TABLE recordings ADD COLUMN source_spec TEXT NOT NULL DEFAULT '';
ALTER TABLE recordings ADD COLUMN kept INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX recordings_source_chapter ON recordings(source_id, source_chapter)
  WHERE source_id IS NOT NULL AND state = 'published';

-- Editions (DESIGN §9): "Publiceer selectie als eigen opname" turns the
-- selected chapters of a recording into an independent recording with its own
-- file, timeline, waveform, conversation and takes. It follows the one
-- visibility rule like any recording (visibility, recording_helpers): it is
-- created shared with the band ('band'), whatever the source's round.
--
-- source_id  the recording it was cut from. Never sent to clients (the
--            source may be a private round). Deleting the source only severs
--            the link: the edition's audio is its own file.
-- source_rev the source revision it was cut from; > 0 marks an edition even
--            after the source is gone.
-- kept       "Bewaard": a keeper. Recordings that are not kept (and have no
--            kept chapter) move to the archive view after a while; nothing is
--            deleted automatically. Chapters carry their own "keep" flag in
--            chapters_json, next to the "omit" flag of the edition selection.
--
-- Unlike the private-draft model this replaces (commit 27321ad), whole
-- recordings can still be shared with the band ("Delen met band"), so
-- existing band recordings stay as they are and there is no trigger against
-- sharing a source.
ALTER TABLE recordings ADD COLUMN source_id INTEGER REFERENCES recordings(id) ON DELETE SET NULL;
ALTER TABLE recordings ADD COLUMN source_rev INTEGER NOT NULL DEFAULT 0;
ALTER TABLE recordings ADD COLUMN kept INTEGER NOT NULL DEFAULT 0;
CREATE INDEX recordings_source ON recordings(source_id) WHERE source_id IS NOT NULL;

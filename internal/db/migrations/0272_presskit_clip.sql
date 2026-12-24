-- The press kit's clip (W75, band leader's decision 24 Dec 2026 on E98): a
-- lid picks one short clip for the kit, from one of the band's public
-- releases ('release') or a take marked Openbaar on the public page
-- ('take'), played from clip_start (seconds) for at most 30 seconds. Only
-- the pick is stored; whether the source is still public is read at each
-- request, so a withdrawn release or a take no longer public drops the clip
-- from the kit and the public page at once. Provisional number: allocated
-- at integration.
ALTER TABLE band_presskits ADD COLUMN clip_kind TEXT NOT NULL DEFAULT '' CHECK (clip_kind IN ('', 'release', 'take'));
ALTER TABLE band_presskits ADD COLUMN clip_id INTEGER NOT NULL DEFAULT 0;
ALTER TABLE band_presskits ADD COLUMN clip_start INTEGER NOT NULL DEFAULT 0 CHECK (clip_start >= 0);

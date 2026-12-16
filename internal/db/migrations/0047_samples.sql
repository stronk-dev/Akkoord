-- Sample songs ("Voorbeeldliedjes", docs/DESIGN.md §4c): a new band can add a
-- few curated public-domain songs with one click (POST /api/songs/samples),
-- each with a generated backing track (a Spoor of kind backing), plus one
-- Voorbeeld-sessie in Opnames. They are marked Voorbeeld and removed together
-- (DELETE /api/songs/samples).
--
-- sample  the sample's key (internal/samples: "1-amazing-grace", "sessie"),
--         NULL for everything a member made. Adding skips keys the band
--         already has (idempotent); removing takes every row with a key.
--
-- NOTE for the merge: numbered 0047 because other branches claim 0043-0046;
-- the coordinator renumbers it (and drops the placeholders) at merge.
ALTER TABLE songs ADD COLUMN sample TEXT;
ALTER TABLE recordings ADD COLUMN sample TEXT;
CREATE INDEX songs_sample ON songs(workspace_id, sample) WHERE sample IS NOT NULL;
CREATE INDEX recordings_sample ON recordings(workspace_id, sample) WHERE sample IS NOT NULL;

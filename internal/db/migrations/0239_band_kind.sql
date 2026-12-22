-- A band of one, and a duo (E95): Band aanvragen offers "Band" or "Solo of
-- duo". The kind is a manual choice that only sets the invite's preset tier
-- (invaller for a solo or duo) and the first words; every count rule
-- follows the number of lids. Changeable in Band → Instellingen.
ALTER TABLE band_requests ADD COLUMN kind TEXT NOT NULL DEFAULT 'band' CHECK (kind IN ('band', 'solo'));
ALTER TABLE workspaces ADD COLUMN kind TEXT NOT NULL DEFAULT 'band' CHECK (kind IN ('band', 'solo'));

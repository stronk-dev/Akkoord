-- The page per musician in Scene (DESIGN §6.6, U65). All off or empty by
-- default; only the person sets them (PUT /api/me/muzikantkaart).
--
-- levels_json: an optional level per instrument on the card, in words:
--   {"<instrument>": {"step": "leert|speelt|podium|ervaren", "line": "…"}}
--   never a number, a line of at most 60 characters.
-- sample_release: "Zo klinkt het", one live release of a band shown on the
--   card, played to signed-in people the release itself admits.
ALTER TABLE musician_cards ADD COLUMN levels_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE musician_cards ADD COLUMN sample_release INTEGER REFERENCES releases(id) ON DELETE SET NULL;

-- A contact request sent from a musician's page: the name the sender sees
-- for the person (the card's), so the request never names a band the card
-- does not show. Empty: "Naam · Band" of the member, as before.
ALTER TABLE contact_requests ADD COLUMN to_label TEXT NOT NULL DEFAULT '';

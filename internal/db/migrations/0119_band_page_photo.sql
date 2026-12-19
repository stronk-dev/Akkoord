-- The band page's member list (DESIGN §6.6): a member who shows their name
-- may also show their band-member picture, on the signed-in band page and the
-- public page. Off by default and only the member sets it (PUT /api/band/page/name).
ALTER TABLE band_page_names ADD COLUMN photo INTEGER NOT NULL DEFAULT 0;

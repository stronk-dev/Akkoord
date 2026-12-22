-- Deel met de band (E42, DESIGN §7.0c): the member put the playlist Akkoord
-- made for a setlist on that set, so bandmates open it in Spotify without a
-- link of their own. NULL: not shared. The share lives on the member's own
-- playlist row, so it goes with it: unlinking, an ended link, account
-- deletion and switching the feature off remove it at once.
ALTER TABLE provider_playlists ADD COLUMN shared_at INTEGER;

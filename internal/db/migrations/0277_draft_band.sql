-- A band that waits for the admin (A2 M36, band leader's decision 25 Dec 2026,
-- "Alvast klaarzetten, privé"). Whoever asked for a band may set it up while
-- the request waits: songs, a set and the first date. It stays private until
-- the admin approves: no invites, share links, public pages or live.
--
-- workspaces.draft    1 while the request waits; approval sets it to 0; 2
--                     when the request was refused or lapsed: read-only and
--                     deleted after 30 days (band_closures), shown with the
--                     admin's note (status_reason keeps its CHECK list)
-- workspaces.live_at  unix s: when the admin approved a band that waited as
--                     a draft (the founding week counts from here)
ALTER TABLE workspaces ADD COLUMN draft INTEGER NOT NULL DEFAULT 0;
ALTER TABLE workspaces ADD COLUMN live_at INTEGER;

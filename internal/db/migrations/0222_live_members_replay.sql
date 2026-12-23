-- Watching a band night's stream back (P0-34). The archived video stays a
-- private tray item of the streamer; whoever could watch the stream within
-- the band (lids and invallers, aanhang when the audience included them)
-- may play it back from the night until the streamer withdraws it here.
ALTER TABLE live_streams ADD COLUMN members_replay INTEGER NOT NULL DEFAULT 1;

-- The band leader removed the rights feature (16 Dec 2026): credits and splits per song, Buma/Stemra registration,
-- ISRC per take and the Buma setlist of a gig. 0037 created only its own
-- tables (no columns on shared tables), so dropping them removes it all;
-- their indexes go with them.
DROP TABLE IF EXISTS credit_accepts;
DROP TABLE IF EXISTS credit_lines;
DROP TABLE IF EXISTS credit_sets;
DROP TABLE IF EXISTS song_rights;
DROP TABLE IF EXISTS take_rights;
DROP TABLE IF EXISTS played_buma;

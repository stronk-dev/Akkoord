-- Kijklinks (I12, E79): an unlisted audience for one night or one home
-- stream, made by a lid of the band (or the host of a personal night, or the
-- streamer at home). Whoever has the link watches as a viewer without an
-- account. Only the SHA-256 of the token is kept. A link ends on its date or
-- when revoked; the date follows the night: the morning after (06:00 local),
-- or the end of the 7th or 30th day after it. A home stream counts from the
-- day the link was made. A link made in a home stream's start panel waits
-- with home_account set until that account's next home stream gets its first
-- signal, which takes it (stream_id set, home_account cleared).
CREATE TABLE kijklinks (
 id INTEGER PRIMARY KEY,
 event_id INTEGER REFERENCES events(id) ON DELETE CASCADE,
 stream_id INTEGER REFERENCES live_streams(id) ON DELETE CASCADE,
 home_account INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
 made_by INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
 label TEXT NOT NULL,
 term TEXT NOT NULL CHECK (term IN ('night','7d','30d')),
 token_hash TEXT NOT NULL UNIQUE,
 day TEXT NOT NULL,
 until_at INTEGER NOT NULL,
 created_at INTEGER NOT NULL,
 revoked_at INTEGER,
 CHECK ((event_id IS NOT NULL) + (stream_id IS NOT NULL) + (home_account IS NOT NULL) = 1)
);
CREATE INDEX kijklinks_event ON kijklinks(event_id) WHERE event_id IS NOT NULL;
CREATE INDEX kijklinks_stream ON kijklinks(stream_id) WHERE stream_id IS NOT NULL;
CREATE INDEX kijklinks_home ON kijklinks(home_account) WHERE home_account IS NOT NULL;
-- The night moved: the link follows its date.
CREATE TRIGGER kijklink_day AFTER UPDATE OF day ON events WHEN new.day IS NOT old.day BEGIN
 UPDATE kijklinks SET day=new.day,until_at=CASE term
  WHEN 'night' THEN unixepoch(new.day,'+1 day','+6 hours','utc')
  WHEN '7d' THEN unixepoch(new.day,'+8 days','utc')
  ELSE unixepoch(new.day,'+31 days','utc') END
 WHERE event_id=new.id;
END;

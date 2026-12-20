-- Where a recording comes from (K27, docs/TRACKS.md): its origin, next to
-- its kind. The kind says what the file is to the pipeline (a night's
-- recording, a loose take, a song track); the origin says what it is to the
-- band, and shapes its dot on the song's growth line.
--
-- origin   repetitie | optreden | jam | soundcheck   an evening (kind session, takes too)
--          studio                                    a studio day (home or stem)
--          idee | thuis                              an idea or a home take (home or stem)
--          les                                       a lesson: personal, never shared with the band
--          referentie                                the original (kind original)
--          ''                                        a play-along track (backing, karaoke)
-- master   a take or own recording the band chose as the master for a release.
--
-- Existing rows: a session (and every take of it) follows its event (an
-- optreden stays one, anything else a repetitie; a take without its own event
-- follows its source's); a home take with a song is thuis, without one an
-- idee; stems are studio; the original is the referentie.
ALTER TABLE recordings ADD COLUMN origin TEXT NOT NULL DEFAULT ''
  CHECK (origin IN ('', 'repetitie', 'optreden', 'jam', 'soundcheck', 'studio', 'idee', 'thuis', 'les', 'referentie'));
ALTER TABLE recordings ADD COLUMN master INTEGER NOT NULL DEFAULT 0;

UPDATE recordings SET origin = CASE
  WHEN kind = 'session' THEN CASE
    WHEN coalesce(
      (SELECT e.kind FROM events e WHERE e.id = recordings.event_id),
      (SELECT e.kind FROM recordings s JOIN events e ON e.id = s.event_id WHERE s.id = recordings.source_id),
      '') = 'optreden' THEN 'optreden'
    ELSE 'repetitie' END
  WHEN kind = 'home' THEN CASE WHEN song_id IS NOT NULL THEN 'thuis' ELSE 'idee' END
  WHEN kind = 'stem' THEN 'studio'
  WHEN kind = 'original' THEN 'referentie'
  ELSE '' END;

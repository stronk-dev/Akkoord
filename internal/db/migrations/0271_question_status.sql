-- Vraag het de band ends somewhere (W34, DESIGN §6.6): the visitor who asked
-- keeps a private code (only its hash is stored) that opens a status page on
-- /avond; a lid may answer once in a short text shown there, and may make
-- the question a gig (*Maak er een optreden van*), a voorstel in the band's
-- planner linked here. The code, answer and link go with the question when
-- it is removed or purged after 90 days.
ALTER TABLE band_questions ADD COLUMN code_hash BLOB;
ALTER TABLE band_questions ADD COLUMN answer    TEXT    NOT NULL DEFAULT '';
ALTER TABLE band_questions ADD COLUMN answer_at INTEGER;
ALTER TABLE band_questions ADD COLUMN event_id  INTEGER REFERENCES events(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX band_questions_code ON band_questions(code_hash) WHERE code_hash IS NOT NULL;

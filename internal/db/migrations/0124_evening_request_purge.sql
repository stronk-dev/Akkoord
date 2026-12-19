-- An evening request that is simply over keeps the organiser's details no
-- longer than the term in store.EveningKeepDays (U73): the purge blanks the
-- same fields as the organiser's own delete (0123) and sets deleted_at too.
-- purged_at (unix s) tells the bands that answered "Verlopen; gegevens
-- gewist" instead of "Verwijderd door de organisator". The number is a
-- placeholder.
ALTER TABLE evening_requests ADD COLUMN purged_at INTEGER;

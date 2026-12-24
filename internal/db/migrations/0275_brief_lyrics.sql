-- Real lyrics on a personal link (W85; AGENTS.md rule 1, band leader's
-- decision 24 Dec 2026): a lid may tick *Met echte tekst* when making one
-- person's brief, and only that link then shows the song text instead of
-- scat. Always 0 on a link for crew or the room (person = ''). Revoking or
-- replacing the link deletes the row, and with it the tick.
ALTER TABLE event_brief_links ADD COLUMN lyrics INTEGER NOT NULL DEFAULT 0 CHECK (lyrics IN (0, 1));

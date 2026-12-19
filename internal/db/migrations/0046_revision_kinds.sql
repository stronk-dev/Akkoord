-- Labelled revisions with the grips (docs/UX.md §4b3 (edit model), decision 3, DESIGN §5).
--
-- kind:       what the change was: text, transpose, grips, status, restore or
--             import. The 10-minute same-author merge only merges a save
--             into a head of the same kind without a label.
-- label:      an optional summary ("Getransponeerd −2", "Teruggezet naar …").
-- sheet_json: the song's grepenset ({"chords":[…]}) as it was in this
--             revision, saved in the same transaction as the text. NULL means
--             unknown: every revision before this migration. Restoring such a
--             revision keeps the current grips.
ALTER TABLE revisions ADD COLUMN kind TEXT NOT NULL DEFAULT 'text'
  CHECK (kind IN ('text', 'transpose', 'grips', 'status', 'restore', 'import'));
ALTER TABLE revisions ADD COLUMN label TEXT NOT NULL DEFAULT '';
ALTER TABLE revisions ADD COLUMN sheet_json TEXT CHECK (sheet_json IS NULL OR json_valid(sheet_json));

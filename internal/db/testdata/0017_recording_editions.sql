-- A band edition is an independent recording. Deleting its source only
-- severs the link. Allow one active edition per source.
ALTER TABLE recordings ADD COLUMN source_id INTEGER REFERENCES recordings(id) ON DELETE SET NULL;
ALTER TABLE recordings ADD COLUMN source_rev INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX recording_edition ON recordings(source_id) WHERE state = 'published';

-- Earlier versions shared the source file itself. Keep it as a private draft.
UPDATE recordings SET state = 'draft', rev = rev + 1 WHERE state = 'published';
CREATE TRIGGER no_raw_publication BEFORE UPDATE OF state ON recordings
WHEN NEW.state = 'published' AND OLD.state != 'published'
BEGIN
  SELECT RAISE(ABORT, 'publish a separate chapter edition');
END;

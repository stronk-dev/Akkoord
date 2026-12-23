-- The same band imported twice (V08): besides the manifest digest, an
-- import keeps the SHA-256 of its content, the manifest without the source's
-- own omission counts, so a fresh bundle of the same band (whose counts of
-- what stayed behind may differ) or a re-export of the imported band is
-- refused too. Deleting the band deletes the row. Only a digest, never
-- content. Provisional number: allocated at integration.
ALTER TABLE band_imports ADD COLUMN content_sha256 TEXT CHECK (content_sha256 IS NULL OR length(content_sha256) = 64);
CREATE UNIQUE INDEX band_imports_content ON band_imports(content_sha256) WHERE content_sha256 IS NOT NULL;

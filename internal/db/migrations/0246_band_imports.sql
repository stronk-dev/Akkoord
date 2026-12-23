-- A band restored from a band bundle (import-band, V06): one row per
-- imported band, keyed by the SHA-256 of the bundle's manifest, so the same
-- bundle is imported at most once on this server. Deleting the band deletes
-- the row, so a deliberate re-import stays possible. Only the digest and a
-- time, never names, content or source ids. Provisional number: allocated
-- at integration.
CREATE TABLE band_imports (
  workspace_id    INTEGER NOT NULL PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  manifest_sha256 TEXT    NOT NULL UNIQUE CHECK (length(manifest_sha256) = 64),
  imported_at     INTEGER NOT NULL
);

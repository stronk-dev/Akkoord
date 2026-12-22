-- The recovery sheet (DESIGN §9, "The recovery sheet"): per backup.key
-- (by its fingerprint, never the key) when the sheet was first served and
-- when an admin confirmed it by typing back its check code. After the
-- confirmation the sheet is never served again; the backup counts in Basis
-- only once the current key's sheet is confirmed.
CREATE TABLE backup_recovery (
 key_id TEXT PRIMARY KEY,
 served_at INTEGER,
 confirmed_at INTEGER,
 confirmed_by INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
 confirmed_name TEXT NOT NULL DEFAULT ''
);

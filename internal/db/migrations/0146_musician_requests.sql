-- An empty region identifies the original band requests.
ALTER TABLE band_requests ADD COLUMN region TEXT NOT NULL DEFAULT '';
ALTER TABLE band_requests ADD COLUMN instruments_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE band_requests ADD COLUMN known TEXT NOT NULL DEFAULT '';

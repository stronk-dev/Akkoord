-- "Ik wil meespelen" on a public night page (/uitagenda/{id}): a musician's
-- account request may carry that night, the instrument chosen for it and the
-- moment the house rules were ticked. When the account is made, it signs up
-- to play (waiting for the host, as every new account) and the host is told.
-- A deleted night clears the link; the request itself stays.
ALTER TABLE band_requests ADD COLUMN event_id INTEGER REFERENCES events(id) ON DELETE SET NULL;
ALTER TABLE band_requests ADD COLUMN event_instrument TEXT NOT NULL DEFAULT '';
ALTER TABLE band_requests ADD COLUMN event_rules_at INTEGER;

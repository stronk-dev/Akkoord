-- A host without a band runs a vaste avond too (personal evenings, 0155):
-- the schedule then belongs to the organiser's account, as its dates do.
-- db.go lifts NOT NULL on the band key before this check.
ALTER TABLE event_series ADD COLUMN owner_account INTEGER REFERENCES accounts(id) ON DELETE CASCADE
  CHECK ((workspace_id IS NULL) = (owner_account IS NOT NULL) AND (owner_account IS NULL OR cadence='monthly_weekday'));
CREATE INDEX personal_series ON event_series(owner_account) WHERE owner_account IS NOT NULL;

-- Personal evenings use the same event, answer, report and notice ids as band jams.
-- db.go lifts NOT NULL on the band keys and the answering member before these checks.
ALTER TABLE events ADD COLUMN owner_account INTEGER REFERENCES accounts(id) ON DELETE CASCADE
  CHECK ((workspace_id IS NULL) = (owner_account IS NOT NULL) AND (owner_account IS NULL OR kind='repetitie'));
ALTER TABLE events ADD COLUMN host_name TEXT NOT NULL DEFAULT '';
ALTER TABLE events ADD COLUMN venue TEXT NOT NULL DEFAULT '';
ALTER TABLE events ADD COLUMN city TEXT NOT NULL DEFAULT '';
CREATE INDEX personal_nights ON events(owner_account,day) WHERE owner_account IS NOT NULL;
ALTER TABLE invaller_requests ADD COLUMN owner_account INTEGER REFERENCES accounts(id) ON DELETE CASCADE
  CHECK ((workspace_id IS NULL) = (owner_account IS NOT NULL) AND (owner_account IS NULL OR kind='jam'));
CREATE INDEX personal_calls ON invaller_requests(owner_account,created_at) WHERE owner_account IS NOT NULL;

-- The financial ledger uses durable profile references: a positive member id
-- or the negative of a scene person id. No account id is sent to participants.
CREATE TABLE scene_people (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER UNIQUE REFERENCES accounts(id) ON DELETE SET NULL,
  name TEXT NOT NULL
);

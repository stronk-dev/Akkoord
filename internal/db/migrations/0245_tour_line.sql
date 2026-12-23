-- The line on top of Vandaag that offers the tour (I20 F18, design §5.1).
-- One row per account and membership (member 0: the account without a band)
-- once something about the line is known; no row means a membership that
-- came after this migration, which gets the line for its role.
--   existing   the membership or account was there before the tour came
--              (leader, 22 Dec 2026: existing members get the line once,
--              "Nieuw: een rondleiding in korte hoofdstukken")
--   hidden_at  × on the line, or (for an existing one) the tour opened from
--              it; the line does not come back for this membership
-- Only keys and times, never content. Provisional number: allocated at
-- integration.
CREATE TABLE tour_line (
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  member     INTEGER NOT NULL DEFAULT 0,
  existing   INTEGER NOT NULL DEFAULT 0 CHECK (existing IN (0, 1)),
  hidden_at  INTEGER, -- unix ms
  PRIMARY KEY (account_id, member)
) WITHOUT ROWID;

INSERT INTO tour_line(account_id, member, existing) SELECT id, 0, 1 FROM accounts;
INSERT OR IGNORE INTO tour_line(account_id, member, existing)
  SELECT account_id, id, 1 FROM members WHERE account_id IS NOT NULL;

-- A membership that goes takes its line with it (a reused member id starts fresh).
CREATE TRIGGER tour_line_member_gone AFTER DELETE ON members
BEGIN
  DELETE FROM tour_line WHERE member = OLD.id;
END;

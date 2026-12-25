-- One personal afwezig (M27, band leader 25 Dec 2026: "Ja, voor al je
-- bands"): a person enters a period away once (Ik → Mijn agenda); it counts
-- as kan niet in every band and for invalwerk. One row per range of days
-- (day_from..day_to, inclusive, local dates); overlapping or touching ranges
-- are merged on save. Nothing is written into availability: the planner
-- derives it on read, like a booking in another band, and a band sees only
-- "afwezig" (never the period or a reason). Rows whose last day has passed
-- are deleted by the sweep.
CREATE TABLE away_ranges (
  id         INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  day_from   TEXT    NOT NULL,
  day_to     TEXT    NOT NULL,
  created_at INTEGER NOT NULL, -- unix ms
  CHECK (day_to >= day_from)
);
CREATE INDEX away_ranges_account ON away_ranges(account_id, day_from);
-- Per band "Telt hier niet": the person's afwezig does not count in this band.
ALTER TABLE members ADD COLUMN away_off INTEGER NOT NULL DEFAULT 0;

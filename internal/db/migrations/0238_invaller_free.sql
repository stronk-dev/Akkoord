-- Vrij voor invalwerk (E94, DESIGN §10.11): a person on the invallerlijst
-- marks dates free for dep work (Ik → Muzikantkaart → Invallerlijst), off
-- by default. One row per range of days (day_from..day_to, inclusive,
-- local dates); overlapping or touching ranges are merged on save. What a
-- band sees is derived on read: only the marked days that are still free in
-- both day parts across all the person's bands, while they are on the list.
-- Rows whose last day has passed are deleted by the sweep.
CREATE TABLE invaller_free (
  id         INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  day_from   TEXT    NOT NULL,
  day_to     TEXT    NOT NULL,
  created_at INTEGER NOT NULL, -- unix ms
  CHECK (day_to >= day_from)
);
CREATE INDEX invaller_free_account ON invaller_free(account_id, day_from);

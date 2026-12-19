-- The setlists a member has opened (UX §4ad, a newcomer's Begin hier: the row
-- "De set voor vr 25 dec" goes once that setlist was opened). The first
-- opening is kept; nothing else reads it.
CREATE TABLE setlist_seen (
  member_id  INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  setlist_id INTEGER NOT NULL REFERENCES setlists(id) ON DELETE CASCADE,
  seen_at    INTEGER NOT NULL, -- unix s
  PRIMARY KEY (member_id, setlist_id)
) WITHOUT ROWID;

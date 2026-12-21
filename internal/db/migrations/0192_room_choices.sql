-- Empty by default. Only synthetic rehearsal fixtures opt in.
CREATE TABLE venue_pilot (
  workspace_id INTEGER PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE
);
CREATE TABLE venue_choices (
  event_id INTEGER PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
  rev INTEGER NOT NULL,
  phase TEXT NOT NULL CHECK(phase IN ('pending','confirmed','lost')),
  room TEXT NOT NULL CHECK(room IN ('A','B')),
  label TEXT NOT NULL,
  day TEXT NOT NULL,
  part TEXT NOT NULL,
  start TEXT NOT NULL,
  until TEXT NOT NULL,
  amount INTEGER NOT NULL,
  deadline TEXT NOT NULL,
  checked_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
  wbw INTEGER UNIQUE REFERENCES wbw_expenses(id) ON DELETE SET NULL,
  pot INTEGER UNIQUE REFERENCES pot_entries(id) ON DELETE SET NULL,
  CHECK(wbw IS NULL OR pot IS NULL)
);
CREATE INDEX venue_slot ON venue_choices(room,day,start,until) WHERE phase='confirmed';
CREATE TRIGGER venue_void AFTER UPDATE OF deleted_at ON wbw_expenses WHEN NEW.deleted_at IS NOT NULL
BEGIN
  UPDATE venue_choices SET wbw=NULL, rev=rev+1 WHERE wbw=NEW.id;
END;

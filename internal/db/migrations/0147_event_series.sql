-- A schedule groups independent planner events. Its anchor survives moving
-- or deleting any occurrence, including the first one.
CREATE TABLE event_series (
    id INTEGER PRIMARY KEY,
    workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    anchor_day TEXT NOT NULL,
    cadence TEXT NOT NULL CHECK (cadence IN ('monthly_weekday')),
    occurrences INTEGER NOT NULL CHECK (occurrences BETWEEN 2 AND 12)
);
ALTER TABLE events ADD COLUMN series_id INTEGER REFERENCES event_series(id) ON DELETE SET NULL;
CREATE INDEX events_series ON events(series_id) WHERE series_id IS NOT NULL;
CREATE TRIGGER event_series_empty AFTER DELETE ON events WHEN OLD.series_id IS NOT NULL
BEGIN
    DELETE FROM event_series WHERE id = OLD.series_id AND NOT EXISTS
        (SELECT 1 FROM events WHERE series_id = OLD.series_id);
END;

-- Archiving a session by hand (library v2, docs/UX.md §4d). A session is a
-- night: the recordings with the same (day, part, planner event), keyed as
-- store.NightKey ("n<day>_<part>_<event>", event 0 without one). Any lid
-- archives a night when the band no longer needs it, and anyone brings it
-- back. Nothing is deleted: the night moves to the library's Archief and its
-- takes leave the song's lists (Opnames panel, setlist Luisteren, Meespelen),
-- except those someone kept, made a favourite or picked as the reference.
-- Replaces the age rule (older than 182 days and not kept), which is gone.
CREATE TABLE archived_nights (
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  night        TEXT    NOT NULL,
  archived_by  INTEGER REFERENCES members(id) ON DELETE SET NULL,
  archived_at  INTEGER NOT NULL, -- unix ms
  PRIMARY KEY (workspace_id, night)
);

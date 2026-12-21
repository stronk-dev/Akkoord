-- Band plans have no event. A gig inherits one until the first local edit.
CREATE TABLE new_stage_plots (
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  event_id     INTEGER REFERENCES events(id) ON DELETE CASCADE,
  body_json    TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(body_json)),
  rev          INTEGER NOT NULL DEFAULT 1,
  updated_by   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  updated_at   INTEGER NOT NULL DEFAULT (unixepoch())
);
INSERT INTO new_stage_plots(workspace_id, body_json, rev, updated_by, updated_at)
  SELECT workspace_id, body_json, rev, updated_by, updated_at FROM stage_plots;
DROP TABLE stage_plots;
ALTER TABLE new_stage_plots RENAME TO stage_plots;
CREATE UNIQUE INDEX stage_plot_scope ON stage_plots(workspace_id, coalesce(event_id,0));

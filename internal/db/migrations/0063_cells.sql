-- Every band has exactly one home. A second node needs explicit routing
-- and a migration before it can be enabled (TOPOLOGY section 6).
CREATE TABLE cells (
  id TEXT PRIMARY KEY NOT NULL CHECK (id = 'local')
) WITHOUT ROWID;
INSERT INTO cells(id) VALUES ('local');

CREATE TABLE band_cells (
  workspace_id INTEGER PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  cell_id TEXT NOT NULL REFERENCES cells(id)
);
INSERT INTO band_cells(workspace_id, cell_id) SELECT id, 'local' FROM workspaces;
CREATE TRIGGER band_cell_after_create AFTER INSERT ON workspaces
BEGIN
  INSERT INTO band_cells(workspace_id, cell_id) VALUES (NEW.id, 'local');
END;

-- A personal item has a song or a synced collection. Deleting a collection
-- detaches the link, leaving the member's note, order and completion intact.
CREATE TABLE work_sources (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    member_id    INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    song_id      INTEGER REFERENCES songs(id) ON DELETE CASCADE,
    sheet_id     INTEGER REFERENCES voicing_sheets(id) ON DELETE SET NULL,
    section      TEXT NOT NULL DEFAULT '',
    note         TEXT NOT NULL DEFAULT '',
    pos          INTEGER NOT NULL DEFAULT 0,
    created_at   INTEGER NOT NULL,
    done_at      INTEGER,
    part_key     TEXT NOT NULL DEFAULT '',
    part_label   TEXT NOT NULL DEFAULT '',
    instrument   TEXT NOT NULL DEFAULT '',
    change       TEXT NOT NULL DEFAULT '',
    shapes       TEXT NOT NULL DEFAULT '',
    CHECK (song_id IS NULL OR sheet_id IS NULL)
);
INSERT INTO work_sources (id,workspace_id,member_id,song_id,section,note,pos,created_at,done_at)
    SELECT id,workspace_id,member_id,song_id,section,note,pos,created_at,done_at FROM work_items;
DROP TABLE work_items;
ALTER TABLE work_sources RENAME TO work_items;
CREATE INDEX work_items_member ON work_items(member_id,done_at);
CREATE INDEX work_items_sheet ON work_items(sheet_id) WHERE sheet_id IS NOT NULL;

-- Small member-scoped receipts outlive deletion of the item. A lost
-- acknowledgement cannot bring a deleted or completed task back to life.
CREATE TABLE work_receipts (
    member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    token TEXT NOT NULL,
    item_id INTEGER NOT NULL,
    PRIMARY KEY (member_id, token)
) WITHOUT ROWID;

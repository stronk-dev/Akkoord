-- Vervangen door (DESIGN §9, Machines): every duty of a machine goes to
-- another machine. The stored objects of recordings and the sealed
-- database backups are copied and checked one by one, the catalogue is
-- built on the new machine and checked with the canary queries, and each
-- duty moves in one step once its part is there; processing kinds follow
-- last. At most one move at a time. The list of objects grows while the
-- move runs: objects stored meanwhile join it before each switch. Nothing
-- here names a band, a person or a title.
CREATE TABLE machine_moves (
    id INTEGER PRIMARY KEY,
    from_machine TEXT NOT NULL REFERENCES machines(id) ON DELETE CASCADE,
    to_machine TEXT NOT NULL REFERENCES machines(id) ON DELETE CASCADE,
    target TEXT NOT NULL DEFAULT '',
    -- copying: the copy runs; failed: some objects did not check out and
    -- the switch waits for the admin; done: every duty moved; stopped;
    -- cleaning: Kopieën opruimen deletes what a stopped move left on the
    -- new machine, then the move is stopped again.
    state TEXT NOT NULL CHECK(state IN ('copying','failed','done','stopped','cleaning')),
    reason TEXT NOT NULL DEFAULT '',
    -- the new machine was asked to build the catalogue: its datasets go
    -- with Kopieën opruimen
    catalogue INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    finished_at INTEGER NOT NULL DEFAULT 0,
    CHECK(from_machine <> to_machine)
);
CREATE UNIQUE INDEX machine_moves_open ON machine_moves(state IN ('copying','failed','cleaning')) WHERE state IN ('copying','failed','cleaning');

CREATE TABLE machine_move_objects (
    move_id INTEGER NOT NULL REFERENCES machine_moves(id) ON DELETE CASCADE,
    object_key TEXT NOT NULL,
    -- what the key belongs to, to read it from this server when the copy
    -- on the old machine does not match: audio | parts | media | card; or
    -- in the machine's backups folder: backup, a sealed database snapshot,
    -- or bfile, the sealed copy of a recording or media file
    kind TEXT NOT NULL CHECK(kind IN ('audio','parts','media','card','backup','bfile')),
    -- the object's id in its table; for backup and bfile when it was made
    ref INTEGER NOT NULL,
    -- of the original; of the sealed object for a backup; of the file it
    -- seals for a bfile (checked by unsealing it on this server)
    size INTEGER NOT NULL CHECK(size > 0),
    digest TEXT NOT NULL,
    -- todo; done (on the new machine and checked); missing (not on the old
    -- machine either, or a backup that no longer matched there); failed
    -- (did not check out); gone (deleted meanwhile, or cleaned up)
    state TEXT NOT NULL DEFAULT 'todo' CHECK(state IN ('todo','done','missing','failed','gone')),
    tries INTEGER NOT NULL DEFAULT 0,
    reason TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (move_id, object_key)
);

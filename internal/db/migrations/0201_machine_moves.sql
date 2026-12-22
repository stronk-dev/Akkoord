-- Vervangen door (DESIGN §9, Machines): the stored objects of a data class
-- go from the machine that holds it to another machine, copied and checked
-- one by one, then the duty moves in one step. At most one move at a time.
-- The list of objects is fixed when the move starts; objects added later
-- join it before the switch. Nothing here names a band, a person or a title.
CREATE TABLE machine_moves (
    id INTEGER PRIMARY KEY,
    class TEXT NOT NULL CHECK(class = 'recordings'),
    from_machine TEXT NOT NULL REFERENCES machines(id) ON DELETE CASCADE,
    to_machine TEXT NOT NULL REFERENCES machines(id) ON DELETE CASCADE,
    target TEXT NOT NULL,
    -- copying: the copy runs; failed: some objects did not check out and
    -- the switch waits for the admin; done: the duty moved; stopped.
    state TEXT NOT NULL CHECK(state IN ('copying','failed','done','stopped')),
    reason TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    finished_at INTEGER NOT NULL DEFAULT 0,
    CHECK(from_machine <> to_machine)
);
CREATE UNIQUE INDEX machine_moves_open ON machine_moves(class) WHERE state IN ('copying','failed');

CREATE TABLE machine_move_objects (
    move_id INTEGER NOT NULL REFERENCES machine_moves(id) ON DELETE CASCADE,
    object_key TEXT NOT NULL,
    -- what the key belongs to, to read it from this server when the copy
    -- on the old machine does not match: audio | parts | media | card
    kind TEXT NOT NULL CHECK(kind IN ('audio','parts','media','card')),
    ref INTEGER NOT NULL,
    size INTEGER NOT NULL CHECK(size > 0),
    digest TEXT NOT NULL,
    -- todo; done (on the new machine and checked); missing (not on the old
    -- machine either); failed (did not check out); gone (deleted meanwhile)
    state TEXT NOT NULL DEFAULT 'todo' CHECK(state IN ('todo','done','missing','failed','gone')),
    tries INTEGER NOT NULL DEFAULT 0,
    reason TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (move_id, object_key)
);

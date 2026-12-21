-- Only the host knows how to resolve a space id to a writable root.
CREATE TABLE machine_folders (
    machine_id TEXT NOT NULL REFERENCES machines(id) ON DELETE CASCADE,
    class TEXT NOT NULL CHECK(class IN ('catalogue','recordings','backups')),
    space_id TEXT NOT NULL,
    budget_mib INTEGER NOT NULL CHECK(budget_mib > 0),
    state TEXT NOT NULL,
    empty INTEGER NOT NULL DEFAULT 0,
    rev INTEGER NOT NULL,
    PRIMARY KEY(machine_id, class)
);

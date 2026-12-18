-- Database backups as a data class a machine can hold (DESIGN §9,
-- "Backups on a machine"). The app takes a consistent snapshot of this
-- database, seals it together with the key files outside the database under
-- backup.key (which never leaves this host) and ships it as one opaque
-- object to the machine with the duty 'class:backups'.
INSERT INTO placement(subject, mode, fallback_s) VALUES ('class:backups', 'app', 0);

-- One row per snapshot the machine confirmed (size and checksum of the
-- sealed object, read back by the machine on commit). db_sha256 and schema
-- describe the database inside, so an unchanged database is not shipped
-- again and a restore can be checked against what was sent.
CREATE TABLE db_backups (
 key TEXT PRIMARY KEY,
 machine_id TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 bytes INTEGER NOT NULL CHECK (bytes > 0),
 sha256 TEXT NOT NULL,
 db_bytes INTEGER NOT NULL,
 db_sha256 TEXT NOT NULL,
 schema INTEGER NOT NULL
);
CREATE INDEX db_backups_machine ON db_backups(machine_id, created_at);

-- Requests from `akkoord admin backup` to the running server, which alone
-- holds the machine link: take a backup now, or fetch a snapshot into the
-- server's restore folder for a restore drill.
CREATE TABLE db_backup_requests (
 id INTEGER PRIMARY KEY,
 kind TEXT NOT NULL CHECK (kind IN ('run', 'fetch')),
 snapshot TEXT NOT NULL DEFAULT '',
 state TEXT NOT NULL DEFAULT 'queued' CHECK (state IN ('queued', 'done', 'failed')),
 detail TEXT NOT NULL DEFAULT '',
 created_at INTEGER NOT NULL,
 done_at INTEGER NOT NULL DEFAULT 0
);

-- Backups to a folder on this server (DESIGN §9, "Backups to a folder").
-- The folder itself is a server setting (backup_folder). Its database
-- snapshots are db_backups rows with machine_id 'folder'. These two tables
-- are the manifest of the recordings and media files it holds: each file
-- once per content, sealed under backup.key, so a run copies only what is
-- new or changed and a check can find a damaged copy.

-- What each live file was at its last copy: size and modification time to
-- skip it next time, its SHA-256 and the sealed object that holds it.
CREATE TABLE backup_files (
 dest TEXT NOT NULL,
 class TEXT NOT NULL CHECK (class IN ('recordings', 'media')),
 name TEXT NOT NULL,
 bytes INTEGER NOT NULL,
 mtime INTEGER NOT NULL,
 sha256 TEXT NOT NULL,
 obj TEXT NOT NULL,
 PRIMARY KEY (dest, class, name)
);
CREATE INDEX backup_files_obj ON backup_files(dest, obj);

-- One row per sealed object in the folder. orphaned_at: when no live file
-- referred to it any more; it is deleted once every snapshot that may still
-- refer to it is gone.
CREATE TABLE backup_objects (
 dest TEXT NOT NULL,
 obj TEXT NOT NULL,
 bytes INTEGER NOT NULL,
 sha256 TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 verified_at INTEGER NOT NULL DEFAULT 0,
 orphaned_at INTEGER,
 PRIMARY KEY (dest, obj)
);

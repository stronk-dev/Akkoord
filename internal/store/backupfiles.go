package store

import (
	"context"
	"database/sql"
	"encoding/json"
)

// Backups to a folder on this server (migration 0207, DESIGN §9): the
// folder setting and the manifest of the recordings and media files it
// holds. dest is "folder" for the folder (a machine id may follow, E22).

const backupFolderKey = "backup_folder"

// BackupFolderSetting is where folder backups go.
type BackupFolderSetting struct {
	Path string `json:"path"`
	At   int64  `json:"at"`
}

// BackupFolder reads the setting (Path "" when none).
func (s *Store) BackupFolder(ctx context.Context) BackupFolderSetting {
	var v BackupFolderSetting
	if raw := s.Setting(ctx, backupFolderKey); raw != "" {
		json.Unmarshal([]byte(raw), &v)
	}
	return v
}

// SetBackupFolder stores the folder ("" stops folder backups) and logs it.
// The manifest of the previous folder is forgotten; the files in it stay.
func (s *Store) SetBackupFolder(ctx context.Context, a Actor, path string) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		val := ""
		if path != "" {
			b, _ := json.Marshal(BackupFolderSetting{Path: path, At: s.clock()})
			val = string(b)
		}
		// A new or no folder: what the old one holds is no longer known here.
		for _, q := range []string{`DELETE FROM backup_files WHERE dest='folder'`, `DELETE FROM backup_objects WHERE dest='folder'`, `DELETE FROM db_backups WHERE machine_id='folder'`, `DELETE FROM server_settings WHERE key='backup_folder_check'`} {
			if _, err := tx.ExecContext(ctx, q); err != nil {
				return err
			}
		}
		if err := s.setSetting(ctx, tx, backupFolderKey, val); err != nil {
			return err
		}
		action := "backup folder"
		if path == "" {
			action = "backup folder off"
		}
		return s.logTx(ctx, tx, a, action, "", path)
	})
}

// BackupCheck is the last Hersteltest of one backup target: "folder", a
// machine's id or the S3 bucket's dest (and "machine", the single machine
// of before), as JSON ("" when none ran).
func (s *Store) BackupCheck(ctx context.Context, kind string) string {
	return s.Setting(ctx, backupCheckKey(kind))
}

// SetBackupCheck stores it.
func (s *Store) SetBackupCheck(ctx context.Context, kind string, v any) error {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	return s.setSetting(ctx, nil, backupCheckKey(kind), string(b))
}

// backupCheckKey: "folder" and the single machine of before (kind
// "machine") keep their keys; every other target (a machine's id, the S3
// bucket's dest) has its own.
func backupCheckKey(kind string) string {
	switch kind {
	case "machine":
		return "backup_machine_check"
	case "folder":
		return "backup_folder_check"
	}
	return "backup_check:" + kind
}

const backupS3Key = "backup_s3"

// BackupS3Setting: the S3 bucket the server is configured with also keeps
// backups, under a prefix of its own (Dest names it in the manifest).
type BackupS3Setting struct {
	Dest  string `json:"dest"`
	Where string `json:"where"`
	At    int64  `json:"at"`
}

// BackupS3 reads the setting (Dest "" when off).
func (s *Store) BackupS3(ctx context.Context) BackupS3Setting {
	var v BackupS3Setting
	if raw := s.Setting(ctx, backupS3Key); raw != "" {
		json.Unmarshal([]byte(raw), &v)
	}
	return v
}

// SetBackupS3 turns backups to the S3 bucket on (dest, where) or off
// (dest ""), and logs it. Off forgets what the bucket holds here; the
// objects there stay.
func (s *Store) SetBackupS3(ctx context.Context, a Actor, dest, where string) error {
	old := s.BackupS3(ctx)
	return s.tx(ctx, func(tx *sql.Tx) error {
		val := ""
		if dest != "" {
			b, _ := json.Marshal(BackupS3Setting{Dest: dest, Where: where, At: s.clock()})
			val = string(b)
		}
		if old.Dest != "" && old.Dest != dest {
			for _, q := range []string{`DELETE FROM backup_files WHERE dest=?`, `DELETE FROM backup_objects WHERE dest=?`, `DELETE FROM db_backups WHERE machine_id=?`} {
				if _, err := tx.ExecContext(ctx, q, old.Dest); err != nil {
					return err
				}
			}
			if _, err := tx.ExecContext(ctx, `DELETE FROM server_settings WHERE key=?`, backupCheckKey(old.Dest)); err != nil {
				return err
			}
		}
		if err := s.setSetting(ctx, tx, backupS3Key, val); err != nil {
			return err
		}
		action := "backup s3"
		if dest == "" {
			action = "backup s3 off"
		}
		return s.logTx(ctx, tx, a, action, "", where)
	})
}

// BackupFile is one live file as last copied.
type BackupFile struct {
	Class  string
	Name   string
	Bytes  int64
	Mtime  int64
	SHA256 string
	Obj    string
}

// BackupFiles lists dest's manifest.
func (s *Store) BackupFiles(ctx context.Context, dest string) ([]BackupFile, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT class,name,bytes,mtime,sha256,obj FROM backup_files WHERE dest=? ORDER BY class,name`, dest)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []BackupFile{}
	for rows.Next() {
		var f BackupFile
		if err := rows.Scan(&f.Class, &f.Name, &f.Bytes, &f.Mtime, &f.SHA256, &f.Obj); err != nil {
			return nil, err
		}
		out = append(out, f)
	}
	return out, rows.Err()
}

// PutBackupFile records a file's copy.
func (s *Store) PutBackupFile(ctx context.Context, dest string, f BackupFile) error {
	_, err := s.DB.ExecContext(ctx, `INSERT INTO backup_files(dest,class,name,bytes,mtime,sha256,obj) VALUES(?,?,?,?,?,?,?)
 ON CONFLICT(dest,class,name) DO UPDATE SET bytes=excluded.bytes, mtime=excluded.mtime, sha256=excluded.sha256, obj=excluded.obj`,
		dest, f.Class, f.Name, f.Bytes, f.Mtime, f.SHA256, f.Obj)
	return err
}

// DeleteBackupFile forgets a file that is gone from the server.
func (s *Store) DeleteBackupFile(ctx context.Context, dest, class, name string) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM backup_files WHERE dest=? AND class=? AND name=?`, dest, class, name)
	return err
}

// BackupObject is one sealed object in a folder.
type BackupObject struct {
	Obj      string
	Bytes    int64
	SHA256   string
	Created  int64
	Verified int64
	Orphaned int64
}

// BackupObjects lists dest's objects.
func (s *Store) BackupObjects(ctx context.Context, dest string) ([]BackupObject, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT obj,bytes,sha256,created_at,verified_at,coalesce(orphaned_at,0) FROM backup_objects WHERE dest=? ORDER BY obj`, dest)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []BackupObject{}
	for rows.Next() {
		var o BackupObject
		if err := rows.Scan(&o.Obj, &o.Bytes, &o.SHA256, &o.Created, &o.Verified, &o.Orphaned); err != nil {
			return nil, err
		}
		out = append(out, o)
	}
	return out, rows.Err()
}

// AddBackupObject records an object after it was written and read back.
func (s *Store) AddBackupObject(ctx context.Context, dest string, o BackupObject) error {
	_, err := s.DB.ExecContext(ctx, `INSERT INTO backup_objects(dest,obj,bytes,sha256,created_at,verified_at) VALUES(?,?,?,?,?,?)
 ON CONFLICT(dest,obj) DO UPDATE SET bytes=excluded.bytes, sha256=excluded.sha256, verified_at=excluded.verified_at, orphaned_at=NULL`,
		dest, o.Obj, o.Bytes, o.SHA256, o.Created, o.Verified)
	return err
}

// VerifiedBackupObject notes a passed check.
func (s *Store) VerifiedBackupObject(ctx context.Context, dest, obj string, at int64) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE backup_objects SET verified_at=? WHERE dest=? AND obj=?`, at, dest, obj)
	return err
}

// DropBackupObject forgets a damaged or deleted object and the file rows
// that pointed at it, so the next run copies those files again.
func (s *Store) DropBackupObject(ctx context.Context, dest, obj string) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `DELETE FROM backup_files WHERE dest=? AND obj=?`, dest, obj); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, `DELETE FROM backup_objects WHERE dest=? AND obj=?`, dest, obj)
		return err
	})
}

// MarkBackupOrphans sets orphaned_at on objects no file row refers to and
// clears it on the ones that are referred to again.
func (s *Store) MarkBackupOrphans(ctx context.Context, dest string, now int64) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `UPDATE backup_objects SET orphaned_at=NULL WHERE dest=? AND orphaned_at IS NOT NULL
 AND obj IN (SELECT obj FROM backup_files WHERE dest=?)`, dest, dest); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, `UPDATE backup_objects SET orphaned_at=? WHERE dest=? AND orphaned_at IS NULL
 AND obj NOT IN (SELECT obj FROM backup_files WHERE dest=?)`, now, dest, dest)
		return err
	})
}

// BackupOrphansBefore lists objects orphaned before t (no kept snapshot
// can refer to them).
func (s *Store) BackupOrphansBefore(ctx context.Context, dest string, t int64) ([]string, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT obj FROM backup_objects WHERE dest=? AND orphaned_at IS NOT NULL AND orphaned_at < ?`, dest, t)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var o string
		if err := rows.Scan(&o); err != nil {
			return nil, err
		}
		out = append(out, o)
	}
	return out, rows.Err()
}

// RecordMediaDigest keeps the SHA-256 of a ready media original, recorded
// before a backup's snapshot (media_digests); later calls change nothing.
func (s *Store) RecordMediaDigest(ctx context.Context, id int64, name string, size int64, digest string, at int64) error {
	_, err := s.DB.ExecContext(ctx, `INSERT OR IGNORE INTO media_digests(media_id,name,size,digest,recorded_at)
 SELECT id,?,?,?,? FROM media WHERE id=? AND state='ready'`, name, size, digest, at, id)
	return err
}

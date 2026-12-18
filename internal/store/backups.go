package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
)

// Database backups on a machine (migration 0111, DESIGN §9).

// DBBackup is one sealed snapshot a machine confirmed.
type DBBackup struct {
	Key      string `json:"key"`
	Machine  string `json:"machine"`
	At       int64  `json:"at"`
	Bytes    int64  `json:"bytes"`
	SHA256   string `json:"-"`
	DBBytes  int64  `json:"db_bytes"`
	DBSHA256 string `json:"-"`
	Schema   int    `json:"schema"`
}

// AddDBBackup records a snapshot after the machine confirmed it.
func (s *Store) AddDBBackup(ctx context.Context, b DBBackup) error {
	_, err := s.DB.ExecContext(ctx, `INSERT INTO db_backups(key,machine_id,created_at,bytes,sha256,db_bytes,db_sha256,schema) VALUES(?,?,?,?,?,?,?,?)`,
		b.Key, b.Machine, b.At, b.Bytes, b.SHA256, b.DBBytes, b.DBSHA256, b.Schema)
	return err
}

// DBBackups lists a machine's snapshots, newest first.
func (s *Store) DBBackups(ctx context.Context, machine string) ([]DBBackup, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT key,machine_id,created_at,bytes,sha256,db_bytes,db_sha256,schema FROM db_backups
 WHERE machine_id=? ORDER BY created_at DESC, key DESC`, machine)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []DBBackup{}
	for rows.Next() {
		var b DBBackup
		if err := rows.Scan(&b.Key, &b.Machine, &b.At, &b.Bytes, &b.SHA256, &b.DBBytes, &b.DBSHA256, &b.Schema); err != nil {
			return nil, err
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

// DBBackup finds one snapshot by key.
func (s *Store) DBBackup(ctx context.Context, key string) (DBBackup, error) {
	var b DBBackup
	err := s.DB.QueryRowContext(ctx, `SELECT key,machine_id,created_at,bytes,sha256,db_bytes,db_sha256,schema FROM db_backups WHERE key=?`, key).
		Scan(&b.Key, &b.Machine, &b.At, &b.Bytes, &b.SHA256, &b.DBBytes, &b.DBSHA256, &b.Schema)
	if errors.Is(err, sql.ErrNoRows) {
		return b, ErrNotFound
	}
	return b, err
}

// DeleteDBBackup forgets a snapshot after the machine deleted it.
func (s *Store) DeleteDBBackup(ctx context.Context, key string) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM db_backups WHERE key=?`, key)
	return err
}

const backupPolicyKey = "backup_policy"

// BackupPolicy is the stored policy as JSON ("" for the default).
func (s *Store) BackupPolicy(ctx context.Context) string { return s.Setting(ctx, backupPolicyKey) }

// SetBackupPolicy stores the policy (JSON, checked by the caller).
func (s *Store) SetBackupPolicy(ctx context.Context, a Actor, v any) error {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	return s.tx(ctx, func(tx *sql.Tx) error {
		if err := s.setSetting(ctx, tx, backupPolicyKey, string(b)); err != nil {
			return err
		}
		return s.logTx(ctx, tx, a, "backup policy", "", string(b))
	})
}

// BackupRequest is a request from `akkoord admin backup` to the running
// server: "run" takes a backup now, "fetch" copies a snapshot into the
// server's restore folder (detail: its path once done).
type BackupRequest struct {
	ID       int64  `json:"id"`
	Kind     string `json:"kind"`
	Snapshot string `json:"snapshot"`
	State    string `json:"state"`
	Detail   string `json:"detail"`
}

// QueueBackupRequest adds a request and returns its id.
func (s *Store) QueueBackupRequest(ctx context.Context, kind, snapshot string) (int64, error) {
	var id int64
	err := s.DB.QueryRowContext(ctx, `INSERT INTO db_backup_requests(kind,snapshot,created_at) VALUES(?,?,?) RETURNING id`, kind, snapshot, s.clock()).Scan(&id)
	return id, err
}

// NextBackupRequest is the oldest queued request (ErrNotFound when none).
func (s *Store) NextBackupRequest(ctx context.Context) (BackupRequest, error) {
	var r BackupRequest
	err := s.DB.QueryRowContext(ctx, `SELECT id,kind,snapshot,state,detail FROM db_backup_requests WHERE state='queued' ORDER BY id LIMIT 1`).
		Scan(&r.ID, &r.Kind, &r.Snapshot, &r.State, &r.Detail)
	if errors.Is(err, sql.ErrNoRows) {
		return r, ErrNotFound
	}
	return r, err
}

// GetBackupRequest reads one request.
func (s *Store) GetBackupRequest(ctx context.Context, id int64) (BackupRequest, error) {
	var r BackupRequest
	err := s.DB.QueryRowContext(ctx, `SELECT id,kind,snapshot,state,detail FROM db_backup_requests WHERE id=?`, id).
		Scan(&r.ID, &r.Kind, &r.Snapshot, &r.State, &r.Detail)
	if errors.Is(err, sql.ErrNoRows) {
		return r, ErrNotFound
	}
	return r, err
}

// FinishBackupRequest marks a request done or failed; old finished ones
// (a day) are cleared.
func (s *Store) FinishBackupRequest(ctx context.Context, id int64, ok bool, detail string) error {
	state := "failed"
	if ok {
		state = "done"
	}
	now := s.clock()
	if _, err := s.DB.ExecContext(ctx, `UPDATE db_backup_requests SET state=?,detail=?,done_at=? WHERE id=?`, state, detail, now, id); err != nil {
		return err
	}
	_, err := s.DB.ExecContext(ctx, `DELETE FROM db_backup_requests WHERE state!='queued' AND done_at<?`, now-86400)
	return err
}

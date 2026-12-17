package store

import (
	"context"
	"database/sql"
	"errors"
)

// Republish is rare. Pay for a durable WAL commit here without making every
// unrelated request sync the disk. Use a dedicated connection for the pragma.
func (s *Store) takeConn(ctx context.Context) (*sql.Conn, func(), error) {
	c, err := s.DB.Conn(ctx)
	if err != nil {
		return nil, nil, err
	}
	var old int
	err = c.QueryRowContext(ctx, "PRAGMA synchronous").Scan(&old)
	if err == nil && old < 2 {
		_, err = c.ExecContext(ctx, "PRAGMA synchronous=FULL")
	}
	if err != nil {
		c.Close()
		return nil, nil, err
	}
	return c, func() {
		if old == 1 {
			_, _ = c.ExecContext(context.Background(), "PRAGMA synchronous=NORMAL")
		}
		c.Close()
	}, nil
}

// Reserve before writing so even process death between link and commit
// leaves an owner. Replacement consumes this row under the SQLite writer lock.
func (s *Store) ReserveTakeFile(ctx context.Context, ws, id int64, token, ext string) error {
	if token == "" {
		return ErrConflict
	}
	c, closeConn, err := s.takeConn(ctx)
	if err != nil {
		return err
	}
	defer closeConn()
	res, err := c.ExecContext(ctx, `INSERT INTO take_file_cleanup(workspace_id,recording_id,token,ext,due,reserved_for)
 SELECT workspace_id,id,?,?,unixepoch()+3600,id FROM recordings
 WHERE workspace_id=? AND id=? AND source_rev>0 AND state!='uploading' AND local_token<>?`, token, ext, ws, id, token)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return ErrStale
	}
	return nil
}

// Serialize removal with ID reuse and publication. A stale cleanup receipt
// must never delete the live generation, even after a database restore.
func (s *Store) SweepTakeFiles(ctx context.Context, remove func(int64, string, string) error) error {
	for range 32 {
		err := s.tx(ctx, func(tx *sql.Tx) error {
			var id int64
			var token, ext string
			err := tx.QueryRowContext(ctx, `SELECT recording_id,token,ext FROM take_file_cleanup WHERE due<=unixepoch() ORDER BY due LIMIT 1`).Scan(&id, &token, &ext)
			if err != nil {
				return err
			}
			var live bool
			if err = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM recordings WHERE id=? AND local_token=? AND (ext=? OR state='uploading'))`, id, token, ext).Scan(&live); err != nil {
				return err
			}
			if !live && remove(id, token, ext) != nil {
				_, err = tx.ExecContext(ctx, "UPDATE take_file_cleanup SET due=unixepoch()+60 WHERE recording_id=? AND token=? AND ext=?", id, token, ext)
			} else {
				_, err = tx.ExecContext(ctx, "DELETE FROM take_file_cleanup WHERE recording_id=? AND token=? AND ext=?", id, token, ext)
			}
			return err
		})
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		if err != nil {
			return err
		}
	}
	return nil
}

// WithDeletedRecording holds the same writer lock used for assigning new
// recording numbers. The filesystem is shared across all workspaces.
func (s *Store) WithDeletedRecording(ctx context.Context, id int64, remove func()) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		var live bool
		if err := tx.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM recordings WHERE id=?)", id).Scan(&live); err != nil {
			return err
		}
		if !live {
			remove()
		}
		return nil
	})
}

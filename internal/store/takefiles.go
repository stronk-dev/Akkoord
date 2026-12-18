package store

import (
	"context"
	"crypto/rand"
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

// createRender reserves a fresh number and unguessable filename before the
// first link. A crash or failed COMMIT leaves exactly one durable owner:
// the pending cleanup receipt or the new recording, never neither.
func (s *Store) createRender(ctx context.Context, ws int64, ext string, insert func(*sql.Tx, int64, string) error, install func(int64, string) error) (int64, error) {
	c, release, err := s.takeConn(ctx)
	if err != nil {
		return 0, err
	}
	defer release()
	reserve, err := c.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer reserve.Rollback()
	var id int64
	token := rand.Text()
	if err = reserve.QueryRowContext(ctx, "UPDATE recording_id_clock SET last_id=last_id+1 RETURNING last_id").Scan(&id); err != nil {
		return 0, err
	}
	if _, err = reserve.ExecContext(ctx, `INSERT INTO take_file_cleanup(workspace_id,recording_id,token,ext,due) VALUES(?,?,?,?,unixepoch()+3600)`, ws, id, token, ext); err != nil {
		return 0, err
	}
	if err = reserve.Commit(); err != nil {
		return 0, err
	}
	tx, err := c.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	if err = checkLease(ctx, tx); err != nil {
		return 0, err
	}
	res, err := tx.ExecContext(ctx, `DELETE FROM take_file_cleanup WHERE workspace_id=? AND recording_id=? AND token=? AND ext=? AND due>unixepoch()`, ws, id, token, ext)
	if err != nil {
		return 0, err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return 0, ErrStale
	}
	if err = insert(tx, id, token); err != nil {
		return 0, err
	}
	if err = install(id, token); err != nil {
		return 0, err
	}
	return id, tx.Commit()
}

// PendingRecordingCleanup includes cascaded deletes and interrupted unlinks.
func (s *Store) PendingRecordingCleanup(ctx context.Context) ([]int64, error) {
	rows, err := s.DB.QueryContext(ctx, "SELECT recording_id FROM recording_cleanup WHERE due<=unixepoch() ORDER BY due LIMIT 64")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

// FinishRecordingCleanup fences removal against publication and ID reuse.
// Never let an old snapshot authorize deleting a live recording.
func (s *Store) FinishRecordingCleanup(ctx context.Context, id int64, remove func(Recording) error) error {
	// Flush the deletion and its receipt before the first irreversible
	// unlink. A crash here leaves a due receipt, including after power loss.
	c, release, err := s.takeConn(ctx)
	if err != nil {
		return err
	}
	res, err := c.ExecContext(ctx, "UPDATE recording_cleanup SET attempts=attempts+1 WHERE recording_id=? AND due<=unixepoch()", id)
	release()
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil
	}
	var failure error
	err = s.tx(ctx, func(tx *sql.Tx) error {
		var r Recording
		var uploading, live bool
		r.ID = id
		err := tx.QueryRowContext(ctx, `SELECT token,ext,uploading,received,size,EXISTS(SELECT 1 FROM recordings WHERE id=?1)
 FROM recording_cleanup WHERE recording_id=?1 AND due<=unixepoch()`, id).Scan(&r.LocalToken, &r.Ext, &uploading, &r.Received, &r.Size, &live)
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		if err != nil {
			return err
		}
		if uploading {
			r.State = "uploading"
		}
		if !live {
			failure = remove(r)
		}
		if failure != nil {
			_, err = tx.ExecContext(ctx, "UPDATE recording_cleanup SET due=unixepoch()+60 WHERE recording_id=?", id)
		} else {
			_, err = tx.ExecContext(ctx, "DELETE FROM recording_cleanup WHERE recording_id=?", id)
		}
		return err
	})
	return errors.Join(err, failure)
}

package store

import (
	"context"
	"database/sql"
)

// erase runs f in one transaction on a connection with secure_delete on, so
// the bytes a DELETE or UPDATE in it frees are overwritten in the database
// file instead of lingering on free pages, then checkpoints the WAL and
// truncates it, so no older copy of those pages stays there either (best
// effort: a reader that holds an old snapshot makes the checkpoint wait for
// the next one). For what a person outside the band gave and asked to be
// removed: an organiser's request, a visitor's question (U39). Backups are
// snapshots made with VACUUM INTO, which never copy free pages.
func (s *Store) erase(ctx context.Context, f func(*sql.Tx) error) error {
	conn, err := s.DB.Conn(ctx)
	if err != nil {
		return err
	}
	defer conn.Close()
	if _, err := conn.ExecContext(ctx, `PRAGMA secure_delete = ON`); err != nil {
		return err
	}
	defer conn.ExecContext(context.Background(), `PRAGMA secure_delete = OFF`)
	tx, err := conn.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := f(tx); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	conn.ExecContext(ctx, `PRAGMA wal_checkpoint(TRUNCATE)`)
	return nil
}

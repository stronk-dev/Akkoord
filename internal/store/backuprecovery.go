package store

import (
	"context"
	"database/sql"
	"errors"
)

// Recovery is the state of the recovery sheet for one backup.key (by its
// fingerprint; the key itself is never in the database).
type Recovery struct {
	KeyID       string `json:"key_id"`
	ServedAt    int64  `json:"served_at,omitempty"`
	ConfirmedAt int64  `json:"confirmed_at,omitempty"`
	By          string `json:"by,omitempty"`
}

// ErrRecoveryConfirmed: the sheet of this key was confirmed; it is never
// served again.
var ErrRecoveryConfirmed = errors.New("recovery sheet already confirmed")

// RecoveryState reads the sheet's state for a key.
func (s *Store) RecoveryState(ctx context.Context, keyID string) Recovery {
	r := Recovery{KeyID: keyID}
	var served, confirmed sql.NullInt64
	s.DB.QueryRowContext(ctx, `SELECT served_at, confirmed_at, confirmed_name FROM backup_recovery WHERE key_id = ?`, keyID).Scan(&served, &confirmed, &r.By)
	r.ServedAt, r.ConfirmedAt = served.Int64, confirmed.Int64
	return r
}

// RecoveryServe records that the sheet is served (the first time only in
// the admin log) and refuses once it was confirmed.
func (s *Store) RecoveryServe(ctx context.Context, a Actor, keyID string) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		var served, confirmed sql.NullInt64
		err := tx.QueryRowContext(ctx, `SELECT served_at, confirmed_at FROM backup_recovery WHERE key_id = ?`, keyID).Scan(&served, &confirmed)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		if confirmed.Valid {
			return ErrRecoveryConfirmed
		}
		if served.Valid {
			return nil
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO backup_recovery(key_id, served_at) VALUES (?, ?) ON CONFLICT(key_id) DO UPDATE SET served_at = excluded.served_at`, keyID, s.clock()); err != nil {
			return err
		}
		return s.logTx(ctx, tx, a, "recovery sheet shown", "", keyID)
	})
}

// RecoveryConfirm records the admin's confirmation (once per key).
func (s *Store) RecoveryConfirm(ctx context.Context, a Actor, keyID string) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `INSERT INTO backup_recovery(key_id, served_at, confirmed_at, confirmed_by, confirmed_name) VALUES (?, ?, ?, ?, ?)
			ON CONFLICT(key_id) DO UPDATE SET confirmed_at = excluded.confirmed_at, confirmed_by = excluded.confirmed_by, confirmed_name = excluded.confirmed_name
			WHERE backup_recovery.confirmed_at IS NULL`, keyID, s.clock(), s.clock(), nullable(a.Account), a.Name)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrRecoveryConfirmed
		}
		return s.logTx(ctx, tx, a, "recovery sheet confirmed", "", keyID)
	})
}

// RecoveryOtherConfirmed: a sheet of another backup.key than keyID was
// confirmed (the key changed since).
func (s *Store) RecoveryOtherConfirmed(ctx context.Context, keyID string) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM backup_recovery WHERE key_id <> ? AND confirmed_at IS NOT NULL)`, keyID).Scan(&ok)
	return ok
}

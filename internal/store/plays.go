package store

import (
	"context"
	"database/sql"
	"errors"
)

// The owner's own numbers (DESIGN §7.0.5): the follower total, a COUNT over
// band_follows that is never broken down, and per release the people who
// listened (E83, migration 0229).
//
// A listen is reported by Akkoord's own player once it has played 30
// seconds, or the whole release when it is shorter (internal/server
// listens.go). release_listens holds the total; release_listeners remembers
// which account was counted for a release so that it counts once, ever. A
// signed-out listener is remembered only in their own browser.

// FollowerTotal: how many accounts follow band ws. A number only: who
// follows is never read for showing (Followers is for telling them).
func (s *Store) FollowerTotal(ctx context.Context, ws int64) int {
	var n int
	s.DB.QueryRowContext(ctx, `SELECT count(*) FROM band_follows WHERE workspace_id = ?`, ws).Scan(&n)
	return n
}

// CountListen adds one person who listened to release id. acct != 0: once
// per account, ever (false when that account was counted before); acct 0:
// a signed-out browser, which remembers it did on its own side.
func (s *Store) CountListen(ctx context.Context, id, acct int64) (bool, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return false, err
	}
	defer tx.Rollback()
	if acct != 0 {
		res, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO release_listeners(release_id, account_id) VALUES (?, ?)`, id, acct)
		if err != nil {
			return false, err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return false, nil
		}
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO release_listens(release_id, people) VALUES (?, 1)
		ON CONFLICT(release_id) DO UPDATE SET people = people + 1`, id); err != nil {
		return false, err
	}
	return true, tx.Commit()
}

// Listens: the people who listened to release id, and since when they are
// counted (unix ms; 0: since its release).
func (s *Store) Listens(ctx context.Context, id int64) (people int, since int64) {
	err := s.DB.QueryRowContext(ctx, `SELECT people, since FROM release_listens WHERE release_id = ?`, id).Scan(&people, &since)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return 0, 0
	}
	return people, since
}

package store

import (
	"context"
	"database/sql"
)

// UpcomingCandidates returns a batch in time order. The caller must check
// the right to hear the eventual release before showing any metadata.
func (s *Store) UpcomingCandidates(ctx context.Context, band, after, id int64) ([]Release, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+releaseCols+` FROM releases x
 WHERE x.release_at IS NOT NULL AND x.announce=1 AND x.state='live' AND x.mod_hidden=0
 AND (?1=0 OR x.workspace_id=?1) AND (x.release_at,x.id)>(?2,?3)
 ORDER BY x.release_at,x.id LIMIT ?4`, band, after, id, FeedBatch)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Release
	for rows.Next() {
		x, err := scanRelease(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, x)
	}
	return out, rows.Err()
}

func (s *Store) ReleaseReminder(ctx context.Context, id, acct int64) bool {
	var on bool
	s.DB.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM release_reminders WHERE release_id=? AND account_id=?)", id, acct).Scan(&on)
	return on
}

// A schedule changed after the audience check cannot be opted into.
func (s *Store) SetReleaseReminder(ctx context.Context, x Release, acct int64, on bool) error {
	if !on {
		_, err := s.DB.ExecContext(ctx, "DELETE FROM release_reminders WHERE release_id=? AND account_id=?", x.ID, acct)
		return err
	}
	var id int64
	err := s.DB.QueryRowContext(ctx, `INSERT INTO release_reminders(release_id,account_id)
 SELECT id,? FROM releases WHERE id=? AND release_at=? AND updated_at=? AND announce AND state='live' AND NOT mod_hidden
 ON CONFLICT(release_id,account_id) DO UPDATE SET account_id=excluded.account_id RETURNING release_id`, acct, x.ID, x.ReleaseAt, x.UpdatedAt).Scan(&id)
	if err == sql.ErrNoRows {
		return ErrNotFound
	}
	return err
}

// ReleaseRecipients de-duplicates follows and one-off reminders before
// checking the current audience. No identifying data leaves this path.
func (s *Store) ReleaseRecipients(ctx context.Context, x Release) []int64 {
	rows, err := s.DB.QueryContext(ctx, `SELECT account_id FROM band_follows WHERE workspace_id=?
 UNION SELECT account_id FROM card_follows WHERE card_account_id=?
 UNION SELECT account_id FROM release_reminders WHERE release_id=?`, nullable(x.Band), nullable(x.Account), x.ID)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var acct int64
		if rows.Scan(&acct) == nil {
			out = append(out, acct)
		}
	}
	return out
}

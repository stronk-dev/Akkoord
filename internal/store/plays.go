package store

import "context"

// The owner's own numbers (DESIGN §7.0.5, E17): the follower total, a COUNT
// over band_follows that is never broken down. Plays are not counted until
// the rule in DESIGN §7.0.5 is built; release_plays (migration 0128) stays
// in the schema, unread and unwritten.

// FollowerTotal: how many accounts follow band ws. A number only: who
// follows is never read for showing (Followers is for telling them).
func (s *Store) FollowerTotal(ctx context.Context, ws int64) int {
	var n int
	s.DB.QueryRowContext(ctx, `SELECT count(*) FROM band_follows WHERE workspace_id = ?`, ws).Scan(&n)
	return n
}

package store

import "context"

// SetLastStop keeps the previous run's unclean stop (internal/laststop) as
// JSON for Beheer; the next unclean stop replaces it.
func (s *Store) SetLastStop(ctx context.Context, v string) error {
	return s.setSetting(ctx, nil, "last_unclean_stop", v)
}

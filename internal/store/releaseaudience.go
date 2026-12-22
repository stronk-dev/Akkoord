package store

import "context"

// ReleaseInAudience checks the audience independently of the source and
// publication time. It can therefore also be used for a preview count.
// A policy that limits covers to the band's own circle still takes precedence.
func (s *Store) ReleaseInAudience(ctx context.Context, acct int64, tier string, x Release, ownWork bool) bool {
	if x.Band == 0 {
		return false
	}
	if Full(tier) {
		return true
	}
	if tier == TierWacht || s.ReleaseBlocked(ctx, x.Band, acct) {
		return false
	}
	covers := s.ReleaseCoversOn(ctx)
	if ReleaseVisible(tier, false, EffectiveAudience(x.Audience, ownWork, covers)) {
		return true
	}
	if !x.IncludeFollowers || x.Audience != AudAanhang || acct <= 0 || !ownWork && !covers {
		return false
	}
	var follows bool
	return s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM band_follows WHERE workspace_id=? AND account_id=?)`, x.Band, acct).Scan(&follows) == nil && follows
}

// RecordReleaseNotices keeps the first delivery time. An edit that widens
// the audience adds only the new recipients. Old releases for which we
// never counted the initial delivery keep an unknown total.
func (s *Store) RecordReleaseNotices(ctx context.Context, x *Release, n int, at int64, initial bool) error {
	if !initial && (n == 0 || x.ToldAt == 0) {
		return nil
	}
	return s.DB.QueryRowContext(ctx, `UPDATE releases SET told_count=coalesce(told_count,0)+?,told_at=coalesce(told_at,?)
 WHERE id=? AND release_at IS NULL RETURNING told_count,told_at`, n, at, x.ID).Scan(&x.ToldCount, &x.ToldAt)
}

func (s *Store) ReleaseWeekPlays(ctx context.Context, id int64) int {
	var n int
	s.DB.QueryRowContext(ctx, "SELECT plays FROM release_plays WHERE release_id=? AND week=?", id, ISOWeek(s.nowTime())).Scan(&n)
	return n
}

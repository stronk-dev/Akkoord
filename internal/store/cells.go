package store

import (
	"context"
	"database/sql"
	"errors"
)

// CellOf resolves a workspace id in the global routing directory. It does
// not grant membership. SessionMemberBand uses the same mapping in its
// authenticated query, without an extra round trip.
func (s *Store) CellOf(ctx context.Context, band int64) (string, error) {
	var cell string
	err := s.DB.QueryRowContext(ctx, `SELECT cell_id FROM band_cells WHERE workspace_id = ?`, band).Scan(&cell)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrNotFound
	}
	return cell, err
}

// cellBoundary is the seam between a band and the global services. Never
// return another band's event details to a planner or invaller query.
// Only the account owner gets their combined agenda or private practice.
// Local SQL stays inside the provider, so tests can substitute it at the
// same boundary a second cell would have to implement (TOPOLOGY §6).
type cellBoundary interface {
	searchBands(context.Context, Member, string, string) (map[string][]SearchHit, error)
	bands(ctx context.Context, acct int64) ([]MyBand, error)
	accountMembers(ctx context.Context, acct int64) ([]Member, error)
	busyDays(ctx context.Context, band int64, from, to string) ([]busyDay, error)
	linkedBands(ctx context.Context, band int64) ([]int64, error)
	freeOn(ctx context.Context, acct int64, day, part string) bool
	bandAgenda(ctx context.Context, acct int64, from, to, today string) ([]MyEvent, error)
	Notices(ctx context.Context, member Member) ([]Notice, error)
	seenAccountNotices(ctx context.Context, acct int64, ids []int64) error
	otherDrills(ctx context.Context, acct, exclude, since int64) ([]PracticeEntry, error)
	directory(ctx context.Context, viewer Member) ([]Profile, error)
}

type localCells struct{ *Store }

func (s *Store) cells() cellBoundary {
	if s.cross != nil {
		return s.cross
	}
	return localCells{s}
}

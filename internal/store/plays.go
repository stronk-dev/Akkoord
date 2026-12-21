package store

import (
	"context"
	"fmt"
	"time"
)

// The band's own numbers (DESIGN §7.0.5, migration 0128): plays per release
// per ISO week and the follower total, for the band's lids. Both are bare
// counts. release_plays holds (release, week, plays) and nothing else; the
// follower total is a COUNT over band_follows and is never broken down.

// PlayWeeks is how many weeks of plays are kept (a year and a week).
const PlayWeeks = 53

// ISOWeek is the counter's week of t, as "2026-W51" (zero-padded, so it
// sorts as text).
func ISOWeek(t time.Time) string {
	y, w := t.ISOWeek()
	return fmt.Sprintf("%04d-W%02d", y, w)
}

// CountPlay adds one play to release id in the ISO week of now.
func (s *Store) CountPlay(ctx context.Context, id int64, now time.Time) error {
	_, err := s.DB.ExecContext(ctx, `INSERT INTO release_plays(release_id, week, plays) VALUES (?, ?, 1)
		ON CONFLICT(release_id, week) DO UPDATE SET plays = plays + 1`, id, ISOWeek(now))
	return err
}

// PrunePlays deletes the weeks older than PlayWeeks before now.
func (s *Store) PrunePlays(ctx context.Context, now time.Time) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM release_plays WHERE week < ?`, ISOWeek(now.AddDate(0, 0, -7*PlayWeeks)))
	return err
}

// WeekPlays is one week's count for a release.
type WeekPlays struct {
	Week  string `json:"week"`
	Plays int    `json:"plays"`
}

// BandPlays: the weeks with plays of every release of band ws, oldest week
// first, by release id.
func (s *Store) BandPlays(ctx context.Context, ws int64) (map[int64][]WeekPlays, error) {
	return s.releasePlays(ctx, ws, 0)
}

func (s *Store) CardPlays(ctx context.Context, acct int64) (map[int64][]WeekPlays, error) {
	return s.releasePlays(ctx, 0, acct)
}

func (s *Store) releasePlays(ctx context.Context, ws, acct int64) (map[int64][]WeekPlays, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT p.release_id, p.week, p.plays FROM release_plays p
		JOIN releases x ON x.id = p.release_id WHERE x.workspace_id = ? OR x.account_id=? ORDER BY p.release_id, p.week`, ws, acct)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int64][]WeekPlays{}
	for rows.Next() {
		var id int64
		var w WeekPlays
		if err := rows.Scan(&id, &w.Week, &w.Plays); err != nil {
			return nil, err
		}
		out[id] = append(out[id], w)
	}
	return out, rows.Err()
}

// BandWeekPlays: the plays of all of band ws's releases in the ISO week of now.
func (s *Store) BandWeekPlays(ctx context.Context, ws int64, now time.Time) int {
	var n int
	s.DB.QueryRowContext(ctx, `SELECT coalesce(sum(p.plays), 0) FROM release_plays p
		JOIN releases x ON x.id = p.release_id WHERE x.workspace_id = ? AND p.week = ?`, ws, ISOWeek(now)).Scan(&n)
	return n
}

// FollowerTotal: how many accounts follow band ws. A number only: who
// follows is never read for showing (Followers is for telling them).
func (s *Store) FollowerTotal(ctx context.Context, ws int64) int {
	var n int
	s.DB.QueryRowContext(ctx, `SELECT count(*) FROM band_follows WHERE workspace_id = ?`, ws).Scan(&n)
	return n
}

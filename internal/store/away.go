package store

import (
	"context"
	"database/sql"
	"errors"
	"time"
)

// One personal afwezig (M27, band leader 25 Dec 2026: "Ja, voor al je
// bands"; DESIGN §7.0.1, UX Mijn agenda). A person enters a period away once
// in Ik → Mijn agenda:
//
//   - Every band they are an active member of reads it as kan niet in both
//     day parts (busyDays, so withAuto, reminders and the bulk guard follow),
//     shown only as "afwezig": no period, no reason, no other band. A hand
//     answer given after the period was saved wins for that date.
//   - Per band it can be switched off (members.away_off, Telt hier niet).
//   - Invalwerk always counts it (freeOn): Invaller zoeken skips the day and
//     it drops out of the free days on the card.
//   - Nothing is stored as an answer; removing the period lifts it at once.
//     Past rows go in the sweep.

const (
	AwayRangeMaxDays = 92  // one period: at most this many days
	AwayRowsMax      = 24  // periods per person
	AwayAheadDays    = 365 // no day further ahead than this
)

// Errors of the afwezig periods.
var (
	ErrAwayRange = errors.New("not a range of dates from today")
	ErrAwayMax   = errors.New("too many periods")
)

// AwayRange is one of a person's periods away, as only they see it.
type AwayRange struct {
	ID   int64  `json:"id"`
	From string `json:"from"`
	To   string `json:"to"`
}

// AwayBand is one of the person's bands and whether their afwezig counts there.
type AwayBand struct {
	Member int64  `json:"member"`
	Band   string `json:"band"`
	Slug   string `json:"slug"`
	Counts bool   `json:"counts"`
	WS     int64  `json:"-"` // the band, for the live ping only
}

// AwayRanges: acct's periods whose last day is today or later, soonest first.
func (s *Store) AwayRanges(ctx context.Context, acct int64) []AwayRange {
	out := []AwayRange{}
	rows, err := s.DB.QueryContext(ctx, `SELECT id, day_from, day_to FROM away_ranges WHERE account_id = ? AND day_to >= ? ORDER BY day_from, id`,
		acct, s.freeToday().Format(time.DateOnly))
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var r AwayRange
		rows.Scan(&r.ID, &r.From, &r.To)
		out = append(out, r)
	}
	return out
}

// AwayBands: acct's active lid and invaller memberships (the bands that plan
// with them), by band name.
func (s *Store) AwayBands(ctx context.Context, acct int64) []AwayBand {
	out := []AwayBand{}
	rows, err := s.DB.QueryContext(ctx, `SELECT m.id, w.name, w.slug, m.away_off, w.id FROM members m JOIN workspaces w ON w.id = m.workspace_id
		WHERE m.account_id = ? AND m.removed_at IS NULL AND m.tier IN ('lid', 'invaller') ORDER BY w.name COLLATE NOCASE, w.id`, acct)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var b AwayBand
		var off bool
		rows.Scan(&b.Member, &b.Band, &b.Slug, &off, &b.WS)
		b.Counts = !off
		out = append(out, b)
	}
	return out
}

// SetAwayCounts switches acct's afwezig on or off in the band of member,
// which must be acct's own active membership.
func (s *Store) SetAwayCounts(ctx context.Context, acct, member int64, counts bool) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE members SET away_off = ? WHERE id = ? AND account_id = ? AND removed_at IS NULL`, !counts, member, acct)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// AddAwayRange marks from..to (to "" is from alone) away for acct, merged
// with any period it overlaps or touches.
func (s *Store) AddAwayRange(ctx context.Context, acct int64, from, to string) error {
	if to == "" {
		to = from
	}
	f, ok1 := parseDay(from)
	t, ok2 := parseDay(to)
	today := s.freeToday()
	if !ok1 || !ok2 || f.Before(today) || t.Before(f) || t.After(today.AddDate(0, 0, AwayAheadDays)) || t.Sub(f) >= AwayRangeMaxDays*24*time.Hour {
		return ErrAwayRange
	}
	return s.tx(ctx, func(tx *sql.Tx) error {
		lo, hi := f.AddDate(0, 0, -1).Format(time.DateOnly), t.AddDate(0, 0, 1).Format(time.DateOnly)
		from, to := f.Format(time.DateOnly), t.Format(time.DateOnly)
		rows, err := tx.QueryContext(ctx, `SELECT id, day_from, day_to FROM away_ranges WHERE account_id = ? AND day_from <= ? AND day_to >= ?`, acct, hi, lo)
		if err != nil {
			return err
		}
		var merged []int64
		for rows.Next() {
			var id int64
			var a, b string
			rows.Scan(&id, &a, &b)
			merged = append(merged, id)
			from, to = min(from, a), max(to, b)
		}
		rows.Close()
		for _, id := range merged {
			if _, err := tx.ExecContext(ctx, `DELETE FROM away_ranges WHERE id = ?`, id); err != nil {
				return err
			}
		}
		var n int
		tx.QueryRowContext(ctx, `SELECT count(*) FROM away_ranges WHERE account_id = ?`, acct).Scan(&n)
		if n >= AwayRowsMax {
			return ErrAwayMax
		}
		_, err = tx.ExecContext(ctx, `INSERT INTO away_ranges(account_id, day_from, day_to, created_at) VALUES (?,?,?,?)`, acct, from, to, nowMS())
		return err
	})
}

// DeleteAwayRange removes one of acct's periods.
func (s *Store) DeleteAwayRange(ctx context.Context, acct, id int64) error {
	res, err := s.DB.ExecContext(ctx, `DELETE FROM away_ranges WHERE id = ? AND account_id = ?`, id, acct)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// awayOn: acct is away on day (whatever the per-band switches say).
func (s *Store) awayOn(ctx context.Context, acct int64, day string) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM away_ranges WHERE account_id = ?1 AND day_from <= ?2 AND day_to >= ?2)`, acct, day).Scan(&ok)
	return ok
}

// awayDays: for band ws, each active member whose afwezig counts here and
// covers a day in from..to, both day parts as an automatic kan niet. Only
// the state "afwezig" crosses: no band, no period.
func (s *Store) awayDays(ctx context.Context, ws int64, from, to string) ([]busyDay, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT m.id, max(a.day_from, ?1), min(a.day_to, ?2), a.created_at FROM members m
		JOIN away_ranges a ON a.account_id = m.account_id AND a.day_to >= ?1 AND a.day_from <= ?2
		WHERE m.workspace_id = ?3 AND m.removed_at IS NULL AND m.away_off = 0
		ORDER BY m.id, a.day_from`, from, to, ws)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []busyDay
	for rows.Next() {
		var member, at int64
		var a, b string
		if err := rows.Scan(&member, &a, &b, &at); err != nil {
			return nil, err
		}
		f, ok1 := parseDay(a)
		t, ok2 := parseDay(b)
		if !ok1 || !ok2 {
			continue
		}
		for d := f; !d.After(t); d = d.AddDate(0, 0, 1) {
			for _, part := range []string{"middag", "avond"} {
				out = append(out, busyDay{Busy: Busy{State: "afwezig"}, Member: member, Since: at, Day: d.Format(time.DateOnly), Part: part, Answer: "niet"})
			}
		}
	}
	return out, rows.Err()
}

// sweepAway deletes periods whose last day has passed.
func (s *Store) sweepAway(ctx context.Context) {
	s.DB.ExecContext(ctx, `DELETE FROM away_ranges WHERE day_to < ?`, s.freeToday().Format(time.DateOnly))
}

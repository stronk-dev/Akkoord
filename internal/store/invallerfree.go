package store

import (
	"context"
	"database/sql"
	"errors"
	"time"
)

// Vrij voor invalwerk (E94, DESIGN §10.11, UX §4x): a person on the
// invallerlijst marks dates free for dep work. Off by default.
//
//   - The person sees their ranges, each with how many of its days dropped
//     off because a band claimed them (Busy), never which band.
//   - A lid of another band sees only the marked days, from today on, that
//     are free in both day parts across all the person's bands (FreeOn: an
//     optie or bevestigd event, a hand-given niet, picked elsewhere), and
//     only while the person is on the list, not frozen and not in memoriam.
//     A booked day drops off by itself; nothing says why.
//   - Invaller zoeken asks the people who marked the date first (invalTargets).
//   - Past rows go in the sweep; nothing is derived or kept beyond the rows.

const (
	FreeRangeMaxDays = 62  // one range: at most this many days
	FreeRowsMax      = 24  // ranges per person
	FreeAheadDays    = 365 // no day further ahead than this
	FreeShowDays     = 120 // what a band sees: this many days from today
)

// Errors of the free dates.
var (
	ErrFreeRange = errors.New("not a range of dates from today")
	ErrFreeMax   = errors.New("too many ranges")
	ErrFreeList  = errors.New("not on the invallerlijst")
)

// FreeRange is one of a person's ranges as they see it.
type FreeRange struct {
	ID   int64  `json:"id"`
	From string `json:"from"`
	To   string `json:"to"`
	Busy int    `json:"busy"` // days in it (from today) a band claimed: they do not show
}

func (s *Store) freeToday() time.Time {
	n := s.nowTime().In(time.Local)
	return time.Date(n.Year(), n.Month(), n.Day(), 12, 0, 0, 0, time.Local)
}

func parseDay(d string) (time.Time, bool) {
	t, err := time.ParseInLocation(time.DateOnly, d, time.Local)
	if err != nil {
		return t, false
	}
	return t.Add(12 * time.Hour), true
}

// freeDay: day is free in both day parts across all of acct's bands.
func (s *Store) freeDay(ctx context.Context, acct int64, day string) bool {
	return s.FreeOn(ctx, acct, day, "middag") && s.FreeOn(ctx, acct, day, "avond")
}

// onList: acct is on the invallerlijst (an instrument on).
func (s *Store) onList(ctx context.Context, acct int64) bool {
	var on bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM invaller_instruments WHERE account_id = ?)`, acct).Scan(&on)
	return on
}

// FreeRanges: acct's ranges whose last day is today or later, soonest first.
func (s *Store) FreeRanges(ctx context.Context, acct int64) []FreeRange {
	today := s.freeToday()
	out := []FreeRange{}
	rows, err := s.DB.QueryContext(ctx, `SELECT id, day_from, day_to FROM invaller_free WHERE account_id = ? AND day_to >= ? ORDER BY day_from, id`,
		acct, today.Format(time.DateOnly))
	if err != nil {
		return out
	}
	for rows.Next() {
		var r FreeRange
		rows.Scan(&r.ID, &r.From, &r.To)
		out = append(out, r)
	}
	rows.Close()
	for i := range out {
		from, _ := parseDay(out[i].From)
		to, _ := parseDay(out[i].To)
		if from.Before(today) {
			from = today
		}
		for d := from; !d.After(to); d = d.AddDate(0, 0, 1) {
			if !s.freeDay(ctx, acct, d.Format(time.DateOnly)) {
				out[i].Busy++
			}
		}
	}
	return out
}

// AddFreeRange marks from..to (to "" is from alone) free for acct, merged
// with any range it overlaps or touches. The caller checks may (invalMay).
func (s *Store) AddFreeRange(ctx context.Context, acct int64, from, to string) error {
	if to == "" {
		to = from
	}
	f, ok1 := parseDay(from)
	t, ok2 := parseDay(to)
	today := s.freeToday()
	if !ok1 || !ok2 || f.Before(today) || t.Before(f) || t.After(today.AddDate(0, 0, FreeAheadDays)) || t.Sub(f) >= FreeRangeMaxDays*24*time.Hour {
		return ErrFreeRange
	}
	if !s.onList(ctx, acct) {
		return ErrFreeList
	}
	return s.tx(ctx, func(tx *sql.Tx) error {
		// Overlapping or touching (a day apart) ranges become one.
		lo, hi := f.AddDate(0, 0, -1).Format(time.DateOnly), t.AddDate(0, 0, 1).Format(time.DateOnly)
		from, to := f.Format(time.DateOnly), t.Format(time.DateOnly)
		rows, err := tx.QueryContext(ctx, `SELECT id, day_from, day_to FROM invaller_free WHERE account_id = ? AND day_from <= ? AND day_to >= ?`, acct, hi, lo)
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
			if _, err := tx.ExecContext(ctx, `DELETE FROM invaller_free WHERE id = ?`, id); err != nil {
				return err
			}
		}
		var n int
		tx.QueryRowContext(ctx, `SELECT count(*) FROM invaller_free WHERE account_id = ?`, acct).Scan(&n)
		if n >= FreeRowsMax {
			return ErrFreeMax
		}
		_, err = tx.ExecContext(ctx, `INSERT INTO invaller_free(account_id, day_from, day_to, created_at) VALUES (?,?,?,?)`, acct, from, to, nowMS())
		return err
	})
}

// DeleteFreeRange removes one of acct's ranges (id 0: all of them).
func (s *Store) DeleteFreeRange(ctx context.Context, acct, id int64) error {
	if id == 0 {
		_, err := s.DB.ExecContext(ctx, `DELETE FROM invaller_free WHERE account_id = ?`, acct)
		return err
	}
	res, err := s.DB.ExecContext(ctx, `DELETE FROM invaller_free WHERE id = ? AND account_id = ?`, id, acct)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// FreeAccounts: the accounts with a marked day from today on (so a list of
// cards asks the rest of the questions only for them).
func (s *Store) FreeAccounts(ctx context.Context) map[int64]bool {
	out := map[int64]bool{}
	rows, err := s.DB.QueryContext(ctx, `SELECT DISTINCT account_id FROM invaller_free WHERE day_to >= ?`, s.freeToday().Format(time.DateOnly))
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var a int64
		rows.Scan(&a)
		out[a] = true
	}
	return out
}

// FreeShownTo: the days of holder's marked ranges that viewer v may see
// (the caller checks the viewer's tier): from today, at most FreeShowDays
// ahead, each free in both day parts in all holder's bands; nothing when
// holder is off the list, frozen or in memoriam, or a block stands either
// way (person or band). Never a reason, never a band.
func (s *Store) FreeShownTo(ctx context.Context, v Member, holder int64) []string {
	if v.Account != holder && (s.blockedEither(ctx, v.Account, holder) || v.Workspace.ID != 0 && s.bandBlockedAny(ctx, holder, v.Workspace.ID)) {
		return nil
	}
	if !s.onList(ctx, holder) || s.FrozenUntil(ctx, holder) != 0 || s.InMemoriam(ctx, holder) {
		return nil
	}
	today := s.freeToday()
	end := today.AddDate(0, 0, FreeShowDays)
	rows, err := s.DB.QueryContext(ctx, `SELECT day_from, day_to FROM invaller_free WHERE account_id = ? AND day_to >= ? AND day_from <= ? ORDER BY day_from`,
		holder, today.Format(time.DateOnly), end.Format(time.DateOnly))
	if err != nil {
		return nil
	}
	var rs [][2]time.Time
	for rows.Next() {
		var a, b string
		rows.Scan(&a, &b)
		f, _ := parseDay(a)
		t, _ := parseDay(b)
		rs = append(rs, [2]time.Time{f, t})
	}
	rows.Close()
	var out []string
	for _, r := range rs {
		from, to := r[0], r[1]
		if from.Before(today) {
			from = today
		}
		if to.After(end) {
			to = end
		}
		for d := from; !d.After(to); d = d.AddDate(0, 0, 1) {
			if day := d.Format(time.DateOnly); s.freeDay(ctx, holder, day) {
				out = append(out, day)
			}
		}
	}
	return out
}

// markedFree: acct marked day free for dep work (whatever else holds that day).
func (s *Store) markedFree(ctx context.Context, acct int64, day string) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM invaller_free WHERE account_id = ? AND day_from <= ?2 AND day_to >= ?2)`, acct, day).Scan(&ok)
	return ok
}

// sweepFree deletes ranges whose last day has passed.
func (s *Store) sweepFree(ctx context.Context) {
	s.DB.ExecContext(ctx, `DELETE FROM invaller_free WHERE day_to < ?`, s.freeToday().Format(time.DateOnly))
}

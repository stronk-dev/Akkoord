package store

import (
	"context"
	"database/sql"
	"errors"
	"time"
)

// A standing weekly rehearsal (M25, band leader 25 Dec 2026: "Vaste regel,
// geen einde"): Elke donderdag is one rule without an end date. Its dates
// are ordinary events (own revision, answers, line-up, plan and night), made
// ahead as far as anyone looks: at least RuleHorizon from today, and up to
// the end of the range the planner shows. The rule remembers the last day it
// made a date for (generated_through), so a date moved or removed by hand is
// never made again. Editing a date offers Alleen deze (the date becomes an
// exception) or Deze en de volgende (this date and the later ones that are
// no exception, and every date the rule makes from then on). A new date
// copies the latest date of the rule that is no exception: kind, day part,
// start, place, note and state; never a setlist, which belongs to one date.

// RuleHorizon: how far ahead a standing rehearsal always has its dates.
const RuleHorizon = 12 * 7 * 24 * time.Hour

// ruleMaxDays: a planner range further ahead than this makes no more dates.
const ruleMaxDays = 400

// ruleThrough: the day up to which rules make dates for a reader looking to `to`.
func ruleThrough(now time.Time, to string) string {
	through := now.Add(RuleHorizon).Format(time.DateOnly)
	limit := now.AddDate(0, 0, ruleMaxDays).Format(time.DateOnly)
	if validDate(to) && to > through {
		through = min(to, limit)
	}
	return through
}

func validDate(d string) bool {
	_, err := time.Parse(time.DateOnly, d)
	return err == nil
}

// CreateWeeklyRule plans e as the first date of a standing weekly rehearsal
// and makes its dates up to the horizon. It returns the first date and how
// many dates the rule has now.
func (s *Store) CreateWeeklyRule(ctx context.Context, m Member, e Event) (Event, int, error) {
	if e.Kind != "repetitie" || !validDate(e.Day) {
		return Event{}, 0, ErrConflict
	}
	if err := s.checkSetlist(ctx, m.Workspace.ID, e.Setlist); err != nil {
		return Event{}, 0, err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return Event{}, 0, err
	}
	defer tx.Rollback()
	res, err := tx.ExecContext(ctx, `INSERT INTO event_series(workspace_id,anchor_day,cadence,occurrences,open,generated_through) VALUES(?,?,'weekly',2,1,?)`, m.Workspace.ID, e.Day, e.Day)
	if err != nil {
		return Event{}, 0, err
	}
	series, err := res.LastInsertId()
	if err != nil {
		return Event{}, 0, err
	}
	first, err := insertEvent(ctx, tx, m, e)
	if err != nil {
		return Event{}, 0, err
	}
	if _, err = tx.ExecContext(ctx, `UPDATE events SET series_id=? WHERE id=?`, series, first); err != nil {
		return Event{}, 0, err
	}
	if err := extendSeries(ctx, tx, series, ruleThrough(time.Now(), "")); err != nil {
		return Event{}, 0, err
	}
	var n int
	if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM events WHERE series_id=?`, series).Scan(&n); err != nil {
		return Event{}, 0, err
	}
	if err := tx.Commit(); err != nil {
		return Event{}, 0, err
	}
	ev, err := s.Event(ctx, m.Workspace.ID, first)
	return ev, n, err
}

// ExtendRules makes the dates of band ws's standing rehearsals (every band's
// for ws 0) up to the horizon, or up to `to` when a reader looks further.
// Cheap when nothing is due: one indexed read.
func (s *Store) ExtendRules(ctx context.Context, ws int64, to string) error {
	through := ruleThrough(time.Now(), to)
	ids, err := int64s(ctx, s.DB, `SELECT id FROM event_series WHERE open=1 AND cadence='weekly' AND generated_through<? AND (?=0 OR workspace_id=?)`, through, ws, ws)
	if err != nil || len(ids) == 0 {
		return err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, id := range ids {
		if err := extendSeries(ctx, tx, id, through); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func int64s(ctx context.Context, db *sql.DB, q string, args ...any) ([]int64, error) {
	rows, err := db.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}

// extendSeries makes rule id's dates after generated_through up to through,
// each a copy of its template. Made quietly: no change log, no ask (the
// band asked once, when the rule was made); the weekly answers fill in by
// the rehearsal_add trigger as for any rehearsal.
func extendSeries(ctx context.Context, tx *sql.Tx, id int64, through string) error {
	var ws int64
	var last string
	err := tx.QueryRowContext(ctx, `SELECT workspace_id, generated_through FROM event_series WHERE id=? AND open=1 AND cadence='weekly' AND workspace_id IS NOT NULL`, id).Scan(&ws, &last)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	var t Event
	var by int64
	err = tx.QueryRowContext(ctx, `SELECT kind, part, coalesce(start,''), place, note, state, created_by FROM events
        WHERE series_id=? ORDER BY series_exception, state='geschrapt', day DESC LIMIT 1`, id).Scan(&t.Kind, &t.Part, &t.Start, &t.Place, &t.Note, &t.State, &by)
	if errors.Is(err, sql.ErrNoRows) {
		return nil // the rule has no dates left (the trigger removes it)
	}
	if err != nil {
		return err
	}
	if t.State == "geschrapt" {
		t.State = "bevestigd"
	}
	day, err := time.Parse(time.DateOnly, last)
	if err != nil {
		return err
	}
	made := last
	at := now()
	for day = day.AddDate(0, 0, 7); day.Format(time.DateOnly) <= through; day = day.AddDate(0, 0, 7) {
		made = day.Format(time.DateOnly)
		if _, err := tx.ExecContext(ctx, `INSERT INTO events(workspace_id, day, part, kind, start, place, note, created_by, updated_by, created_at, updated_at, state, state_at, state_by, series_id)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, ws, made, t.Part, t.Kind, nullable(t.Start), t.Place, t.Note, by, by, at, at, t.State, nowMS(), by, id); err != nil {
			return err
		}
	}
	if made == last {
		return nil
	}
	_, err = tx.ExecContext(ctx, `UPDATE event_series SET generated_through=? WHERE id=?`, made, id)
	return err
}

// UpdateFollowing saves e on base rev like UpdateEvent, then gives the later
// dates of its weekly series that are no exception the same day part, start,
// place and note, moved by as many days as e moved (another weekday). A
// finite series becomes a standing rule (the form said so). Returns the
// saved date and how many later dates changed with it.
func (s *Store) UpdateFollowing(ctx context.Context, m Member, baseRev int64, e Event) (Event, int, error) {
	old, err := s.Event(ctx, m.Workspace.ID, e.ID)
	if err != nil {
		return Event{}, 0, err
	}
	var series int64
	if err := s.DB.QueryRowContext(ctx, `SELECT coalesce(e.series_id,0) FROM events e JOIN event_series s ON s.id=e.series_id AND s.cadence='weekly'
        WHERE e.id=? AND e.workspace_id=?`, e.ID, m.Workspace.ID).Scan(&series); err != nil || series == 0 || e.Kind != "repetitie" {
		return old, 0, ErrConflict
	}
	from, err1 := time.Parse(time.DateOnly, old.Day)
	to, err2 := time.Parse(time.DateOnly, e.Day)
	if err1 != nil || err2 != nil {
		return old, 0, ErrConflict
	}
	shift := int(to.Sub(from).Hours() / 24)
	cur, err := s.UpdateEvent(ctx, m, baseRev, e)
	if err != nil {
		return cur, 0, err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return cur, 0, err
	}
	defer tx.Rollback()
	res, err := tx.ExecContext(ctx, `UPDATE events SET day=date(day, ?), part=?, start=?, place=?, note=?, updated_by=?, updated_at=?, rev=rev+1,
        state_at=CASE WHEN ?<>0 OR part<>? THEN ? ELSE state_at END
        WHERE series_id=? AND id<>? AND day>? AND series_exception=0 AND state<>'geschrapt'`,
		shiftArg(shift), e.Part, nullable(e.Start), e.Place, e.Note, m.ID, now(), shift, e.Part, nowMS(), series, e.ID, old.Day)
	if err != nil {
		return cur, 0, err
	}
	n, _ := res.RowsAffected()
	// The edited date leads again; the rule (now standing) continues from it.
	if _, err := tx.ExecContext(ctx, `UPDATE events SET series_exception=0 WHERE id=?`, e.ID); err != nil {
		return cur, 0, err
	}
	// Dates removed by hand stay removed: the rule continues after the later
	// of its last made day (moved along) and its latest date.
	if _, err := tx.ExecContext(ctx, `UPDATE event_series SET open=1, anchor_day=?1,
        generated_through=max(?1, coalesce(date(generated_through, ?2), ?1), coalesce((SELECT max(day) FROM events WHERE series_id=?3), ?1)) WHERE id=?3`,
		e.Day, shiftArg(shift), series); err != nil {
		return cur, 0, err
	}
	if err := tx.Commit(); err != nil {
		return cur, 0, err
	}
	if err := s.ExtendRules(ctx, m.Workspace.ID, ""); err != nil {
		return cur, int(n), err
	}
	return cur, int(n), nil
}

func shiftArg(days int) string {
	if days >= 0 {
		return "+" + itoa(int64(days)) + " days"
	}
	return itoa(int64(days)) + " days"
}

// MarkSeriesException: a date of a weekly series edited on its own (Alleen
// deze: another day, day part, start or place, or cancelled) is left alone
// by Deze en de volgende and never copied into new dates.
func (s *Store) MarkSeriesException(ctx context.Context, ws, id int64) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE events SET series_exception=1 WHERE workspace_id=? AND id=? AND series_id IS NOT NULL`, ws, id)
	return err
}

// EndRule stops the weekly series of date id from that date on (Deze en de
// volgende on Verwijderen): this date and every later one of the series go,
// and a standing rule makes no new dates. Returns how many dates went.
func (s *Store) EndRule(ctx context.Context, m Member, id, rev int64) (int, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	var series int64
	var day, part string
	err = tx.QueryRowContext(ctx, `SELECT e.series_id, e.day, e.part FROM events e JOIN event_series s ON s.id=e.series_id AND s.cadence='weekly'
        WHERE e.id=? AND e.workspace_id=? AND e.rev=?`, id, m.Workspace.ID, rev).Scan(&series, &day, &part)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, ErrStale
	}
	if err != nil {
		return 0, err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE event_series SET open=0 WHERE id=?`, series); err != nil {
		return 0, err
	}
	res, err := tx.ExecContext(ctx, `DELETE FROM events WHERE series_id=? AND workspace_id=? AND (day>? OR id=?)`, series, m.Workspace.ID, day, id)
	if err != nil {
		return 0, err
	}
	n, _ := res.RowsAffected()
	if err := logChange(ctx, tx, m, day, part, "geschrapt", "repetitie"); err != nil {
		return 0, err
	}
	return int(n), tx.Commit()
}

// SeriesInfo: what the edit form says about a date of a weekly series.
type SeriesInfo struct {
	Open      bool   `json:"open"`                // a standing rule (no end date)
	Following int    `json:"following"`           // later dates Deze en de volgende changes (no exceptions, not cancelled)
	Last      string `json:"last,omitempty"`      // a finite series: its last date
	Exception bool   `json:"exception,omitempty"` // this date was edited on its own
}

// WeeklySeriesInfo for a date of m's band; ErrNotFound when it is no weekly series date.
func (s *Store) WeeklySeriesInfo(ctx context.Context, m Member, id int64) (SeriesInfo, error) {
	var in SeriesInfo
	var series int64
	var day string
	err := s.DB.QueryRowContext(ctx, `SELECT e.series_id, e.day, s.open, e.series_exception FROM events e JOIN event_series s ON s.id=e.series_id AND s.cadence='weekly'
        WHERE e.id=? AND e.workspace_id=?`, id, m.Workspace.ID).Scan(&series, &day, &in.Open, &in.Exception)
	if errors.Is(err, sql.ErrNoRows) {
		return in, ErrNotFound
	}
	if err != nil {
		return in, err
	}
	err = s.DB.QueryRowContext(ctx, `SELECT count(*) FILTER (WHERE day>? AND series_exception=0 AND state<>'geschrapt'), coalesce(max(day),'') FROM events WHERE series_id=?`, day, series).Scan(&in.Following, &in.Last)
	if in.Open {
		in.Last = ""
	}
	return in, err
}

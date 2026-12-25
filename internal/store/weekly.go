package store

import (
	"context"
	"time"
)

// WeeklyAnswer belongs to a member in one band. Other members only get the
// answers for actual rehearsals, and aggregate counts when planning a series.
type WeeklyAnswer struct {
	Weekday int    `json:"weekday"`
	Part    string `json:"part"`
	Answer  string `json:"answer"`
}

func (s *Store) weeklyAnswers(ctx context.Context, ws, id int64) ([]WeeklyAnswer, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT weekday,part,answer FROM weekly_answers WHERE workspace_id=? AND member_id=? ORDER BY weekday,part`, ws, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []WeeklyAnswer
	for rows.Next() {
		var w WeeklyAnswer
		if err := rows.Scan(&w.Weekday, &w.Part, &w.Answer); err != nil {
			return nil, err
		}
		out = append(out, w)
	}
	return out, rows.Err()
}

const applyWeekly = `INSERT INTO availability(workspace_id,member_id,day,part,answer,updated_at,confirmed_at,weekly)
    SELECT workspace_id,member_id,day,part,answer,updated_at,updated_at,1 FROM rehearsal_defaults
    WHERE member_id=? AND part=?`

// SetWeeklyAnswer updates just the generated answers, even when the member
// has already filled in one of the dates before the series was created.
func (s *Store) SetWeeklyAnswer(ctx context.Context, m Member, w WeeklyAnswer) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.ExecContext(ctx, `DELETE FROM availability WHERE member_id=? AND part=? AND weekly=1
        AND day>=date('now','localtime') AND CAST(strftime('%w',day) AS INTEGER)=?`, m.ID, w.Part, w.Weekday); err != nil {
		return err
	}
	if w.Answer == "" {
		_, err = tx.ExecContext(ctx, `DELETE FROM weekly_answers WHERE member_id=? AND part=? AND weekday=?`, m.ID, w.Part, w.Weekday)
	} else {
		if _, err = tx.ExecContext(ctx, `INSERT INTO weekly_answers(workspace_id,member_id,weekday,part,answer)
            VALUES(?,?,?,?,?) ON CONFLICT(member_id,weekday,part) DO UPDATE SET answer=excluded.answer,updated_at=excluded.updated_at`,
			m.Workspace.ID, m.ID, w.Weekday, w.Part, w.Answer); err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, applyWeekly+` AND weekday=? ON CONFLICT DO NOTHING`, m.ID, w.Part, w.Weekday)
	}
	if err != nil {
		return err
	}
	return tx.Commit()
}

// WeeklyDays includes the first rehearsal and the last occurrence on or
// before the chosen end date. Civil dates only: DST cannot skip a rehearsal.
func WeeklyDays(first, until string) []string {
	day, err := time.Parse(time.DateOnly, first)
	end, err2 := time.Parse(time.DateOnly, until)
	if err != nil || err2 != nil || end.Before(day.AddDate(0, 0, 7)) || end.After(day.AddDate(0, 0, 364)) {
		return nil
	}
	var days []string
	for ; !day.After(end); day = day.AddDate(0, 0, 7) {
		days = append(days, day.Format(time.DateOnly))
	}
	return days
}

type WeeklyCount struct {
	Day   string `json:"day"`
	Can   int    `json:"can"`
	Total int    `json:"total"`
}

// WeeklyPreview follows the planner: explicit dates and automatic busy
// answers precede defaults. Stale standing yeses count as maybe (M22).
func (s *Store) WeeklyPreview(ctx context.Context, m Member, p Planner, days []string, part string) ([]WeeklyCount, error) {
	first, _ := time.Parse(time.DateOnly, days[0])
	rows, err := s.DB.QueryContext(ctx, `SELECT member_id,answer,updated_at FROM weekly_answers WHERE workspace_id=? AND weekday=? AND part=?`, m.Workspace.ID, first.Weekday(), part)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	defaults := map[int64]Availability{}
	for rows.Next() {
		a := Availability{Weekly: true}
		if err := rows.Scan(&a.Member, &a.Answer, &a.Confirmed); err != nil {
			return nil, err
		}
		defaults[a.Member] = a
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	dated := map[string]map[int64]Availability{}
	for _, a := range p.Availability {
		if a.Part == part {
			if dated[a.Day] == nil {
				dated[a.Day] = map[int64]Availability{}
			}
			dated[a.Day][a.Member] = a
		}
	}
	expected := map[int64]bool{}
	for _, slot := range p.Lineup {
		expected[slot.Member] = true
	}
	today := time.UnixMilli(p.Now).Format(time.DateOnly)
	cutoff := time.UnixMilli(p.Now).Add(-StaleAfter).Unix()
	var out []WeeklyCount
	for _, day := range days {
		c := WeeklyCount{Day: day}
		for _, player := range p.Members {
			a, ok := dated[day][player.ID]
			if !ok && day >= today {
				a = defaults[player.ID]
			}
			if player.Tier == TierLid || expected[player.ID] || a.Answer != "" {
				c.Total++
			}
			if a.Answer == "kan" && (day < today || !StandingStale(a, cutoff)) {
				c.Can++
			}
		}
		out = append(out, c)
	}
	return out, nil
}

// CreateWeekly creates all dates or none. Each has its own revision,
// discussion, state and line-up, just like a single rehearsal.
func (s *Store) CreateWeekly(ctx context.Context, m Member, e Event, days []string) (Event, error) {
	if e.Kind != "repetitie" || len(days) < 2 || days[0] != e.Day {
		return Event{}, ErrConflict
	}
	if err := s.checkSetlist(ctx, m.Workspace.ID, e.Setlist); err != nil {
		return Event{}, err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return Event{}, err
	}
	defer tx.Rollback()
	res, err := tx.ExecContext(ctx, `INSERT INTO event_series(workspace_id,anchor_day,cadence,occurrences) VALUES(?,?,'weekly',?)`, m.Workspace.ID, e.Day, len(days))
	if err != nil {
		return Event{}, err
	}
	series, err := res.LastInsertId()
	if err != nil {
		return Event{}, err
	}
	// One set per gig: the set goes with the first date only.
	if e.Setlist, err = ownSet(ctx, tx, m.Workspace.ID, 0, e.Setlist); err != nil {
		return Event{}, err
	}
	var first int64
	for _, day := range days {
		e.Day = day
		id, err := insertEvent(ctx, tx, m, e)
		if err != nil {
			return Event{}, err
		}
		if first == 0 {
			first = id
			e.Setlist = 0
		}
		if _, err = tx.ExecContext(ctx, `UPDATE events SET series_id=? WHERE id=?`, series, id); err != nil {
			return Event{}, err
		}
	}
	if err = tx.Commit(); err != nil {
		return Event{}, err
	}
	return s.Event(ctx, m.Workspace.ID, first)
}

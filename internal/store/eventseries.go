package store

import (
	"context"
	"database/sql"
	"time"
)

// MonthlyRule describes the usual evening without disclosing any other
// occurrence's date or ID. Visibility can change independently per date.
type MonthlyRule struct {
	Ordinal int          `json:"ordinal"`
	Weekday time.Weekday `json:"weekday"`
}

func monthlyRule(anchor string) *MonthlyRule {
	if anchor == "" {
		return nil
	}
	d, err := time.Parse(time.DateOnly, anchor)
	if err != nil {
		return nil
	}
	return &MonthlyRule{Ordinal: 1 + (d.Day()-1)/7, Weekday: d.Weekday()}
}

// monthlyWeekdays keeps the ordinal weekday in local calendar dates. A
// fifth Thursday skips months without one. Never roll over into next month.
func monthlyWeekdays(day string, count int) ([]string, error) {
	anchor, err := time.Parse(time.DateOnly, day)
	if err != nil || count < 2 || count > 12 {
		return nil, ErrConflict
	}
	dates := []string{day}
	month := anchor.AddDate(0, 0, 1-anchor.Day())
	for len(dates) < count {
		month = month.AddDate(0, 1, 0)
		if month.Year() > 2100 {
			return nil, ErrConflict
		}
		offset := (int(anchor.Weekday())-int(month.Weekday())+7)%7 + 7*((anchor.Day()-1)/7)
		next := month.AddDate(0, 0, offset)
		if next.Month() == month.Month() {
			dates = append(dates, next.Format(time.DateOnly))
		}
	}
	return dates, nil
}

// createJamSeries runs inside the host form's revision-checked transaction.
// Use the saved settings, including instruments the caller left unchanged.
// The private notes, actual programme and attendance belong to one date.
func createJamSeries(ctx context.Context, tx *sql.Tx, m Member, e SceneEvent, day, part, start string, count int, publish bool) error {
	dates, err := monthlyWeekdays(day, count)
	if err != nil {
		return err
	}
	var place string
	if err := tx.QueryRowContext(ctx, "SELECT place FROM events WHERE workspace_id=? AND id=? AND series_id IS NULL", e.Band, e.ID).Scan(&place); err != nil {
		if err == sql.ErrNoRows {
			return ErrStale
		}
		return err
	}
	res, err := tx.ExecContext(ctx, "INSERT INTO event_series(workspace_id,anchor_day,cadence,occurrences) VALUES(?,?,'monthly_weekday',?)", e.Band, day, count)
	if err != nil {
		return err
	}
	series, err := res.LastInsertId()
	if err != nil {
		return err
	}
	for _, date := range dates[1:] {
		id, err := insertEvent(ctx, tx, m, Event{Day: date, Part: part, Kind: e.PlanKind, Start: start, Place: place, State: e.State})
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO social_events(event_id,workspace_id,visibility,hub_kind,region,address,blurb,approval,guest_cap,play_cap,rules,share_lyrics,votes_locked,public,created_at,updated_at)
    SELECT ?, workspace_id,visibility,hub_kind,region,address,blurb,approval,guest_cap,play_cap,rules,0,0,public AND ?,updated_at,updated_at
    FROM social_events WHERE event_id=?`, id, publish, e.ID); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, "INSERT INTO jam_instruments(event_id,instrument,cap) SELECT ?,instrument,cap FROM jam_instruments WHERE event_id=?", id, e.ID); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, "UPDATE events SET series_id=? WHERE id=?", series, id); err != nil {
			return err
		}
	}
	_, err = tx.ExecContext(ctx, "UPDATE events SET series_id=? WHERE id=?", series, e.ID)
	return err
}

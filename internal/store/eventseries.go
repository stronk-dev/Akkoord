package store

import (
	"context"
	"database/sql"
	"time"
)

// MonthlyRule describes the usual evening without disclosing any other
// occurrence's date or ID. Visibility can change independently per date.
type MonthlyRule struct {
	Ordinal   int          `json:"ordinal"`
	Weekday   time.Weekday `json:"weekday"`
	Following bool         `json:"following,omitempty"`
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
// A host without a band (e.Band 0) owns the schedule and its dates by account,
// with the same venue and city on every date.
func createJamSeries(ctx context.Context, tx *sql.Tx, m Member, e SceneEvent, id int64, day, part, start string, count int, publish bool) error {
	dates, err := monthlyWeekdays(day, count)
	if err != nil {
		return err
	}
	personal := e.Band == 0
	var place, host, venue, city string
	if err := tx.QueryRowContext(ctx, `SELECT place,host_name,venue,city FROM events WHERE id=? AND series_id IS NULL
        AND (workspace_id=?2 OR (?2 IS NULL AND workspace_id IS NULL AND owner_account=?3))`, id, nullable(e.Band), m.Account).Scan(&place, &host, &venue, &city); err != nil {
		if err == sql.ErrNoRows {
			return ErrStale
		}
		return err
	}
	var res sql.Result
	if personal {
		res, err = tx.ExecContext(ctx, "INSERT INTO event_series(owner_account,anchor_day,cadence,occurrences) VALUES(?,?,'monthly_weekday',?)", m.Account, day, count)
	} else {
		res, err = tx.ExecContext(ctx, "INSERT INTO event_series(workspace_id,anchor_day,cadence,occurrences) VALUES(?,?,'monthly_weekday',?)", e.Band, day, count)
	}
	if err != nil {
		return err
	}
	series, err := res.LastInsertId()
	if err != nil {
		return err
	}
	for _, date := range dates[1:] {
		var next int64
		if personal {
			r, err := tx.ExecContext(ctx, `INSERT INTO events(owner_account,host_name,venue,city,day,part,start,kind,state_at) VALUES (?,?,?,?,?,?,?,'repetitie',?)`, m.Account, host, venue, city, date, part, nullable(start), nowMS())
			if err != nil {
				return err
			}
			if next, err = r.LastInsertId(); err != nil {
				return err
			}
		} else if next, err = insertEvent(ctx, tx, m, Event{Day: date, Part: part, Kind: e.PlanKind, Start: start, Place: place, State: e.State}); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO social_events(event_id,workspace_id,visibility,hub_kind,region,address,blurb,approval,guest_cap,play_cap,rules,share_lyrics,votes_locked,public,created_at,updated_at,level)
    SELECT ?, workspace_id,visibility,hub_kind,region,address,blurb,approval,guest_cap,play_cap,rules,0,0,public AND ?,updated_at,updated_at,level
    FROM social_events WHERE event_id=?`, next, publish, id); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, "INSERT INTO jam_instruments(event_id,instrument,cap) SELECT ?,instrument,cap FROM jam_instruments WHERE event_id=?", next, id); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, "UPDATE events SET series_id=? WHERE id=?", series, next); err != nil {
			return err
		}
	}
	_, err = tx.ExecContext(ctx, "UPDATE events SET series_id=? WHERE id=?", series, id)
	return err
}

// FollowSeries takes a visible occurrence, never an arbitrary series id.
// The host does not learn who follows or how many people follow.
func (s *Store) FollowSeries(ctx context.Context, acct, event int64, on bool) error {
	query := `DELETE FROM event_series_follows WHERE account_id=? AND series_id=(SELECT series_id FROM events WHERE id=?)`
	if on {
		query = `INSERT OR IGNORE INTO event_series_follows(account_id,series_id)
            SELECT ?,series_id FROM events WHERE id=? AND series_id IS NOT NULL`
	}
	_, err := s.DB.ExecContext(ctx, query, acct, event)
	return err
}

func (s *Store) FollowingSeries(ctx context.Context, acct, event int64) (bool, error) {
	var on bool
	err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM event_series_follows f
        JOIN events e ON e.series_id=f.series_id WHERE f.account_id=? AND e.id=?)`, acct, event).Scan(&on)
	return on, err
}

// Shared by insertion, bell and unread count. SceneVisible for a confirmed
// non-host without any answer (including pending, waitlisted and removed).
// A fan may come as audience. Never advertise a date through a block.
const seriesCandidate = ` FROM event_series_follows f
    JOIN events e ON e.series_id=f.series_id
    JOIN social_events se ON se.event_id=e.id
    LEFT JOIN workspaces w ON w.id=e.workspace_id
    LEFT JOIN members host ON host.id=e.created_by
    WHERE se.hub_kind='jam' AND e.state='bevestigd'
    AND NOT EXISTS (SELECT 1 FROM accounts a WHERE a.id=f.account_id AND a.frozen_until>?)
    AND EXISTS (SELECT 1 FROM members m WHERE m.account_id=f.account_id AND m.removed_at IS NULL AND m.tier IN ('lid','invaller','aanhang'))
    AND NOT EXISTS (SELECT 1 FROM members m WHERE m.account_id=f.account_id AND m.workspace_id=e.workspace_id AND m.removed_at IS NULL AND m.tier IN ('lid','invaller','wacht'))
    AND (se.visibility='hub' OR (se.visibility='aanhang' AND EXISTS (
        SELECT 1 FROM members m WHERE m.account_id=f.account_id AND m.workspace_id=e.workspace_id AND m.removed_at IS NULL AND m.tier='aanhang')))
    AND f.account_id IS NOT e.owner_account
    AND NOT EXISTS (SELECT 1 FROM event_rsvps r WHERE r.event_id=e.id AND r.account_id=f.account_id)
    AND NOT EXISTS (SELECT 1 FROM person_blocks b WHERE (b.account_id=coalesce(host.account_id,e.owner_account) AND b.blocked_account=f.account_id)
        OR (b.account_id=f.account_id AND (b.blocked_member=host.id OR b.blocked_account=e.owner_account)))`

// MaybeSeries asks only in weeks with a real, still upcoming date. Unlike
// the band digest, this works for dates shared months before the follow.
func (s *Store) MaybeSeries(ctx context.Context, acct int64, now time.Time) error {
	monday := now.AddDate(0, 0, -((int(now.Weekday()) + 6) % 7))
	week := monday.Format(time.DateOnly)
	// Keep frequent badge refreshes read-only unless a new question is due.
	// The unique index also guards against concurrent reads by two devices.
	const due = seriesCandidate + ` AND f.account_id=? AND e.day>=? AND e.day<?
        AND NOT EXISTS(SELECT 1 FROM scene_notices n WHERE n.kind='event' AND n.what='series'
            AND n.event_id IS NOT NULL AND n.account_id=f.account_id AND n.detail=f.series_id||'/'||?)`
	args := []any{now.Unix(), acct, now.Format(time.DateOnly), monday.AddDate(0, 0, 7).Format(time.DateOnly), week}
	var found bool
	if err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1`+due+`)`, args...).Scan(&found); err != nil || !found {
		return err
	}
	res, err := s.DB.ExecContext(ctx, `INSERT OR IGNORE INTO scene_notices(account_id,kind,event_id,band_name,day,what,created_at,detail)
        SELECT f.account_id,'event',e.id,coalesce(w.name,e.host_name),e.day,'series',?,f.series_id||'/'||?`+due+`
        ORDER BY e.day, e.part='avond', e.start,e.id`, append([]any{now.UnixMilli(), week}, args...)...)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n > 0 {
		s.noticed(acct, 0, 0)
	}
	return nil
}

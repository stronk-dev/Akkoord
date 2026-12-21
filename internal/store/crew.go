package store

import (
	"context"
	"strconv"
	"strings"
	"time"
)

// CrewExpiry is a calendar boundary in the server's event timezone. A
// daylight saving change can make the last night shorter or longer.
func CrewExpiry(day string) int64 {
	d, err := time.ParseInLocation(time.DateOnly, day, time.Local)
	if err != nil {
		return 0
	}
	return time.Date(d.Year(), d.Month(), d.Day()+1, 12, 0, 0, 0, time.Local).Unix()
}

func (s *Store) currentCrewNotice(ctx context.Context, m Member, n *Notice) bool {
	var day string
	if n.What == "ended" {
		var ok bool
		return s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM crew_candidates WHERE host=? AND member_id=?)`, m.Workspace.ID, m.ID).Scan(&ok) == nil && ok
	}
	state, raw, _ := strings.Cut(n.What, ":")
	id, err := strconv.ParseInt(raw, 10, 64)
	if err != nil {
		return false
	}
	if state == "seat" {
		var ok bool
		return m.Tier == TierLid && s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM crew_visible_seats WHERE id=? AND workspace_id=? AND state='pending')`, id, m.Workspace.ID).Scan(&ok) == nil && ok
	}
	if state == "moved" {
		err := s.DB.QueryRowContext(ctx, `SELECT e.day, e.part, coalesce(e.start,'')
          FROM crew_jobs j JOIN events e ON e.id=j.event_id AND e.workspace_id=j.workspace_id
          JOIN crew_active h ON h.job_id=j.id
          WHERE j.id=? AND e.kind='optreden' AND e.state='bevestigd'
          AND h.member_id=? AND h.account_id=? AND h.state IN ('pending','confirmed')`, id, m.ID, m.Account).Scan(&n.Day, &n.CrewPart, &n.CrewStart)
		return err == nil && CrewExpiry(n.Day) > time.Now().Unix()
	}
	if state == "changed" {
		state = "confirmed"
	}
	err = s.DB.QueryRowContext(ctx, `SELECT e.day FROM crew_jobs j JOIN events e ON e.id=j.event_id AND e.workspace_id=j.workspace_id
 WHERE j.id=? AND e.kind='optreden' AND e.state='bevestigd'
 AND ((?='host' AND e.id=? AND EXISTS (SELECT 1 FROM crew_candidates WHERE host=j.workspace_id AND workspace_id=host AND member_id=? AND tier='lid'))
 OR EXISTS (SELECT 1 FROM crew_active h WHERE h.job_id=j.id AND h.member_id=? AND h.state=?))`, id, state, n.Event, m.ID, m.ID, state).Scan(&day)
	return err == nil && CrewExpiry(day) > time.Now().Unix()
}

package store

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"errors"
	"fmt"
	"time"
)

// A check describes an actual gap, never an inferred task or a status we
// write back to the planner. The same subject is dismissed across surfaces.
type PrepCheck struct {
	Check  string          `json:"check"`
	Start  string          `json:"start,omitempty"`
	Target *SongRoleTarget `json:"target,omitempty"`
	Label  string          `json:"label,omitempty"`
}

// PrepChecks is the requested rehearsal's inline checklist. Unlike a
// discovery tip it is available immediately, including on the day itself.
func (s *Store) PrepChecks(ctx context.Context, m Member, event int64, dismiss string) ([]MomentCard, error) {
	now := s.nowTime()
	cards := []MomentCard{}
	if s.MomentsOff(ctx, m.Account) {
		return cards, nil
	}
	var muted bool
	err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM moment_mutes WHERE account_id=? AND kind='prep' AND until>?)`, m.Account, now.UnixMilli()).Scan(&muted)
	if err != nil || muted {
		return cards, err
	}
	items, err := s.bandChecks(ctx, m, event, now)
	if err != nil {
		return nil, err
	}
	// Inline checks are not impressions of the weekly discovery tip.
	// Record only explicit dismissals, rechecking eligibility first.
	for _, item := range items {
		if dismiss != "" {
			if item.Subject != dismiss {
				continue
			}
			_, err := s.DB.ExecContext(ctx, `INSERT INTO moment_cards(account_id,kind,subject,shown_at,done_at,how)
 VALUES (?1,'prep',?2,?3,?3,'dismiss') ON CONFLICT(account_id,kind,subject)
 DO UPDATE SET done_at=excluded.done_at,how=excluded.how WHERE done_at IS NULL`, m.Account, item.Subject, now.UnixMilli())
			return cards, err
		}
		var done bool
		err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM moment_cards WHERE account_id=? AND kind='prep' AND subject=? AND done_at IS NOT NULL)`, m.Account, item.Subject).Scan(&done)
		if err != nil {
			return nil, err
		}
		if !done {
			cards = append(cards, item)
		}
	}
	if dismiss != "" {
		return nil, ErrNotFound
	}
	return cards, nil
}

// event=0 selects suggestions for the existing moment slot above Liedjes.
// Limit each check to one concrete example and use the exact same roster
// and effective availability as the set/rehearsal editor.
func (s *Store) bandChecks(ctx context.Context, m Member, event int64, now time.Time) ([]MomentCard, error) {
	ws := m.Workspace.ID
	if !Full(m.Tier) || !s.bandActive(ctx, ws) {
		return nil, nil
	}
	today := now.Format(time.DateOnly)
	var rehearsal, gig, set, proposal, previous Event
	var next bool
	var events []Event
	rows, err := s.DB.QueryContext(ctx, `SELECT e.id,e.kind,e.state,e.day,e.part,coalesce(e.start,''),e.place,coalesce(e.setlist_id,0),
 max(e.updated_at,coalesce(st.updated_at,0))
 FROM events e LEFT JOIN setlists st ON st.id=e.setlist_id AND st.workspace_id=e.workspace_id
 WHERE e.workspace_id=?1 AND e.state!='geschrapt' AND (e.day>=?2 OR e.id=?3 OR e.id=(
 SELECT id FROM events WHERE workspace_id=?1 AND day<?2 AND kind='repetitie' AND state='bevestigd' ORDER BY day DESC,id DESC LIMIT 1))
 ORDER BY day, CASE part WHEN 'middag' THEN 0 ELSE 1 END,start,e.id`, ws, today, event)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var e Event
		if err := rows.Scan(&e.ID, &e.Kind, &e.State, &e.Day, &e.Part, &e.Start, &e.Place, &e.Setlist, &e.UpdatedAt); err != nil {
			return nil, err
		}
		events = append(events, e)
		if e.Kind == "repetitie" {
			if e.Day < today && e.State == "bevestigd" {
				previous = e
			}
			if e.ID == event || event == 0 && e.Day >= today && e.State == "bevestigd" && rehearsal.ID == 0 {
				rehearsal = e
			}
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if event != 0 && rehearsal.ID == 0 {
		return nil, ErrNotFound
	}
	if event != 0 && rehearsal.Day < today {
		return nil, nil
	}
	for _, e := range events {
		if e.Day < today {
			continue
		}
		if e.Kind == "repetitie" && (event == 0 || e.Day > rehearsal.Day || e.Day == rehearsal.Day && e.Part == "avond" && rehearsal.Part == "middag") {
			next = true
		}
		if e.State == "voorstel" && e.Day <= now.AddDate(0, 0, 7).Format(time.DateOnly) && proposal.ID == 0 {
			proposal = e
		}
		if e.State != "bevestigd" || e.Setlist == 0 {
			continue
		}
		if e.Kind == "optreden" && gig.ID == 0 {
			gig = e
		}
		if set.ID == 0 {
			set = e
		}
	}
	if event != 0 {
		set = rehearsal
	}
	var out []MomentCard
	due := func(e Event) bool { return e.ID != 0 && (event != 0 || e.UpdatedAt <= now.Add(-MomentDelay).Unix()) }
	add := func(e Event, kind string, target *SongRoleTarget, title, label string) {
		// Subject IDs are opaque and carry no song text in account exports.
		h := sha256.Sum256([]byte(fmt.Sprint(ws, "/", kind, "/", e.ID, "/", e.Day, "/", e.Part, "/", target, "/", label)))
		out = append(out, MomentCard{Kind: "prep", Subject: fmt.Sprintf("%x", h[:16]), Event: e.ID, Day: e.Day, Part: e.Part, EventKind: e.Kind, Name: title,
			PrepCheck: PrepCheck{Check: kind, Target: target, Label: label, Start: e.Start}})
	}
	if due(set) {
		roles, err := s.ListSongRoles(ctx, m, SongRoleTarget{Event: set.ID})
		if err != nil {
			return nil, err
		}
	found:
		for _, r := range roles {
			if event == 0 && r.Set == 0 {
				continue
			}
			for _, part := range r.Parts {
				if part.State == "skip" {
					continue
				}
				absent := true
				for _, a := range part.Players {
					for _, v := range r.Members {
						if a.ID == v.ID && v.Answer != "niet" {
							absent = false
						}
					}
				}
				if part.State != "open" && !absent {
					continue
				}
				if event == 0 {
					var changed int64
					err := s.DB.QueryRowContext(ctx, `SELECT max(
       coalesce((SELECT max(created_at) FROM song_role_revisions WHERE workspace_id=?1 AND song_id=?2 AND retired=0 AND part_key=?3
          AND (setlist_id IS NULL OR setlist_id=?4) AND (event_id IS NULL OR event_id=?5)),0),
       coalesce((SELECT max(updated_at) FROM availability WHERE workspace_id=?1 AND day=?6 AND part=?7),0))`,
						ws, r.Song, part.Key, r.Set, r.Event, set.Day, set.Part).Scan(&changed)
					if err != nil {
						return nil, err
					}
					if changed > now.Add(-MomentDelay).Unix() {
						break found
					}
				}
				kind := "open"
				if part.State != "open" {
					kind = "absent"
				}
				add(set, kind, &r.SongRoleTarget, r.Title, part.Label)
				break found
			}
		}
	}
	if due(gig) {
		var song int64
		var title string
		err := s.DB.QueryRowContext(ctx, `SELECT s.id,s.title FROM setlists l,json_each(l.body_json,'$.items') i
 JOIN songs s ON s.id=i.value->>'song' AND s.workspace_id=l.workspace_id
 WHERE l.id=? AND l.workspace_id=? AND s.deleted_at IS NULL AND s.status='uitzoeken' ORDER BY i.key LIMIT 1`, gig.Setlist, ws).Scan(&song, &title)
		if err == nil {
			add(gig, "song", &SongRoleTarget{Song: song, Set: gig.Setlist, Event: gig.ID}, title, "")
		} else if !errors.Is(err, sql.ErrNoRows) {
			return nil, err
		}
	}
	if due(proposal) {
		add(proposal, "date", nil, "", "")
	}
	if m.Tier == TierLid && due(rehearsal) && rehearsal.State == "bevestigd" {
		reason, err := s.roomGap(ctx, ws, rehearsal)
		if err != nil {
			return nil, err
		}
		if reason != "" {
			add(rehearsal, reason, nil, "", "")
		}
	}
	if event != 0 {
		previous = rehearsal
	}
	if !next && due(previous) {
		add(previous, "next", nil, "", "")
	}
	return out, nil
}

// No separate confirmation flag exists. For members of a shared room,
// compare their own bookings with the actual start (or day part), never
// disclosing the other band's name, times or booking notes.
func (s *Store) roomGap(ctx context.Context, ws int64, e Event) (string, error) {
	var pending, confirmed bool
	if err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM venue_choices WHERE event_id=?1), EXISTS(SELECT 1 FROM venue_choices c JOIN events e ON e.id=c.event_id WHERE e.id=?1 AND e.workspace_id=?2 AND c.phase='confirmed' AND `+venueCurrent+`)`, e.ID, ws).Scan(&pending, &confirmed); err != nil {
		return "", err
	}
	if confirmed {
		return "", nil
	}
	if pending {
		return "book", nil
	}
	var booked, conflict, rooms bool
	err := s.DB.QueryRowContext(ctx, `WITH slots AS (
 SELECT b.id,EXISTS(SELECT 1 FROM room_bookings o WHERE o.room_id=b.room_id AND o.id!=b.id
 AND o.day=b.day AND o.start<b.until AND b.start<o.until) clash FROM room_bookings b
 JOIN room_bands x ON x.room_id=b.room_id AND x.workspace_id=b.workspace_id
 WHERE b.workspace_id=?1 AND b.day=?2 AND CASE WHEN ?3!='' THEN b.start<=?3 AND ?3<b.until
 WHEN ?4='middag' THEN b.start<'18:00' ELSE b.until>'18:00' END)
 SELECT EXISTS(SELECT 1 FROM slots),EXISTS(SELECT 1 FROM slots WHERE clash),
 EXISTS(SELECT 1 FROM room_bands WHERE workspace_id=?1)`, ws, e.Day, e.Start, e.Part).Scan(&booked, &conflict, &rooms)
	if err != nil {
		return "", err
	}
	switch {
	case conflict:
		return "clash", nil
	case booked || e.Place != "":
		return "", nil
	case rooms:
		return "book", nil
	default:
		return "place", nil
	}
}

// LastEvening: the band's most recent confirmed appointment before today, for
// the Spoor's Terugluisteren station of a band that does not record (K27).
type LastEvening struct {
	ID   int64
	Day  string
	Kind string
}

// LastEveningOf returns the band's last confirmed appointment before today,
// or nil when there is none.
func (s *Store) LastEveningOf(ctx context.Context, ws int64, today string) (*LastEvening, error) {
	var e LastEvening
	err := s.DB.QueryRowContext(ctx, `SELECT id, day, kind FROM events WHERE workspace_id=? AND day<? AND state='bevestigd'
 ORDER BY day DESC, CASE part WHEN 'middag' THEN 0 ELSE 1 END DESC, id DESC LIMIT 1`, ws, today).Scan(&e.ID, &e.Day, &e.Kind)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &e, nil
}

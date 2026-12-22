package store

import (
	"context"
	"database/sql"
	"strings"
)

// One public page per night (/uitagenda/{id}, band leader's decision of 22
// Dec 2026, P0-40): the same event and the same "Openbaar" rule as the
// public agenda (publicEventSelect, openbaar), plus what someone needs who
// wants to play there: the town of a night hosted by a person, the
// instruments the host asks for with a place left, whether an open rehearsal
// has room, and the house rules. Never the venue, the address, the planner
// place or note, participants, songs or counts.

// PublicNight is a night on its own public page.
type PublicNight struct {
	PublicEvent
	Band        int64    // the host band (0: a night hosted by a person); for its logo only, never shown
	City        string   // a person's night: its town (never the venue or the address)
	Instruments []string // a jam: every instrument the host asks for, by rank
	Open        []string // a jam: those with a place left (no cap or fewer going than the cap)
	Room        bool     // an open rehearsal: a place left to play (or no cap)
	Rules       string   // the house rules, ticked once when signing up to play
	Past        bool     // the day is before `today`
}

// Play: may someone ask to play at this night? A jam or an open rehearsal on
// the scene, not cancelled and not over.
func (n PublicNight) Play() bool {
	return n.Scene && (n.Kind == "jam" || n.Kind == "open") && !n.Cancelled && !n.Past
}

// PublicNight loads event id when it is Openbaar now (the agenda's rule,
// checked on every read): ErrNotFound for anything else. A past night stays
// readable (Past), so a link shared before the night still says what it was.
func (s *Store) PublicNight(ctx context.Context, id int64, today string) (PublicNight, error) {
	evs, err := s.publicEvents(ctx, `e.id = ? AND `+s.openbaar(), id)
	if err != nil {
		return PublicNight{}, err
	}
	if len(evs) == 0 {
		return PublicNight{}, ErrNotFound
	}
	n := PublicNight{PublicEvent: evs[0], Past: evs[0].Day < today}
	var rules string
	if err := s.DB.QueryRowContext(ctx, `SELECT coalesce(e.workspace_id, 0), e.city, coalesce(se.rules, '')
		FROM events e LEFT JOIN social_events se ON se.event_id = e.id WHERE e.id = ?`, id).Scan(&n.Band, &n.City, &rules); err != nil {
		return PublicNight{}, err
	}
	if n.Band != 0 {
		n.City = "" // a band's night says its region; the planner place stays inside the band
	}
	if !n.Scene {
		return n, nil
	}
	n.Rules = rules
	switch n.Kind {
	case "jam":
		js, err := s.JamInstruments(ctx, id)
		if err != nil {
			return PublicNight{}, err
		}
		for _, j := range js {
			n.Instruments = append(n.Instruments, j.Instrument)
			if j.Cap <= 0 || j.Going < j.Cap {
				n.Open = append(n.Open, j.Instrument)
			}
		}
	case "open":
		e, err := s.SceneEvent(ctx, id)
		if err != nil {
			return PublicNight{}, err
		}
		n.Room = s.room(ctx, e, CatPlay, "")
	}
	return n, nil
}

// NightAsk is the night an account request carries ("Ik wil meespelen").
type NightAsk struct {
	Account    int64
	Event      int64
	Instrument string
	Rules      bool // the house rules were ticked with the request
}

// NightInstrument: the instrument a sign-up from a request plays at night n:
// the one chosen with the request when the host still asks for it, else
// the first of the requester's own instruments the host asks for; at a
// jam without a list the chosen or first one. "" when none fits.
func NightInstrument(n PublicNight, chosen string, own []string) string {
	if n.Kind != "jam" {
		return ""
	}
	want := append([]string{strings.ToLower(strings.TrimSpace(chosen))}, own...)
	for _, w := range want {
		w = strings.ToLower(strings.TrimSpace(w))
		if w == "" {
			continue
		}
		if len(n.Instruments) == 0 {
			return w
		}
		for _, i := range n.Instruments {
			if i == w {
				return w
			}
		}
	}
	return ""
}

// SignUpRequested: a musician whose account was just made from a request
// with this night asks to play there. Like any sign-up of a new account
// (probation) it waits for the host (pending), whatever the night's
// approval setting. Never over an existing answer or a removal. Returns
// false when nothing was added.
func (s *Store) SignUpRequested(ctx context.Context, e SceneEvent, acct int64, inst string) (bool, error) {
	if (e.Kind != "jam" && e.Kind != "open") || e.Kind == "jam" && inst == "" {
		return false, ErrCategory
	}
	if e.Kind == "open" {
		inst = ""
	}
	name := s.PersonName(ctx, acct)
	if name == "" {
		return false, ErrForbidden
	}
	added := false
	err := s.tx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `INSERT INTO scene_people(account_id, name) VALUES (?, ?) ON CONFLICT(account_id) DO NOTHING`, acct, name); err != nil {
			return err
		}
		now := nowMS()
		res, err := tx.ExecContext(ctx, `INSERT INTO event_rsvps(event_id, account_id, member_id, category, instrument, status, show_name, note, created_at, updated_at)
			VALUES (?, ?, NULL, ?, ?, 'pending', 0, '', ?, ?) ON CONFLICT(event_id, account_id) DO NOTHING`, e.ID, acct, CatPlay, inst, now, now)
		if err != nil {
			return err
		}
		n, _ := res.RowsAffected()
		added = n == 1
		return nil
	})
	return added, err
}

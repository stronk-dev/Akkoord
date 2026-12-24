package store

import (
	"context"
	"database/sql"
	"errors"
	"time"
)

// The kladblok of an evening (migration 0235, docs/DESIGN.md §10.17): loose
// typed lines per night. A line is the author's alone (scope "me") or the
// band's (scope "band": lid and invaller). Visibility is decided here, in
// padVisible, for every read and write; nothing else reads pad_lines except
// the night index (counts and search over the viewer's visible lines only),
// LinkNight (moving a loose evening onto its new appointment) and the exports.

const (
	PadMe   = "me"
	PadBand = "band"
)

// PadLine is one line as its viewer sees it.
type PadLine struct {
	ID     int64  `json:"id"`
	Night  string `json:"night"`
	Scope  string `json:"scope"` // me | band
	Body   string `json:"body"`
	At     int64  `json:"at"` // unix ms, typed on the device
	Author string `json:"author"`
	Member int64  `json:"member,omitempty"`
	Mine   bool   `json:"mine"`
	Edited bool   `json:"edited,omitempty"`
}

// PadNight is a night as the kladblok shows it: the appointment's kind,
// place and start, or a loose evening (Event 0).
type PadNight struct {
	Key   string `json:"key"`
	Day   string `json:"day"`
	Part  string `json:"part,omitempty"`
	Event int64  `json:"event,omitempty"`
	Kind  string `json:"kind,omitempty"`
	Place string `json:"place,omitempty"`
	Start string `json:"start,omitempty"`
	State string `json:"state,omitempty"`
}

// padVisible: the lines of band ?1 that member ?2 may read.
const padVisible = `p.workspace_id=?1 AND (p.scope='band' OR p.author_id=?2)`

// padNight resolves a night key in m's band: an appointment of the band
// (its current day and part, whatever the key said), or a loose evening.
func (s *Store) padNight(ctx context.Context, q queryer, m Member, n Night) (PadNight, error) {
	if !Full(m.Tier) {
		return PadNight{}, ErrNotFound
	}
	if n.Event == 0 {
		return PadNight{Key: n.Key(), Day: n.Day, Part: n.Part}, nil
	}
	out := PadNight{Event: n.Event}
	err := q.QueryRowContext(ctx, `SELECT day, part, kind, coalesce(place, ''), coalesce(start, ''), state FROM events WHERE id=? AND workspace_id=?`, n.Event, m.Workspace.ID).
		Scan(&out.Day, &out.Part, &out.Kind, &out.Place, &out.Start, &out.State)
	if errors.Is(err, sql.ErrNoRows) {
		return PadNight{}, ErrNotFound
	}
	out.Key = NightKey(out.Day, out.Part, out.Event)
	return out, err
}

// PadNightOf is the night a key names for m (ErrNotFound: not in m's band).
func (s *Store) PadNightOf(ctx context.Context, m Member, n Night) (PadNight, error) {
	return s.padNight(ctx, s.DB, m, n)
}

// PadToday lists the band's appointments of day (not cancelled), for the
// device to decide which evening is running (web padnight.ts).
func (s *Store) PadToday(ctx context.Context, m Member, day string) ([]PadNight, error) {
	out := []PadNight{}
	if !Full(m.Tier) {
		return out, nil
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT id, day, part, kind, coalesce(place, ''), coalesce(start, ''), state FROM events
		WHERE workspace_id=? AND day=? AND state!='geschrapt' ORDER BY start, part, id`, m.Workspace.ID, day)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var n PadNight
		if err := rows.Scan(&n.Event, &n.Day, &n.Part, &n.Kind, &n.Place, &n.Start, &n.State); err != nil {
			return nil, err
		}
		n.Key = NightKey(n.Day, n.Part, n.Event)
		out = append(out, n)
	}
	return out, rows.Err()
}

// padSelect reads a line at its night (an afspraak's night at the
// afspraak's day); a line without a night at its appointment or its own day.
const padSelect = `SELECT p.id, coalesce(g.day, e.day, p.day), coalesce(g.part, e.part, p.part),
	CASE WHEN g.id IS NULL THEN coalesce(p.event_id, 0) ELSE coalesce(g.event_id, 0) END, p.scope, p.body, p.taken_at,
	coalesce(m.display_name, p.author_label), coalesce(p.author_id, 0), p.edited_at IS NOT NULL
	FROM pad_lines p LEFT JOIN nights g ON g.id = p.night_id LEFT JOIN events e ON e.id = p.event_id LEFT JOIN members m ON m.id = p.author_id`

// padAtNight: line p sits at night (?3 day, ?4 part, ?5 event).
var padAtNight = atNightSQL("p", "p.part", "coalesce(p.event_id,0)", "?3", "?4", "?5")

func scanPad(rows interface{ Scan(...any) error }, viewer int64) (PadLine, error) {
	var l PadLine
	var day, part string
	var ev int64
	err := rows.Scan(&l.ID, &day, &part, &ev, &l.Scope, &l.Body, &l.At, &l.Author, &l.Member, &l.Edited)
	l.Night = NightKey(day, part, ev)
	l.Mine = l.Member != 0 && l.Member == viewer
	return l, err
}

// PadLines lists the lines of night n that m may read, in typing order.
func (s *Store) PadLines(ctx context.Context, m Member, n Night) (PadNight, []PadLine, error) {
	night, err := s.padNight(ctx, s.DB, m, n)
	if err != nil {
		return night, nil, err
	}
	rows, err := s.DB.QueryContext(ctx, padSelect+` WHERE `+padVisible+` AND `+padAtNight+` ORDER BY p.taken_at, p.id`,
		m.Workspace.ID, m.ID, night.Day, night.Part, night.Event)
	if err != nil {
		return night, nil, err
	}
	defer rows.Close()
	out := []PadLine{}
	for rows.Next() {
		l, err := scanPad(rows, m.ID)
		if err != nil {
			return night, nil, err
		}
		out = append(out, l)
	}
	return night, out, rows.Err()
}

// PadLineOf reads one line m may see.
func (s *Store) PadLineOf(ctx context.Context, m Member, id int64) (PadLine, error) {
	if !Full(m.Tier) {
		return PadLine{}, ErrNotFound
	}
	l, err := scanPad(s.DB.QueryRowContext(ctx, padSelect+` WHERE `+padVisible+` AND p.id = ?3`, m.Workspace.ID, m.ID, id), m.ID)
	if errors.Is(err, sql.ErrNoRows) {
		return l, ErrNotFound
	}
	return l, err
}

// AddPadLine stores a line on night n. A line already stored under the same
// client id (a resent queue entry) is returned as it is (created false).
func (s *Store) AddPadLine(ctx context.Context, m Member, n Night, scope, body string, at int64, client string) (PadLine, bool, error) {
	if scope != PadMe && scope != PadBand {
		return PadLine{}, false, ErrBadChoice
	}
	night, err := s.padNight(ctx, s.DB, m, n)
	if err != nil {
		return PadLine{}, false, err
	}
	if client != "" {
		var id int64
		err := s.DB.QueryRowContext(ctx, `SELECT id FROM pad_lines WHERE author_id=? AND client=?`, m.ID, client).Scan(&id)
		if err == nil {
			l, err := s.PadLineOf(ctx, m, id)
			return l, false, err
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return PadLine{}, false, err
		}
	}
	now := time.Now().UnixMilli()
	if at <= 0 || at > now+5*60*1000 {
		at = now
	}
	var ev any
	if night.Event != 0 {
		ev = night.Event
	}
	var acct any
	if m.Account != 0 {
		acct = m.Account
	}
	res, err := s.DB.ExecContext(ctx, `INSERT INTO pad_lines(workspace_id, day, part, event_id, author_id, author_account, author_label, scope, body, client, taken_at, created_at)
		VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`, m.Workspace.ID, night.Day, night.Part, ev, m.ID, acct, m.DisplayName, scope, body, client, at, now)
	if err != nil {
		return PadLine{}, false, err
	}
	id, _ := res.LastInsertId()
	if k, _ := res.RowsAffected(); k == 0 {
		// A racing resend of the same client id won.
		if err := s.DB.QueryRowContext(ctx, `SELECT id FROM pad_lines WHERE author_id=? AND client=?`, m.ID, client).Scan(&id); err != nil {
			return PadLine{}, false, err
		}
		l, err := s.PadLineOf(ctx, m, id)
		return l, false, err
	}
	// A line written on the Losse avond is that choice (the kladblok offers
	// the afspraak beside it), so it does not join the afspraak by itself.
	if err := syncNightsWith(ctx, s.DB, m.Workspace.ID, m.ID, true, nightPad.name); err != nil {
		return PadLine{}, false, err
	}
	l, err := s.PadLineOf(ctx, m, id)
	return l, true, err
}

// EditPadLine changes the author's own line: its text, its scope, or both.
// It returns the line before and after (a scope change is announced to
// both audiences).
func (s *Store) EditPadLine(ctx context.Context, m Member, id int64, body, scope *string) (before, after PadLine, err error) {
	before, err = s.PadLineOf(ctx, m, id)
	if err != nil {
		return
	}
	if !before.Mine {
		return before, before, ErrForbidden
	}
	if scope != nil && *scope != PadMe && *scope != PadBand {
		return before, before, ErrBadChoice
	}
	if body != nil && *body != before.Body {
		if _, err = s.DB.ExecContext(ctx, `UPDATE pad_lines SET body=?, edited_at=? WHERE id=? AND author_id=?`, *body, time.Now().UnixMilli(), id, m.ID); err != nil {
			return
		}
	}
	if scope != nil && *scope != before.Scope {
		if _, err = s.DB.ExecContext(ctx, `UPDATE pad_lines SET scope=? WHERE id=? AND author_id=?`, *scope, id, m.ID); err != nil {
			return
		}
	}
	after, err = s.PadLineOf(ctx, m, id)
	return
}

// DeletePadLine removes the author's own line for good.
func (s *Store) DeletePadLine(ctx context.Context, m Member, id int64) (PadLine, error) {
	l, err := s.PadLineOf(ctx, m, id)
	if err != nil {
		return l, err
	}
	if !l.Mine {
		return l, ErrForbidden
	}
	_, err = s.DB.ExecContext(ctx, `DELETE FROM pad_lines WHERE id=? AND author_id=?`, id, m.ID)
	return l, err
}

// padSeen: m has a line of night n to read (a loose evening with only
// kladblok lines is still an evening to link, nightlink.go).
func padSeen(ctx context.Context, q queryer, m Member, n Night) (bool, error) {
	var ok bool
	err := q.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM pad_lines p WHERE `+padVisible+` AND `+padAtNight+`)`,
		m.Workspace.ID, m.ID, n.Day, n.Part, n.Event).Scan(&ok)
	return ok, err
}

// PadNextRehearsal is the band's next rehearsal or studio day after a
// night's day and not before today (ErrNotFound: none in the agenda).
func (s *Store) PadNextRehearsal(ctx context.Context, m Member, after, today string) (Event, error) {
	var id int64
	err := s.DB.QueryRowContext(ctx, `SELECT id FROM events WHERE workspace_id=? AND kind IN ('repetitie','studio') AND state!='geschrapt'
		AND day>? AND day>=? ORDER BY day, coalesce(start,''), id LIMIT 1`, m.Workspace.ID, after, today).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return Event{}, ErrNotFound
	}
	if err != nil {
		return Event{}, err
	}
	return s.Event(ctx, m.Workspace.ID, id)
}

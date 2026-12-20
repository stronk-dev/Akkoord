package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
)

// Overleg: rehearsal agendas, threads (a subject, band-wide or anchored to a
// song, section, setlist or rehearsal) with their messages, and proposals to
// add or drop a song, which members vote on and a person applies.

// ErrForbidden: the thing exists but belongs to someone else (edit/delete own only).
var ErrForbidden = errors.New("forbidden")

// m0 is a viewer that is nobody in particular (no reactions marked as mine).
func m0(ws int64) Member { return Member{Workspace: Workspace{ID: ws}} }

// ---------- agendas ----------

// Agenda is the agenda of one rehearsal. Rev 0 means none was saved yet.
type Agenda struct {
	Event     Event           `json:"event"`
	Rev       int64           `json:"rev"`
	Body      json.RawMessage `json:"body"`
	UpdatedBy string          `json:"updated_by"`
	UpdatedAt int64           `json:"updated_at"`
	// Next is the next confirmed rehearsal that is not cancelled: open items
	// are carried over only to that one. Pending is an earlier rehearsal that
	// is only proposed or an option, named so the member knows why it is not
	// the target.
	Next    *Event `json:"next,omitempty"`
	Pending *Event `json:"pending,omitempty"`
	// Returned lists the rehearsals items here were carried to that were
	// cancelled or removed since: those items count as open here again.
	Returned []int64   `json:"returned,omitempty"`
	Notes    []Comment `json:"notes"`
}

// Agenda loads the agenda of event id (in band ws), its notes and the next rehearsal.
func (s *Store) Agenda(ctx context.Context, ws, eventID int64) (Agenda, error) {
	ev, err := s.Event(ctx, ws, eventID)
	if err != nil {
		return Agenda{}, err
	}
	a := Agenda{Event: ev, Body: json.RawMessage(`{"items":[]}`)}
	var body string
	err = s.DB.QueryRowContext(ctx, `SELECT a.body_json, a.rev, coalesce(m.display_name, ''), a.updated_at FROM agendas a
		LEFT JOIN members m ON m.id = a.updated_by WHERE a.event_id = ? AND a.workspace_id = ?`, eventID, ws).Scan(&body, &a.Rev, &a.UpdatedBy, &a.UpdatedAt)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return a, err
	}
	if err == nil {
		a.Body = json.RawMessage(body)
	}
	next, err := s.events(ctx, `e.workspace_id = ? AND e.kind = 'repetitie' AND e.state != 'geschrapt' AND e.id != ? AND (e.day > ? OR (e.day = ? AND (e.part = 'avond') > (? = 'avond')))`,
		ws, ev.ID, ev.Day, ev.Day, ev.Part)
	if err != nil {
		return a, err
	}
	for i := range next {
		if next[i].State == "bevestigd" {
			a.Next = &next[i]
			break
		}
		if a.Pending == nil {
			a.Pending = &next[i]
		}
	}
	if a.Returned, err = s.returnedTargets(ctx, ws, a.Body); err != nil {
		return a, err
	}
	a.Notes, err = s.messages(ctx, m0(ws), `v.workspace_id = ? AND v.scope = 'band' AND m.event_id = ? AND m.deleted = 0`, ws, eventID)
	return a, err
}

// returnedTargets: the rehearsals that items of body were carried to and that
// were cancelled or removed since.
func (s *Store) returnedTargets(ctx context.Context, ws int64, body json.RawMessage) ([]int64, error) {
	var doc struct {
		Items []struct {
			Moved int64 `json:"moved"`
		} `json:"items"`
	}
	if json.Unmarshal(body, &doc) != nil {
		return nil, nil
	}
	var out []int64
	seen := map[int64]bool{}
	for _, it := range doc.Items {
		if it.Moved <= 0 || seen[it.Moved] {
			continue
		}
		seen[it.Moved] = true
		var state string
		err := s.DB.QueryRowContext(ctx, `SELECT state FROM events WHERE id = ? AND workspace_id = ? AND kind = 'repetitie'`, it.Moved, ws).Scan(&state)
		if errors.Is(err, sql.ErrNoRows) || err == nil && state == "geschrapt" {
			out = append(out, it.Moved)
		} else if err != nil {
			return nil, err
		}
	}
	return out, nil
}

// SaveAgenda stores body on top of baseRev (0: the first save). A stale rev
// gives ErrStale and the current agenda.
func (s *Store) SaveAgenda(ctx context.Context, m Member, eventID, baseRev int64, body []byte) (Agenda, error) {
	ws := m.Workspace.ID
	if _, err := s.Event(ctx, ws, eventID); err != nil {
		return Agenda{}, err
	}
	var res sql.Result
	var err error
	if baseRev == 0 {
		res, err = s.DB.ExecContext(ctx, `INSERT INTO agendas(event_id, workspace_id, body_json, rev, updated_by, updated_at) VALUES (?,?,?,1,?,?)
			ON CONFLICT(event_id) DO NOTHING`, eventID, ws, string(body), m.ID, now())
	} else {
		res, err = s.DB.ExecContext(ctx, `UPDATE agendas SET body_json = ?, rev = rev + 1, updated_by = ?, updated_at = ?
			WHERE event_id = ? AND workspace_id = ? AND rev = ?`, string(body), m.ID, now(), eventID, ws, baseRev)
	}
	if err != nil {
		return Agenda{}, err
	}
	cur, err := s.Agenda(ctx, ws, eventID)
	if err != nil {
		return cur, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return cur, ErrStale
	}
	return cur, nil
}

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
	Next      *Event          `json:"next,omitempty"` // the next rehearsal, for carrying open items over
	Notes     []Comment       `json:"notes"`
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
	next, err := s.events(ctx, `e.workspace_id = ? AND e.kind = 'repetitie' AND e.id != ? AND (e.day > ? OR (e.day = ? AND (e.part = 'avond') > (? = 'avond')))`,
		ws, ev.ID, ev.Day, ev.Day, ev.Part)
	if err != nil {
		return a, err
	}
	if len(next) > 0 {
		a.Next = &next[0]
	}
	a.Notes, err = s.messages(ctx, m0(ws), `v.workspace_id = ? AND v.scope = 'band' AND m.event_id = ? AND m.deleted = 0`, ws, eventID)
	return a, err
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

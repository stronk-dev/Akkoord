package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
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
	// Carried: per item carried over from earlier rehearsals (its id here),
	// the notes written under it there, the most recent rehearsal first.
	Carried map[string][]Comment `json:"carried"`
	// Prev: the counts of the last rehearsal before this one that had an
	// agenda, for the "vorige keer" line at the top.
	Prev *PrevAgenda `json:"prev,omitempty"`
}

// PrevAgenda is the short summary of an earlier rehearsal's agenda.
type PrevAgenda struct {
	Event Event `json:"event"`
	Items int   `json:"items"`
	Done  int   `json:"done"`
	Moved int   `json:"moved"`
	Notes int   `json:"notes"`
}

// agendaThing is what the store needs of an agenda item to follow it back
// along "Naar volgende repetitie".
type agendaThing struct {
	ID      string `json:"id"`
	Song    int64  `json:"song"`
	Section string `json:"section"`
	Topic   string `json:"topic"`
	Done    bool   `json:"done"`
	From    int64  `json:"from"`
	Moved   int64  `json:"moved"`
}

func (x agendaThing) same(y agendaThing) bool {
	return x.Song == y.Song && x.Section == y.Section && strings.EqualFold(strings.TrimSpace(x.Topic), strings.TrimSpace(y.Topic))
}

func agendaThings(body string) []agendaThing {
	var b struct {
		Items []agendaThing `json:"items"`
	}
	json.Unmarshal([]byte(body), &b)
	return b.Items
}

// agendaNotes: the live notes of rehearsal eventID, in band ws only.
func (s *Store) agendaNotes(ctx context.Context, ws, eventID int64) ([]Comment, error) {
	return s.messages(ctx, m0(ws), `v.workspace_id = ? AND v.scope = 'band' AND m.event_id = ? AND m.deleted = 0`, ws, eventID)
}

// carriedNotes follows each item with a From back through the rehearsals it
// was carried from (at most 8 steps) and collects the notes written under the
// matching item there. Everything stays inside band ws: a From that points
// elsewhere finds nothing.
func (s *Store) carriedNotes(ctx context.Context, ws, eventID int64, body string) (map[string][]Comment, error) {
	out := map[string][]Comment{}
	bodies := map[int64][]agendaThing{}
	notes := map[int64][]Comment{}
	load := func(ev int64) ([]agendaThing, []Comment, error) {
		if _, ok := bodies[ev]; !ok {
			var b string
			err := s.DB.QueryRowContext(ctx, `SELECT body_json FROM agendas WHERE event_id = ? AND workspace_id = ?`, ev, ws).Scan(&b)
			if err != nil && !errors.Is(err, sql.ErrNoRows) {
				return nil, nil, err
			}
			bodies[ev] = agendaThings(b)
			if len(bodies[ev]) > 0 {
				if notes[ev], err = s.agendaNotes(ctx, ws, ev); err != nil {
					return nil, nil, err
				}
			}
		}
		return bodies[ev], notes[ev], nil
	}
	for _, it := range agendaThings(body) {
		target, src, seen := eventID, it.From, map[int64]bool{eventID: true}
		for step := 0; src > 0 && step < 8 && !seen[src]; step++ {
			seen[src] = true
			items, ns, err := load(src)
			if err != nil {
				return out, err
			}
			ids, next := map[string]bool{}, int64(0)
			for _, x := range items {
				if x.Moved == target && x.same(it) {
					ids[x.ID] = true
					if next == 0 {
						next = x.From
					}
				}
			}
			for _, n := range ns {
				if ids[n.Item] {
					out[it.ID] = append(out[it.ID], n)
				}
			}
			target, src = src, next
		}
	}
	return out, nil
}

// prevAgenda: the last rehearsal before ev that had an agenda with items.
func (s *Store) prevAgenda(ctx context.Context, ws int64, ev Event) (*PrevAgenda, error) {
	var id int64
	var body string
	err := s.DB.QueryRowContext(ctx, `SELECT e.id, a.body_json FROM events e JOIN agendas a ON a.event_id = e.id AND a.workspace_id = e.workspace_id
		WHERE e.workspace_id = ? AND e.kind = 'repetitie' AND e.id != ? AND (e.day < ? OR (e.day = ? AND (e.part = 'avond') < (? = 'avond')))
		AND json_array_length(a.body_json, '$.items') > 0
		ORDER BY e.day DESC, e.part = 'avond' DESC, coalesce(e.start, '') DESC, e.id DESC LIMIT 1`, ws, ev.ID, ev.Day, ev.Day, ev.Part).Scan(&id, &body)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	pe, err := s.Event(ctx, ws, id)
	if err != nil {
		return nil, err
	}
	p := &PrevAgenda{Event: pe}
	for _, x := range agendaThings(body) {
		p.Items++
		if x.Done {
			p.Done++
		} else if x.Moved != 0 {
			p.Moved++
		}
	}
	err = s.DB.QueryRowContext(ctx, `SELECT count(*) FROM messages m JOIN conversations v ON v.id = m.conversation_id
		WHERE v.workspace_id = ? AND v.scope = 'band' AND m.event_id = ? AND m.deleted = 0`, ws, id).Scan(&p.Notes)
	return p, err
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
	if a.Notes, err = s.agendaNotes(ctx, ws, eventID); err != nil {
		return a, err
	}
	if a.Carried, err = s.carriedNotes(ctx, ws, eventID, string(a.Body)); err != nil {
		return a, err
	}
	a.Prev, err = s.prevAgenda(ctx, ws, ev)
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

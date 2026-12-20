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
	// Bounced: on the next confirmed rehearsal, the open items of earlier
	// rehearsals that were carried to a rehearsal cancelled or removed since,
	// with their notes, so the band sees them where it looks.
	Bounced []Bounced `json:"bounced"`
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

// prevAgenda: the last rehearsal before ev that had an agenda with items and
// was not cancelled.
func (s *Store) prevAgenda(ctx context.Context, ws int64, ev Event) (*PrevAgenda, error) {
	var id int64
	var body string
	err := s.DB.QueryRowContext(ctx, `SELECT e.id, a.body_json FROM events e JOIN agendas a ON a.event_id = e.id AND a.workspace_id = e.workspace_id
		WHERE e.workspace_id = ? AND e.kind = 'repetitie' AND e.state != 'geschrapt' AND e.id != ? AND (e.day < ? OR (e.day = ? AND (e.part = 'avond') < (? = 'avond')))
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
	next, err := s.laterRehearsals(ctx, ws, ev)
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
	if a.Notes, err = s.agendaNotes(ctx, ws, eventID); err != nil {
		return a, err
	}
	if a.Carried, err = s.carriedNotes(ctx, ws, eventID, string(a.Body)); err != nil {
		return a, err
	}
	if a.Prev, err = s.prevAgenda(ctx, ws, ev); err != nil {
		return a, err
	}
	a.Bounced, err = s.bounced(ctx, ws, ev, string(a.Body))
	return a, err
}

// laterRehearsals: the rehearsals after ev that are not cancelled, in order.
func (s *Store) laterRehearsals(ctx context.Context, ws int64, ev Event) ([]Event, error) {
	return s.events(ctx, `e.workspace_id = ? AND e.kind = 'repetitie' AND e.state != 'geschrapt' AND e.id != ? AND (e.day > ? OR (e.day = ? AND (e.part = 'avond') > (? = 'avond')))`,
		ws, ev.ID, ev.Day, ev.Day, ev.Part)
}

// Bounced is one earlier rehearsal's open items that were carried to a
// rehearsal that was cancelled or removed since. They are listed on the next
// confirmed rehearsal after that earlier one, where the band looks.
type Bounced struct {
	Source Event             `json:"source"`
	Items  []json.RawMessage `json:"items"` // as stored: id, song, section, topic, minutes, moved
	// Notes per item id: those written under it at the cancelled rehearsal,
	// at the source and at the rehearsals it came from, the latest first.
	Notes map[string][]Comment `json:"notes"`
}

// bounced: for a confirmed rehearsal ev, the items of earlier rehearsals (at
// most 120 days back) that went to a cancelled or removed rehearsal and whose
// next confirmed rehearsal is now ev. An item this agenda already has (the
// same song, section or topic) is left out: it was taken over.
func (s *Store) bounced(ctx context.Context, ws int64, ev Event, body string) ([]Bounced, error) {
	out := []Bounced{}
	if ev.State != "bevestigd" {
		return out, nil
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT a.event_id, a.body_json FROM agendas a JOIN events e ON e.id = a.event_id AND e.workspace_id = a.workspace_id
		WHERE a.workspace_id = ? AND e.kind = 'repetitie' AND e.id != ? AND (e.day < ? OR (e.day = ? AND (e.part = 'avond') < (? = 'avond')))
		AND e.day >= date(?, '-120 days') AND a.body_json LIKE '%"moved"%'
		ORDER BY e.day, e.part = 'avond', e.id`, ws, ev.ID, ev.Day, ev.Day, ev.Part, ev.Day)
	if err != nil {
		return nil, err
	}
	type src struct {
		id   int64
		body string
	}
	var srcs []src
	for rows.Next() {
		var x src
		if err := rows.Scan(&x.id, &x.body); err != nil {
			rows.Close()
			return nil, err
		}
		srcs = append(srcs, x)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	here := agendaThings(body)
	for _, x := range srcs {
		returned, err := s.returnedTargets(ctx, ws, json.RawMessage(x.body))
		if err != nil {
			return nil, err
		}
		if len(returned) == 0 {
			continue
		}
		gone := map[int64]bool{}
		for _, id := range returned {
			gone[id] = true
		}
		var raw struct {
			Items []json.RawMessage `json:"items"`
		}
		json.Unmarshal([]byte(x.body), &raw)
		things := agendaThings(x.body)
		if len(raw.Items) != len(things) {
			continue
		}
		var pick []int
		for i, t := range things {
			if t.Done || !gone[t.Moved] {
				continue
			}
			taken := false
			for _, h := range here {
				taken = taken || h.same(t)
			}
			if !taken {
				pick = append(pick, i)
			}
		}
		if len(pick) == 0 {
			continue
		}
		sev, err := s.Event(ctx, ws, x.id)
		if err != nil {
			return nil, err
		}
		later, err := s.laterRehearsals(ctx, ws, sev)
		if err != nil {
			return nil, err
		}
		next := int64(0)
		for _, e := range later {
			if e.State == "bevestigd" {
				next = e.ID
				break
			}
		}
		if next != ev.ID {
			continue
		}
		b := Bounced{Source: sev, Notes: map[string][]Comment{}}
		srcNotes, err := s.agendaNotes(ctx, ws, x.id)
		if err != nil {
			return nil, err
		}
		earlier, err := s.carriedNotes(ctx, ws, x.id, x.body)
		if err != nil {
			return nil, err
		}
		for _, i := range pick {
			t := things[i]
			b.Items = append(b.Items, raw.Items[i])
			var ns []Comment
			// At the cancelled rehearsal: notes under the copy carried there.
			var cbody string
			err := s.DB.QueryRowContext(ctx, `SELECT body_json FROM agendas WHERE event_id = ? AND workspace_id = ?`, t.Moved, ws).Scan(&cbody)
			if err != nil && !errors.Is(err, sql.ErrNoRows) {
				return nil, err
			}
			if ids := map[string]bool{}; cbody != "" {
				for _, c := range agendaThings(cbody) {
					if c.From == x.id && c.same(t) {
						ids[c.ID] = true
					}
				}
				if len(ids) > 0 {
					cn, err := s.agendaNotes(ctx, ws, t.Moved)
					if err != nil {
						return nil, err
					}
					for _, n := range cn {
						if ids[n.Item] {
							ns = append(ns, n)
						}
					}
				}
			}
			for _, n := range srcNotes {
				if n.Item == t.ID {
					ns = append(ns, n)
				}
			}
			ns = append(ns, earlier[t.ID]...)
			if len(ns) > 0 {
				b.Notes[t.ID] = ns
			}
		}
		out = append(out, b)
	}
	return out, nil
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

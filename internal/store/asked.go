package store

import (
	"context"
	"encoding/json"
	"slices"
	"strings"
)

// Who a date waits for (UX §4ad, *Compleet*). A lid is always expected. An
// invaller of the band is expected only on a date the band asked them for:
// a leerlijst made for that event, a Bezetting saved for that evening that
// assigns them a part, or an event they planned themselves. Without such an
// ask an invaller's silence never keeps a date from being complete, and
// nobody reminds them; a "kan" they give anyway still covers what they play.
// A substitute found through Invaller zoeken counts with their instrument,
// and so does someone outside the band who confirmed a personal brief.

// eventAsks is, per event, the invallers asked and the instruments found.
type plannedAsks struct {
	asked map[int64][]int64
	subs  map[int64][]string
}

func inArgs(ws int64, ids []int64) (string, []any) {
	args := []any{ws}
	for _, id := range ids {
		args = append(args, id)
	}
	return strings.TrimSuffix(strings.Repeat("?,", len(ids)), ","), args
}

// eventAsks loads the asks for events ids of band ws.
func (s *Store) eventAsks(ctx context.Context, ws int64, ids []int64) (plannedAsks, error) {
	out := plannedAsks{asked: map[int64][]int64{}, subs: map[int64][]string{}}
	if len(ids) == 0 {
		return out, nil
	}
	in, args := inArgs(ws, ids)
	rows, err := s.DB.QueryContext(ctx, `SELECT event_id, instrument FROM invaller_requests
		WHERE workspace_id = ? AND kind = 'invaller' AND state = 'found' AND event_id IN (`+in+`) ORDER BY id`, args...)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var ev int64
		var inst string
		if err := rows.Scan(&ev, &inst); err != nil {
			rows.Close()
			return out, err
		}
		out.subs[ev] = append(out.subs[ev], strings.ToLower(strings.TrimSpace(inst)))
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	// Someone outside the band who confirmed on their personal brief
	// ("Ik speel mee") fills the open part the link was made for.
	rows, err = s.DB.QueryContext(ctx, `SELECT event_id, role FROM event_brief_links
		WHERE workspace_id = ? AND member_id IS NULL AND answer = 'ja' AND role != '' AND event_id IN (`+in+`) ORDER BY created_at, ref`, args...)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var ev int64
		var role string
		if err := rows.Scan(&ev, &role); err != nil {
			rows.Close()
			return out, err
		}
		out.subs[ev] = append(out.subs[ev], strings.ToLower(strings.TrimSpace(role)))
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	inval := map[int64]bool{}
	rows, err = s.DB.QueryContext(ctx, `SELECT id FROM members WHERE workspace_id = ? AND tier = 'invaller' AND removed_at IS NULL`, ws)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return out, err
		}
		inval[id] = true
	}
	rows.Close()
	if err := rows.Err(); err != nil || len(inval) == 0 {
		return out, err
	}
	add := func(ev, member int64) {
		if inval[member] && !slices.Contains(out.asked[ev], member) {
			out.asked[ev] = append(out.asked[ev], member)
		}
	}
	pairs := func(q string) error {
		rows, err := s.DB.QueryContext(ctx, q, args...)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var ev, member int64
			if err := rows.Scan(&ev, &member); err != nil {
				return err
			}
			add(ev, member)
		}
		return rows.Err()
	}
	if err := pairs(`SELECT event_id, member_id FROM learn_lists WHERE workspace_id = ? AND event_id IN (` + in + `)`); err != nil {
		return out, err
	}
	if err := pairs(`SELECT id, created_by FROM events WHERE workspace_id = ? AND created_by IS NOT NULL AND id IN (` + in + `)`); err != nil {
		return out, err
	}
	// The Bezetting saved for that evening only (its newest revision per song).
	rows, err = s.DB.QueryContext(ctx, `SELECT event_id, body FROM song_role_revisions WHERE id IN (SELECT max(id) FROM song_role_revisions
		WHERE workspace_id = ? AND retired = 0 AND event_id IN (`+in+`) GROUP BY song_id, version_id, setlist_id, event_id)`, args...)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var ev int64
		var body string
		if err := rows.Scan(&ev, &body); err != nil {
			return out, err
		}
		var parts []SongPart
		if json.Unmarshal([]byte(body), &parts) != nil {
			continue
		}
		for _, p := range parts {
			if p.State != "assigned" {
				continue
			}
			for _, pl := range p.Players {
				add(ev, pl.ID)
			}
		}
	}
	return out, rows.Err()
}

// unasked: the band's invallers not asked for event ev (Herinner skips them).
func (s *Store) unasked(ctx context.Context, ws, ev int64) (map[int64]bool, error) {
	a, err := s.eventAsks(ctx, ws, []int64{ev})
	if err != nil {
		return nil, err
	}
	out := map[int64]bool{}
	rows, err := s.DB.QueryContext(ctx, `SELECT id FROM members WHERE workspace_id = ? AND tier = 'invaller' AND removed_at IS NULL`, ws)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		if !slices.Contains(a.asked[ev], id) {
			out[id] = true
		}
	}
	return out, rows.Err()
}

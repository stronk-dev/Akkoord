package store

import (
	"context"
	"slices"
	"strings"
)

// Who a date waits for (UX §4ad, *Compleet*). A lid is always expected. An
// invaller of the band is expected only on a date that asks them
// (askedRule, G26 Q4): up to their end date, in that date's line-up, a
// leerlijst made for that event, a Bezetting saved for that evening that
// assigns them a part, or an event they planned themselves. A coach is
// never expected. Without such an ask an invaller's silence never keeps a
// date from being complete, and nobody reminds them; a "kan" they give
// anyway still covers what they play.
// A substitute found through Invaller zoeken counts with their instrument,
// and so does someone outside the band who confirmed a personal brief.

// eventAsks is, per event, the invallers asked and the instruments found,
// with the name of who fills each one (subNames, the same order as subs):
// the substitute picked through Invaller zoeken, or the outsider who
// confirmed a personal brief. A name is "" when it is no longer known.
type plannedAsks struct {
	asked    map[int64][]int64
	subs     map[int64][]string
	subNames map[int64][]string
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
	out := plannedAsks{asked: map[int64][]int64{}, subs: map[int64][]string{}, subNames: map[int64][]string{}}
	if len(ids) == 0 {
		return out, nil
	}
	in, args := inArgs(ws, ids)
	rows, err := s.DB.QueryContext(ctx, `SELECT q.event_id, q.instrument, coalesce((SELECT k.account_id FROM invaller_asks k WHERE k.request_id = q.id AND k.picked = 1), 0)
		FROM invaller_requests q WHERE q.workspace_id = ? AND q.kind = 'invaller' AND q.state = 'found' AND q.event_id IN (`+in+`) ORDER BY q.id`, args...)
	if err != nil {
		return out, err
	}
	type found struct {
		ev, acct int64
		inst     string
	}
	var picked []found
	for rows.Next() {
		var f found
		if err := rows.Scan(&f.ev, &f.inst, &f.acct); err != nil {
			rows.Close()
			return out, err
		}
		picked = append(picked, f)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	// A picked scene sub stands on the date by name (A2 BC-19), as the
	// band saw them when picking: their invaller hat.
	for _, f := range picked {
		name := ""
		if f.acct != 0 {
			if hat, ok := s.invalHat(ctx, f.acct, s.optinMember(ctx, f.acct)); ok {
				name = hat.DisplayName
			}
		}
		out.subs[f.ev] = append(out.subs[f.ev], strings.ToLower(strings.TrimSpace(f.inst)))
		out.subNames[f.ev] = append(out.subNames[f.ev], name)
	}
	// Someone outside the band who confirmed on their personal brief
	// ("Ik speel mee") fills the open part the link was made for.
	rows, err = s.DB.QueryContext(ctx, `SELECT event_id, role, person FROM event_brief_links
		WHERE workspace_id = ? AND member_id IS NULL AND answer = 'ja' AND role != '' AND event_id IN (`+in+`) ORDER BY created_at, ref`, args...)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var ev int64
		var role, person string
		if err := rows.Scan(&ev, &role, &person); err != nil {
			rows.Close()
			return out, err
		}
		out.subs[ev] = append(out.subs[ev], strings.ToLower(strings.TrimSpace(role)))
		out.subNames[ev] = append(out.subNames[ev], person)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	// The invallers each date asks (askedRule, the one rule): never a coach.
	rows, err = s.DB.QueryContext(ctx, `SELECT e.id, m.id FROM events e JOIN members m ON m.workspace_id = e.workspace_id
		AND m.tier = 'invaller' AND m.removed_at IS NULL
		WHERE e.workspace_id = ? AND e.id IN (`+in+`) AND `+askedOf("m")+` ORDER BY e.id, m.id`, args...)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var ev, member int64
		if err := rows.Scan(&ev, &member); err != nil {
			return out, err
		}
		out.asked[ev] = append(out.asked[ev], member)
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

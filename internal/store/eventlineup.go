package store

import (
	"context"
	"database/sql"
	"errors"
	"slices"
	"strings"
)

// The line-up (UX §4ao, K47 step 2): the one answer to "who plays?".
//
// The band has a standing line-up: per part who normally plays it. Without
// a saved one it is automatic: every lid on their first usual role. Each
// rehearsal or gig follows it until someone changes that date's line-up:
// then the date keeps its own copy (a part left out, another player, an
// invaller of the band for that date only).
//
// Answers are never stored here. When the line-up is read with the
// answers of that day part (ResolveLineup), a part whose player said "kan
// niet" is open, unless someone else in the band who plays it said "kan"
// (they take it over) or a substitute was found for it (Invaller zoeken).
// Compleet: every part of that date is played. The same rule is in
// web/src/app/lineuppure.ts; the planner computes it as you answer.

// LineupSlot is one part of a line-up; Member 0 is open (nobody assigned).
type LineupSlot struct {
	Role   string `json:"role"`
	Member int64  `json:"member,omitempty"`
}

// LineupMax: the most parts a line-up holds.
const LineupMax = 16

// ErrLineup: a line-up with a part nobody can name or a player outside the band.
var ErrLineup = errors.New("invalid line-up")

// BandLineup: the standing line-up and whether the band saved one (false:
// automatic).
func (s *Store) BandLineup(ctx context.Context, ws int64) ([]LineupSlot, bool, error) {
	out, err := lineupRows(ctx, s.DB, `SELECT role, coalesce(member_id, 0) FROM band_lineup WHERE workspace_id = ? ORDER BY pos, id`, ws)
	if err != nil || len(out) > 0 {
		return out, len(out) > 0, err
	}
	auto, err := s.autoLineup(ctx, ws)
	return auto, false, err
}

// autoLineup: every lid (not in memoriam) on their first usual role.
func (s *Store) autoLineup(ctx context.Context, ws int64) ([]LineupSlot, error) {
	return lineupRows(ctx, s.DB, `SELECT coalesce((SELECT r.role FROM member_roles r WHERE r.member_id = m.id AND r.usual = 1 ORDER BY r.role LIMIT 1), ''), m.id
		FROM members m WHERE m.workspace_id = ? AND m.removed_at IS NULL AND m.tier = 'lid'
		AND NOT EXISTS (SELECT 1 FROM memoriam x WHERE x.member_id = m.id AND x.set_at IS NOT NULL) ORDER BY m.id`, ws)
}

// EventLineups: the line-up of each event (its own copy, else the standing
// one) and which have their own copy.
func (s *Store) EventLineups(ctx context.Context, ws int64, ids []int64) (map[int64][]LineupSlot, map[int64]bool, error) {
	out, own := map[int64][]LineupSlot{}, map[int64]bool{}
	if len(ids) == 0 {
		return out, own, nil
	}
	band, _, err := s.BandLineup(ctx, ws)
	if err != nil {
		return nil, nil, err
	}
	args := []any{ws}
	for _, id := range ids {
		args = append(args, id)
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT event_id, role, coalesce(member_id, 0) FROM event_lineup WHERE workspace_id = ? AND event_id IN (`+
		strings.TrimSuffix(strings.Repeat("?,", len(ids)), ",")+`) ORDER BY event_id, pos, id`, args...)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var ev int64
		var sl LineupSlot
		if err := rows.Scan(&ev, &sl.Role, &sl.Member); err != nil {
			return nil, nil, err
		}
		out[ev], own[ev] = append(out[ev], sl), true
	}
	if err := rows.Err(); err != nil {
		return nil, nil, err
	}
	for _, id := range ids {
		if !own[id] {
			out[id] = band
		}
	}
	return out, own, nil
}

// EventLineup: one event's line-up and whether it is its own copy.
func (s *Store) EventLineup(ctx context.Context, ws, ev int64) ([]LineupSlot, bool, error) {
	l, own, err := s.EventLineups(ctx, ws, []int64{ev})
	return l[ev], own[ev], err
}

// SetBandLineup saves the standing line-up; none goes back to automatic.
func (s *Store) SetBandLineup(ctx context.Context, ws int64, slots []LineupSlot) error {
	return s.saveLineup(ctx, ws, `DELETE FROM band_lineup WHERE workspace_id = ?`, ws,
		`INSERT INTO band_lineup(workspace_id, pos, role, member_id) VALUES (?,?,?,?)`, nil, slots)
}

// SetEventLineup gives event ev its own line-up; none follows the standing one again.
func (s *Store) SetEventLineup(ctx context.Context, ws, ev int64, slots []LineupSlot) error {
	return s.saveLineup(ctx, ws, `DELETE FROM event_lineup WHERE event_id = ?`, ev,
		`INSERT INTO event_lineup(workspace_id, pos, role, member_id, event_id) VALUES (?,?,?,?,?)`, &ev, slots)
}

func (s *Store) saveLineup(ctx context.Context, ws int64, del string, key int64, ins string, ev *int64, slots []LineupSlot) error {
	if len(slots) > LineupMax {
		return ErrLineup
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, del, key); err != nil {
		return err
	}
	for i, sl := range slots {
		sl.Role = strings.TrimSpace(sl.Role)
		if len([]rune(sl.Role)) > 40 || (sl.Role == "" && sl.Member == 0) {
			return ErrLineup
		}
		var member any
		if sl.Member != 0 {
			var ok bool
			if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members WHERE id = ? AND workspace_id = ? AND removed_at IS NULL AND tier IN ('lid', 'invaller'))`,
				sl.Member, ws).Scan(&ok); err != nil {
				return err
			}
			if !ok {
				return ErrLineup
			}
			member = sl.Member
		}
		args := []any{ws, i, sl.Role, member}
		if ev != nil {
			args = append(args, *ev)
		}
		if _, err := tx.ExecContext(ctx, ins, args...); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// LineupFromRoles: a standing line-up from a list of parts, each played by
// the lid whose usual role it is (the first), else by anyone of the band
// who plays it, else open. (The planner's former Vereist, and its API.)
func (s *Store) LineupFromRoles(ctx context.Context, ws int64, roles []string) ([]LineupSlot, error) {
	ms, err := s.Members(ctx, ws)
	if err != nil {
		return nil, err
	}
	out := []LineupSlot{}
	used := map[int64]bool{}
	for _, r := range roles {
		sl := LineupSlot{Role: r}
		pick := func(ok func(Member) bool) {
			for _, m := range ms {
				if sl.Member == 0 && !used[m.ID] && !m.Memoriam && ok(m) {
					sl.Member = m.ID
				}
			}
		}
		plays := func(list []string) bool {
			return slices.ContainsFunc(list, func(x string) bool { return strings.EqualFold(x, r) })
		}
		pick(func(m Member) bool { return m.Tier == TierLid && plays(m.Usual) })
		pick(func(m Member) bool { return m.Tier == TierLid && plays(m.Roles) })
		pick(func(m Member) bool { return m.Tier == TierInvaller && plays(m.Roles) })
		used[sl.Member] = sl.Member != 0
		out = append(out, sl)
	}
	return out, nil
}

func lineupRows(ctx context.Context, db *sql.DB, q string, args ...any) ([]LineupSlot, error) {
	rows, err := db.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []LineupSlot{}
	for rows.Next() {
		var sl LineupSlot
		if err := rows.Scan(&sl.Role, &sl.Member); err != nil {
			return nil, err
		}
		out = append(out, sl)
	}
	return out, rows.Err()
}

// ---------- reading the line-up with the answers ----------

// SlotPlayer is who may fill a part: their usual roles and whether they
// are an invaller of the band.
type SlotPlayer struct {
	ID       int64
	Roles    []string
	Invaller bool
}

// Slot states, as the planner names them.
const (
	SlotPlays   = "speelt"    // the assigned player said kan
	SlotOver    = "over"      // someone else of the band who plays it said kan
	SlotSub     = "invaller"  // a substitute was found for it (Invaller zoeken)
	SlotMaybe   = "misschien" // the assigned player said misschien
	SlotWaiting = "wacht"     // the assigned player has not answered
	SlotOpen    = "open"      // nobody plays it (kan niet, or nobody assigned)
)

// SlotState is one part read with the answers: who plays it (By) and how.
type SlotState struct {
	LineupSlot
	State string `json:"state"`
	By    int64  `json:"by,omitempty"`
	Sub   string `json:"sub,omitempty"`
}

// RoleMeets: does a player's or substitute's instrument play role?
func RoleMeets(role, inst string) bool {
	r, i := strings.ToLower(strings.TrimSpace(role)), strings.ToLower(strings.TrimSpace(inst))
	if r == "" || i == "" {
		return false
	}
	return r == i || slices.Contains(InvalMatch(r), i) || slices.Contains(InvalMatch(i), r)
}

// ResolveLineup reads a line-up with the answers (stale kan already counted
// as misschien by the caller) and the instruments of substitutes found.
// complete: every part is played. Mirrors lineuppure.ts resolveLineup.
func ResolveLineup(slots []LineupSlot, players []SlotPlayer, answer func(int64) string, subs []string) (out []SlotState, complete bool) {
	out = make([]SlotState, len(slots))
	used, known := map[int64]bool{}, map[int64]bool{}
	for _, p := range players {
		known[p.ID] = true
	}
	for i, sl := range slots {
		if !known[sl.Member] {
			sl.Member = 0 // a player who left the band leaves their part open
		}
		out[i] = SlotState{LineupSlot: sl, State: SlotOpen}
		if sl.Member != 0 && answer(sl.Member) == "kan" {
			out[i].State, out[i].By, used[sl.Member] = SlotPlays, sl.Member, true
		}
	}
	free := slices.Clone(subs)
	for i := range out {
		if out[i].State != SlotOpen {
			continue
		}
		for _, p := range players {
			if used[p.ID] || answer(p.ID) != "kan" || !slices.ContainsFunc(p.Roles, func(r string) bool { return RoleMeets(out[i].Role, r) }) {
				continue
			}
			out[i].State, out[i].By, used[p.ID] = SlotOver, p.ID, true
			break
		}
		if out[i].State != SlotOpen {
			continue
		}
		if j := slices.IndexFunc(free, func(x string) bool { return RoleMeets(out[i].Role, x) }); j >= 0 {
			out[i].State, out[i].Sub = SlotSub, free[j]
			free = slices.Delete(free, j, j+1)
			continue
		}
		if m := out[i].Member; m != 0 {
			switch answer(m) {
			case "misschien":
				out[i].State = SlotMaybe
			case "":
				out[i].State = SlotWaiting
			}
		}
	}
	complete = len(out) > 0
	for _, x := range out {
		if x.State != SlotPlays && x.State != SlotOver && x.State != SlotSub {
			complete = false
		}
	}
	return out, complete
}

// lineupPlayers: the band's leden and invallers as possible players.
func lineupPlayers(ms []Member) []SlotPlayer {
	out := []SlotPlayer{}
	for _, m := range ms {
		if Full(m.Tier) && !m.Memoriam {
			out = append(out, SlotPlayer{ID: m.ID, Roles: m.Usual, Invaller: m.Tier == TierInvaller})
		}
	}
	return out
}

// foundSubs: the instruments of substitutes found for event ev.
func (s *Store) foundSubs(ctx context.Context, ws, ev int64) ([]string, error) {
	return column(ctx, s.DB, `SELECT instrument FROM invaller_requests WHERE workspace_id = ? AND event_id = ? AND kind = 'invaller' AND state = 'found' ORDER BY id`, ws, ev)
}

// EventsSubs: per event, the instruments of substitutes found (the planner's subs).
func (s *Store) EventsSubs(ctx context.Context, ws int64, ids []int64) (map[int64][]string, error) {
	out := map[int64][]string{}
	if len(ids) == 0 {
		return out, nil
	}
	args := []any{ws}
	for _, id := range ids {
		args = append(args, id)
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT event_id, instrument FROM invaller_requests WHERE workspace_id = ? AND kind = 'invaller' AND state = 'found'
		AND event_id IN (`+strings.TrimSuffix(strings.Repeat("?,", len(ids)), ",")+`) ORDER BY id`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var ev int64
		var inst string
		if err := rows.Scan(&ev, &inst); err != nil {
			return nil, err
		}
		out[ev] = append(out[ev], inst)
	}
	return out, rows.Err()
}

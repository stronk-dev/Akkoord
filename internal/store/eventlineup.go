package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/instruments"
)

// The line-up (UX §4as, K47 step 2): the one answer to "who plays?".
//
// The band has a standing line-up: per part who normally plays it. Without
// a saved one it is automatic: every lid on each of their usual roles. Each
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
	Role    string `json:"role"`
	Member  int64  `json:"member,omitempty"`
	Lead    bool   `json:"lead,omitempty"`
	OwnPart bool   `json:"own_part"`
}

// LineupMax: the most parts a line-up holds.
const LineupMax = 192

// ErrLineup: a line-up with a part nobody can name or a player outside the band.
var ErrLineup = errors.New("invalid line-up")

// BandLineup: the standing line-up and whether the band saved one (false:
// automatic).
// Roles are read matched to the band's vocabulary (MatchRole).
func (s *Store) BandLineup(ctx context.Context, ws int64) ([]LineupSlot, bool, error) {
	out, set, err := bandLineup(ctx, s.DB, ws)
	if err != nil {
		return nil, false, err
	}
	vocab, err := roleVocab(ctx, s.DB, ws)
	if err != nil {
		return nil, false, err
	}
	matchSlots(vocabRoles(vocab), out)
	return out, set, nil
}

func bandLineup(ctx context.Context, q queryer, ws int64) ([]LineupSlot, bool, error) {
	out, err := lineupRows(ctx, q, `SELECT role, coalesce(member_id, 0), lead, own_part FROM band_lineup WHERE workspace_id = ? ORDER BY pos, id`, ws)
	if err != nil || len(out) > 0 {
		return out, len(out) > 0, err
	}
	auto, err := autoLineup(ctx, q, ws)
	return auto, false, err
}

// dateLineup: one date's line-up (its own copy, else the standing one) inside q.
func dateLineup(ctx context.Context, q queryer, ws, ev int64) ([]LineupSlot, bool, error) {
	own, err := lineupRows(ctx, q, `SELECT role, coalesce(member_id, 0), lead, own_part FROM event_lineup WHERE workspace_id = ? AND event_id = ? ORDER BY pos, id`, ws, ev)
	if err != nil || len(own) > 0 {
		return own, len(own) > 0, err
	}
	band, _, err := bandLineup(ctx, q, ws)
	return band, false, err
}

// writeDateLineup replaces date ev's own line-up inside q (no checks: callers place members of the band).
func writeDateLineup(ctx context.Context, q queryer, ws, ev int64, slots []LineupSlot) error {
	if _, err := q.ExecContext(ctx, `DELETE FROM event_lineup WHERE event_id = ?`, ev); err != nil {
		return err
	}
	for i, sl := range slots {
		if _, err := q.ExecContext(ctx, `INSERT INTO event_lineup(workspace_id, event_id, pos, role, member_id, lead, own_part) VALUES (?,?,?,?,?,?,?)`, ws, ev, i, sl.Role, nullable(sl.Member), sl.Lead, sl.OwnPart); err != nil {
			return err
		}
	}
	return nil
}

// placeOnPart puts member on the part role of date ev: the first part of that
// role nobody is assigned to, else the first of that role (whose player is
// replaced for that date), else a new part. The date keeps its own copy.
func placeOnPart(ctx context.Context, q queryer, ws, ev int64, role string, member int64) error {
	slots, _, err := dateLineup(ctx, q, ws, ev)
	if err != nil {
		return err
	}
	slots = slices.Clone(slots)
	for _, sl := range slots {
		if sl.Member == member {
			return nil // already plays that date
		}
	}
	i := slices.IndexFunc(slots, func(sl LineupSlot) bool {
		return sl.Member == 0 && (strings.EqualFold(sl.Role, role) || RoleMeets(sl.Role, role))
	})
	if i < 0 {
		i = slices.IndexFunc(slots, func(sl LineupSlot) bool { return strings.EqualFold(sl.Role, role) || RoleMeets(sl.Role, role) })
	}
	if i < 0 {
		slots = append(slots, LineupSlot{Role: role})
		i = len(slots) - 1
	}
	slots[i].Member = member
	return writeDateLineup(ctx, q, ws, ev, slots)
}

// autoLineup: every lid (not in memoriam) on each of their usual roles (a
// singer who plays guitar: zang and gitaar), in member order; a lid without
// a usual role plays along without a part name.
func autoLineup(ctx context.Context, q queryer, ws int64) ([]LineupSlot, error) {
	all, err := lineupRows(ctx, q, `SELECT coalesce(r.role, ''), m.id, 0, 0 FROM members m LEFT JOIN member_roles r ON r.member_id = m.id AND r.usual = 1
		WHERE m.workspace_id = ? AND m.removed_at IS NULL AND m.tier = 'lid'
		AND NOT EXISTS (SELECT 1 FROM memoriam x WHERE x.member_id = m.id AND x.set_at IS NOT NULL) ORDER BY m.id, r.role`, ws)
	if err != nil {
		return nil, err
	}
	out := all[:0]
	for _, sl := range all {
		sl.OwnPart = DefaultVoicePart(sl.Role)
		// "bas" and "basgitaar" of one lid are one part
		if !slices.ContainsFunc(out, func(x LineupSlot) bool { return x.Member == sl.Member && NormRole(x.Role) == NormRole(sl.Role) }) {
			out = append(out, sl)
		}
	}
	return out, nil
}

// EventLineups: the line-up of each event (its own copy, else the standing
// one) and which have their own copy.
func (s *Store) EventLineups(ctx context.Context, ws int64, ids []int64) (map[int64][]LineupSlot, map[int64]bool, error) {
	out, own := map[int64][]LineupSlot{}, map[int64]bool{}
	if len(ids) == 0 {
		return out, own, nil
	}
	band, _, err := bandLineup(ctx, s.DB, ws)
	if err != nil {
		return nil, nil, err
	}
	words, err := roleVocab(ctx, s.DB, ws)
	if err != nil {
		return nil, nil, err
	}
	vocab := vocabRoles(words)
	matchSlots(vocab, band)
	args := []any{ws}
	for _, id := range ids {
		args = append(args, id)
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT event_id, role, coalesce(member_id, 0), lead, own_part FROM event_lineup WHERE workspace_id = ? AND event_id IN (`+
		strings.TrimSuffix(strings.Repeat("?,", len(ids)), ",")+`) ORDER BY event_id, pos, id`, args...)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var ev int64
		var sl LineupSlot
		if err := rows.Scan(&ev, &sl.Role, &sl.Member, &sl.Lead, &sl.OwnPart); err != nil {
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
		} else {
			matchSlots(vocab, out[id])
		}
	}
	return out, own, nil
}

// EventLineup: one event's line-up and whether it is its own copy.
func (s *Store) EventLineup(ctx context.Context, ws, ev int64) ([]LineupSlot, bool, error) {
	l, own, err := s.EventLineups(ctx, ws, []int64{ev})
	return l[ev], own[ev], err
}

// StageLineup keeps a player's place until they decline. A replacement
// must have confirmed, or be a substitute found for this particular event.
// Read only the answers here, never the private calendar behind them.
func (s *Store) StageLineup(ctx context.Context, ws, event int64, members []Member) ([]SlotState, error) {
	ev, err := s.Event(ctx, ws, event)
	if err != nil {
		return nil, err
	}
	slots, _, err := s.EventLineup(ctx, ws, event)
	if err != nil {
		return nil, err
	}
	asks, err := s.eventAsks(ctx, ws, []int64{event})
	if err != nil {
		return nil, err
	}
	answers, err := s.availabilityForDates(ctx, ws, 0, ev.Day, ev.Day, nowMS())
	if err != nil {
		return nil, err
	}
	assigned := map[int64]bool{}
	for _, slot := range slots {
		assigned[slot.Member] = true
	}
	answer := map[int64]string{}
	stale := time.Now().Add(-StaleAfter).Unix()
	for _, a := range answers {
		if a.Part != ev.Part {
			continue
		}
		if a.Answer == "kan" && StandingStale(a, stale) {
			continue
		}
		answer[a.Member] = a.Answer
	}
	one := SoleLid(members) // a band of one (E95): covered until she answers otherwise
	states, _ := ResolveLineup(slots, lineupPlayers(members), func(id int64) string {
		if assigned[id] && answer[id] != "niet" || id == one && answer[id] == "" {
			return "kan"
		}
		return answer[id]
	}, asks.subs[event])
	return states, nil
}

// GroupByMember orders each person's parts with their main one first.
// Unassigned parts retain their separate identities after the players.
type LineupPerson struct {
	Member int64
	Slots  []LineupSlot
}

func GroupByMember(slots []LineupSlot) []LineupPerson {
	var people, open []LineupPerson
	seen := map[int64]int{}
	for _, sl := range slots {
		if sl.Member == 0 {
			open = append(open, LineupPerson{Slots: []LineupSlot{sl}})
			continue
		}
		i, ok := seen[sl.Member]
		if !ok {
			i = len(people)
			seen[sl.Member] = i
			people = append(people, LineupPerson{Member: sl.Member})
		}
		p := &people[i]
		if sl.Lead {
			p.Slots = append([]LineupSlot{sl}, p.Slots...)
		} else {
			p.Slots = append(p.Slots, sl)
		}
	}
	return append(people, open...)
}

// Profile choices name their vocal part directly. A second voice is optional.
func DefaultVoicePart(role string) bool {
	return instruments.FamilyOf(role) == "vocals" && instruments.Word(role) != "tweede stem"
}

func (s *Store) SetBandLineup(ctx context.Context, ws int64, slots []LineupSlot) error {
	return s.SaveLineup(ctx, Member{Workspace: Workspace{ID: ws}}, 0, slots, nil)
}

// SaveLineup compares the original slots in the same transaction, so an
// open editor cannot overwrite another member's changes. Only a standing
// edit changes profiles. Date copies have independent parts and players.
func (s *Store) SaveLineup(ctx context.Context, actor Member, ev int64, slots, base []LineupSlot) error {
	ws := actor.Workspace.ID
	if len(slots) > LineupMax {
		return ErrLineup
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	words, err := roleVocab(ctx, tx, ws)
	if err != nil {
		return err
	}
	vocab := vocabRoles(words)
	before, _, err := dateLineup(ctx, tx, ws, ev)
	if err != nil {
		return err
	}
	matchSlots(vocab, before)
	if base != nil && !slices.Equal(base, before) {
		return ErrStale
	}
	slots = slices.Clone(slots)
	for i, sl := range slots {
		if r, ok := MatchRole(sl.Role, vocab); ok {
			sl.Role = r
		} else {
			sl.Role = strings.Join(strings.Fields(sl.Role), " ")
		}
		if len([]rune(sl.Role)) > 40 || (sl.Role == "" && sl.Member == 0) {
			return ErrLineup
		}
		if sl.Member != 0 {
			var ok bool
			if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members m WHERE id=? AND workspace_id=? AND removed_at IS NULL AND (tier='lid' OR (?<>0 AND tier='invaller')) AND NOT EXISTS (SELECT 1 FROM memoriam x WHERE x.member_id=m.id AND x.set_at IS NOT NULL))`, sl.Member, ws, ev).Scan(&ok); err != nil {
				return err
			}
			if !ok {
				return ErrLineup
			}
		}
		slots[i] = sl
	}
	if ev != 0 {
		if err := writeDateLineup(ctx, tx, ws, ev, slots); err != nil {
			return err
		}
		return tx.Commit()
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM band_lineup WHERE workspace_id=?`, ws); err != nil {
		return err
	}
	for i, sl := range slots {
		if _, err := tx.ExecContext(ctx, `INSERT INTO band_lineup(workspace_id,pos,role,member_id,lead,own_part) VALUES(?,?,?,?,?,?)`, ws, i, sl.Role, nullable(sl.Member), sl.Lead, sl.OwnPart); err != nil {
			return err
		}
	}
	var changed []int64
	if actor.ID != 0 && len(slots) > 0 {
		// Compare each person, ignoring a change in the order of the rows.
		old := map[int64][]LineupSlot{}
		next := map[int64][]LineupSlot{}
		for _, p := range GroupByMember(before) {
			if p.Member > 0 {
				old[p.Member] = p.Slots
			}
		}
		for _, p := range GroupByMember(slots) {
			if p.Member > 0 {
				next[p.Member] = p.Slots
				if _, exists := old[p.Member]; !exists {
					old[p.Member] = nil
				}
			}
		}
		for id, prev := range old {
			if slices.Equal(prev, next[id]) {
				continue
			}
			res, err := tx.ExecContext(ctx, `UPDATE member_roles SET usual=0 WHERE member_id=? AND member_id IN (SELECT id FROM members WHERE workspace_id=? AND tier='lid' AND removed_at IS NULL)`, id, ws)
			if err != nil {
				return err
			}
			if n, _ := res.RowsAffected(); n == 0 && len(next[id]) == 0 {
				continue
			}
			for _, sl := range next[id] {
				if sl.Role == "" {
					continue
				}
				if _, err := tx.ExecContext(ctx, `INSERT INTO member_roles(member_id,role,usual) VALUES (?,?,1) ON CONFLICT(member_id,role) DO UPDATE SET usual=1`, id, sl.Role); err != nil {
					return err
				}
			}
			if id == actor.ID {
				continue
			}
			if _, err := tx.ExecContext(ctx, `INSERT INTO notices(member_id,kind,by_member,created_at) VALUES(?,'roles',?,?)`, id, actor.ID, nowMS()); err != nil {
				return err
			}
			if err := s.logTx(ctx, tx, Actor{Account: actor.Account, Name: actor.DisplayName}, "roles", fmt.Sprintf("member %d", id), ""); err != nil {
				return err
			}
			changed = append(changed, id)
		}
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	for _, id := range changed {
		s.noticed(0, id, 0)
	}
	return nil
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
		sl := LineupSlot{Role: r, OwnPart: DefaultVoicePart(r)}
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

func lineupRows(ctx context.Context, db queryer, q string, args ...any) ([]LineupSlot, error) {
	rows, err := db.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []LineupSlot{}
	for rows.Next() {
		var sl LineupSlot
		if err := rows.Scan(&sl.Role, &sl.Member, &sl.Lead, &sl.OwnPart); err != nil {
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
	SlotOptional = "optioneel"
	SlotPlays    = "speelt"    // the assigned player said kan
	SlotOver     = "over"      // someone else of the band who plays it said kan
	SlotSub      = "invaller"  // a substitute was found for it (Invaller zoeken)
	SlotMaybe    = "misschien" // the assigned player said misschien
	SlotWaiting  = "wacht"     // the assigned player has not answered
	SlotOpen     = "open"      // nobody plays it (kan niet, or nobody assigned)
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
	if strings.TrimSpace(role) == "" || strings.TrimSpace(inst) == "" {
		return false
	}
	return instruments.Meets(role, inst)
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
		if !out[i].OwnPart && instruments.FamilyOf(out[i].Role) == "vocals" {
			out[i].State = SlotOptional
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
		if x.State != SlotOptional && x.State != SlotPlays && x.State != SlotOver && x.State != SlotSub {
			complete = false
		}
	}
	return out, complete
}

// SoleLid: the id of a band's only active lid, else 0 (E95, a band of one;
// quorum.ts soleLid). She is the band: nobody asks her (askOpen) and her
// date counts as covered until she answers otherwise herself.
func SoleLid(ms []Member) int64 {
	var one int64
	for _, m := range ms {
		if m.Tier != TierLid || m.Memoriam {
			continue
		}
		if one != 0 {
			return 0
		}
		one = m.ID
	}
	return one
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

// ---------- an invaller for one date (K47 step 3) ----------

type dateInvite struct {
	event int64
	role  string
}

// SetInviteDate ties invaller invite ref of band ws to date ev and part
// role. The caller set its end date (the day after the date).
func (s *Store) SetInviteDate(ctx context.Context, ws int64, ref string, ev int64, role string) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE invites SET event_id=?, event_role=? WHERE workspace_id=? AND ref=? AND tier='invaller'`, ev, strings.TrimSpace(role), ws, ref)
	return err
}

// joinDate: member joined with an invite for one date. They play the
// invite's part on that date (the date keeps its own line-up), and their
// leerlijst is the date's set. A date that was deleted or cancelled meanwhile
// is skipped; the person still joins.
func joinDate(ctx context.Context, tx queryer, ws, member, by int64, tier string, d dateInvite) error {
	if d.event == 0 || tier != TierInvaller {
		return nil
	}
	var set int64
	err := tx.QueryRowContext(ctx, `SELECT coalesce(setlist_id, 0) FROM events WHERE id = ? AND workspace_id = ? AND state != 'geschrapt'`, d.event, ws).Scan(&set)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	if d.role != "" {
		if err := placeOnPart(ctx, tx, ws, d.event, d.role, member); err != nil {
			return err
		}
	}
	// A privately shared link may reach someone else. Only the player
	// actually picked for this date and part inherits the offered fee.
	if _, err := tx.ExecContext(ctx, `INSERT INTO event_invaller_fees(event_id,member_id,fee)
        SELECT e.id, m.id, q.fee FROM invaller_requests q
        JOIN invaller_asks k ON k.request_id=q.id AND k.picked=1
        JOIN members m ON m.account_id=k.account_id AND m.workspace_id=q.workspace_id
        JOIN events e ON e.id=q.event_id AND e.workspace_id=q.workspace_id
        WHERE m.id=? AND e.id=? AND e.workspace_id=? AND e.kind='optreden' AND e.day=q.day AND e.part=q.part
          AND q.kind='invaller' AND q.instrument=? AND q.state='found' AND q.fee>0
        ORDER BY q.id DESC LIMIT 1`, member, d.event, ws, d.role); err != nil {
		return err
	}
	var songs []int64
	if set != 0 {
		var body string
		if err := tx.QueryRowContext(ctx, `SELECT body_json FROM setlists WHERE id = ? AND workspace_id = ?`, set, ws).Scan(&body); err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		for _, id := range setlistSongs(body) {
			var ok bool
			tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM songs WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL)`, id, ws).Scan(&ok)
			if ok && !slices.Contains(songs, id) {
				songs = append(songs, id)
			}
		}
	}
	var list int64
	if err := tx.QueryRowContext(ctx, `INSERT INTO learn_lists(workspace_id, member_id, made_by, event_id, created_at) VALUES (?,?,?,?,?)
		ON CONFLICT(member_id) DO UPDATE SET event_id = excluded.event_id RETURNING id`, ws, member, nullable(by), d.event, nowMS()).Scan(&list); err != nil {
		return err
	}
	for i, id := range songs {
		// The leerlijst is a group of the member's one list (work items with learn_list, UX §4ap).
		if _, err := tx.ExecContext(ctx, `INSERT INTO work_items(workspace_id, member_id, song_id, learn_list, pos, created_at) VALUES (?,?,?,?,?,?)
			ON CONFLICT(learn_list, song_id) WHERE learn_list IS NOT NULL DO NOTHING`, ws, member, id, list, i, now()); err != nil {
			return err
		}
	}
	return nil
}

// TakeOverPart: member m takes part role of date ev for themselves ("Ik neem
// over"): they must play it (a usual or other role of theirs) and the part
// must be open, its player having said kan niet or nobody on it. Their
// answer becomes kan.
func (s *Store) TakeOverPart(ctx context.Context, m Member, ev int64, role string) error {
	if !Full(m.Tier) {
		return ErrForbidden
	}
	roles, err := memberRoles(ctx, s.DB, m.ID)
	if err != nil {
		return err
	}
	if !slices.ContainsFunc(roles.Roles, func(r string) bool { return strings.EqualFold(r, role) || RoleMeets(role, r) }) {
		return ErrLineup
	}
	e, err := s.Event(ctx, m.Workspace.ID, ev)
	if err != nil {
		return err
	}
	if e.State == "geschrapt" {
		return ErrNotFound
	}
	return s.tx(ctx, func(tx *sql.Tx) error {
		if err := putOnPartTx(ctx, tx, m.Workspace.ID, e, role, m.ID); err != nil {
			return err
		}
		// One transaction (ROB-3): the line-up and the answer land together or not at
		// all, so a dropped connection never leaves them on the part with "kan niet".
		// A retry finds the part already theirs and writes the same again.
		return setOwnAnswer(ctx, tx, m, e.Day, e.Part, "kan")
	})
}

// putOnPartTx puts member who on the open part role of date e (nobody on it,
// its player said kan niet, or who is on it already): the date keeps its
// own line-up. ErrConflict when the part is not open or who already plays
// another instrument that night.
func putOnPartTx(ctx context.Context, tx *sql.Tx, ws int64, e Event, role string, who int64) error {
	slots, _, err := dateLineup(ctx, tx, ws, e.ID)
	if err != nil {
		return err
	}
	slots = slices.Clone(slots)
	open := -1
	for i, sl := range slots {
		if !strings.EqualFold(sl.Role, role) {
			continue
		}
		var a string
		if sl.Member != 0 {
			tx.QueryRowContext(ctx, `SELECT answer FROM availability WHERE member_id = ? AND day = ? AND part = ?`, sl.Member, e.Day, e.Part).Scan(&a)
		}
		if sl.Member == 0 || a == "niet" || sl.Member == who {
			open = i
			break
		}
	}
	if open < 0 {
		return ErrConflict
	}
	for i := range slots {
		if i != open && slots[i].Member == who && instruments.FamilyOf(role) != "vocals" && instruments.FamilyOf(slots[i].Role) != "vocals" && slots[i].Role != "" {
			return ErrConflict
		}
	}
	slots[open].Member = who
	return writeDateLineup(ctx, tx, ws, e.ID, slots)
}

// AskOnPart: "Vraag {eigen invaller}" (M37, A2 BC-4). Whoever may manage
// date ev puts who, someone of the band (lid or invaller, never a coach)
// who plays role, on that open part before the scene is asked; the caller
// then asks them once (AskOnce). ErrLineup when who does not play it or is
// not of the band, ErrConflict when the part is not open or who already
// said kan niet for that evening.
func (s *Store) AskOnPart(ctx context.Context, m Member, ev int64, role string, who int64) error {
	e, err := s.Event(ctx, m.Workspace.ID, ev)
	if err != nil {
		return err
	}
	if !MayManageEvent(m, e) {
		return ErrForbidden
	}
	if e.State == "geschrapt" {
		return ErrNotFound
	}
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM members WHERE id = ? AND workspace_id = ? AND removed_at IS NULL AND tier IN ('lid', 'invaller') AND coach = 0)`, who, m.Workspace.ID).Scan(&ok)
	if !ok {
		return ErrLineup
	}
	roles, err := memberRoles(ctx, s.DB, who)
	if err != nil {
		return err
	}
	if !slices.ContainsFunc(roles.Roles, func(r string) bool { return strings.EqualFold(r, role) || RoleMeets(role, r) }) {
		return ErrLineup
	}
	var a string
	s.DB.QueryRowContext(ctx, `SELECT answer FROM availability WHERE member_id = ? AND day = ? AND part = ?`, who, e.Day, e.Part).Scan(&a)
	if a == "niet" {
		return ErrConflict
	}
	return s.tx(ctx, func(tx *sql.Tx) error { return putOnPartTx(ctx, tx, m.Workspace.ID, e, role, who) })
}

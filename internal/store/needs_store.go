package store

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
)

// Storage and access for the room needs (needs.go). Full members and
// substitutes read an evening's list; only full members change the profile
// and an evening; everyone changes only their own brings. Nothing here is
// copied into events, the calendar feed, public pages or push payloads.

// NeedsView is an evening's list as the band sees it.
type NeedsView struct {
	NeedsResult
	Event   int64          `json:"event"`
	Gig     bool           `json:"gig,omitempty"`
	Day     string         `json:"day"`
	Part    string         `json:"part"`
	Start   string         `json:"start,omitempty"`
	Source  string         `json:"source"` // bezetting | rollen
	Changes EventNeedsBody `json:"changes"`
	Rev     int64          `json:"rev"` // 0: no changes stored for this evening yet
	// Carried: the earlier rehearsal this evening starts from (answer 6).
	Carried *NeedsFrom     `json:"carried,omitempty"`
	Room    *NeedsRoom     `json:"room,omitempty"`
	Asked   *NeedsAsked    `json:"asked,omitempty"`
	Diff    []string       `json:"changed_since_asked,omitempty"`
	Profile bool           `json:"profile"` // the band profile has been set up
	Members []NeedAttendee `json:"members"` // who can bring a line (full members)
	CanEdit bool           `json:"can_edit"`
}

type NeedsFrom struct {
	Event int64  `json:"event"`
	Day   string `json:"day"`
}
type NeedsRoom struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
}

// NeedsAsked: what was copied for the room, by whom and when.
type NeedsAsked struct {
	At    int64       `json:"at"`
	By    int64       `json:"by"`
	Name  string      `json:"name"`
	Text  string      `json:"text"`
	Lines []AskedLine `json:"lines"`
}

type needsEvent struct {
	day, part, kind, start, state string
	createdBy                     int64
}

func (s *Store) needsEvent(ctx context.Context, ws, id int64) (needsEvent, error) {
	var e needsEvent
	err := s.DB.QueryRowContext(ctx, `SELECT day, part, kind, coalesce(start, ''), state, coalesce(created_by, 0) FROM events WHERE id = ? AND workspace_id = ?`, id, ws).
		Scan(&e.day, &e.part, &e.kind, &e.start, &e.state, &e.createdBy)
	if errors.Is(err, sql.ErrNoRows) || err == nil && e.kind != "repetitie" && e.kind != "optreden" {
		return e, ErrNotFound
	}
	return e, err
}

// NeedsProfileOf loads the band profile and its rev (0: never saved).
func (s *Store) NeedsProfileOf(ctx context.Context, ws int64) (NeedsProfile, int64, error) {
	p := NeedsProfile{Roles: map[string][]NeedItem{}, Extras: []NeedItem{}}
	var body string
	var rev int64
	err := s.DB.QueryRowContext(ctx, `SELECT body_json, rev FROM band_needs WHERE workspace_id = ?`, ws).Scan(&body, &rev)
	if errors.Is(err, sql.ErrNoRows) {
		return p, 0, nil
	}
	if err != nil {
		return p, 0, err
	}
	if err := json.Unmarshal([]byte(body), &p); err != nil {
		return p, rev, err
	}
	if p.Roles == nil {
		p.Roles = map[string][]NeedItem{}
	}
	if p.Extras == nil {
		p.Extras = []NeedItem{}
	}
	return p, rev, nil
}

type needsMember struct {
	id         int64
	name, tier string
	roles      []string
	usual      []string
	brings     map[string]bool
}

func (s *Store) needsMembers(ctx context.Context, ws int64) ([]needsMember, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT m.id, m.display_name, m.tier, coalesce(r.role, ''), coalesce(r.usual, 0)
		FROM members m LEFT JOIN member_roles r ON r.member_id = m.id
		WHERE m.workspace_id = ? AND m.removed_at IS NULL AND m.tier IN ('lid', 'invaller') ORDER BY m.id, r.role`, ws)
	if err != nil {
		return nil, err
	}
	var out []needsMember
	for rows.Next() {
		var x needsMember
		var role string
		var usual bool
		if err := rows.Scan(&x.id, &x.name, &x.tier, &role, &usual); err != nil {
			rows.Close()
			return nil, err
		}
		if len(out) == 0 || out[len(out)-1].id != x.id {
			x.brings = map[string]bool{}
			out = append(out, x)
		}
		if role != "" {
			p := &out[len(out)-1]
			p.roles = append(p.roles, role)
			if usual {
				p.usual = append(p.usual, role)
			}
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows, err = s.DB.QueryContext(ctx, `SELECT b.member_id, b.role, b.kind FROM member_brings b JOIN members m ON m.id = b.member_id
		WHERE m.workspace_id = ? AND m.removed_at IS NULL`, ws)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		var role, kind string
		if err := rows.Scan(&id, &role, &kind); err != nil {
			return nil, err
		}
		for i := range out {
			if out[i].id == id {
				out[i].brings[role+"|"+kind] = true
			}
		}
	}
	return out, rows.Err()
}

// eventNeedsBody loads an evening's own changes, or else the changes of the
// latest earlier rehearsal that has any (the starting point, answer 6).
func (s *Store) eventNeedsBody(ctx context.Context, q queryer, ws, id int64, e needsEvent) (EventNeedsBody, int64, *NeedsAsked, *NeedsFrom, error) {
	var body EventNeedsBody
	var raw string
	var asked sql.NullString
	var rev int64
	err := q.QueryRowContext(ctx, `SELECT body_json, asked_json, rev FROM event_needs WHERE event_id = ? AND workspace_id = ?`, id, ws).Scan(&raw, &asked, &rev)
	if err == nil {
		if err := json.Unmarshal([]byte(raw), &body); err != nil {
			return body, 0, nil, nil, err
		}
		var a *NeedsAsked
		if asked.Valid {
			a = &NeedsAsked{}
			if err := json.Unmarshal([]byte(asked.String), a); err != nil {
				return body, 0, nil, nil, err
			}
		}
		return body, rev, a, nil, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return body, 0, nil, nil, err
	}
	if e.kind == "optreden" {
		return body, 0, nil, nil, nil
	}
	var from NeedsFrom
	err = q.QueryRowContext(ctx, `SELECT n.body_json, e.id, e.day FROM event_needs n JOIN events e ON e.id = n.event_id
		WHERE n.workspace_id = ? AND e.kind = 'repetitie' AND e.state != 'geschrapt' AND (e.day < ? OR e.day = ? AND e.id < ?)
		ORDER BY e.day DESC, e.id DESC LIMIT 1`, ws, e.day, e.day, id).Scan(&raw, &from.Event, &from.Day)
	if errors.Is(err, sql.ErrNoRows) {
		return body, 0, nil, nil, nil
	}
	if err != nil {
		return body, 0, nil, nil, err
	}
	if err := json.Unmarshal([]byte(raw), &body); err != nil {
		return body, 0, nil, nil, err
	}
	body = body.carried()
	if len(body.Extras) == 0 && len(body.Removed) == 0 && len(body.Count) == 0 {
		return body, 0, nil, nil, nil
	}
	return body, 0, nil, &from, nil
}

// linkedRoom: the shared room this band has booked on the rehearsal's day.
func (s *Store) linkedRoom(ctx context.Context, ws int64, e needsEvent) (*NeedsRoom, []NeedItem, error) {
	if e.kind != "repetitie" {
		return nil, nil, nil
	}
	var r NeedsRoom
	var gear string
	err := s.DB.QueryRowContext(ctx, `SELECT r.id, r.name, r.gear_json FROM room_bookings k JOIN rooms r ON r.id = k.room_id
		JOIN room_bands b ON b.room_id = k.room_id AND b.workspace_id = k.workspace_id
		WHERE k.workspace_id = ? AND k.day = ? ORDER BY k.start = ? DESC, k.start, k.id LIMIT 1`, ws, e.day, e.start).Scan(&r.ID, &r.Name, &gear)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil, nil
	}
	if err != nil {
		return nil, nil, err
	}
	var items []NeedItem
	if err := json.Unmarshal([]byte(gear), &items); err != nil {
		return nil, nil, err
	}
	return &r, items, nil
}

// Needs derives the list for the appointment as member m sees it.
func (s *Store) Needs(ctx context.Context, m Member, id int64) (NeedsView, error) {
	if !Full(m.Tier) {
		return NeedsView{}, ErrForbidden
	}
	e, err := s.needsEvent(ctx, m.Workspace.ID, id)
	if err != nil {
		return NeedsView{}, err
	}
	return s.eventEquipment(ctx, m.Workspace.ID, id, e, m.Tier == TierLid)
}

func (s *Store) eventEquipment(ctx context.Context, ws, id int64, e needsEvent, edit bool) (NeedsView, error) {
	v := NeedsView{Event: id, Gig: e.kind == "optreden", Day: e.day, Part: e.part, Start: e.start, Source: "rollen", Members: []NeedAttendee{}, CanEdit: edit}
	profile, prev, err := s.NeedsProfileOf(ctx, ws)
	if err != nil {
		return v, err
	}
	v.Profile = prev > 0
	members, err := s.needsMembers(ctx, ws)
	if err != nil {
		return v, err
	}
	answers := map[int64]string{}
	availability, err := s.availabilityForDates(ctx, ws, 0, e.day, e.day, nowMS())
	if err != nil {
		return v, err
	}
	today := time.Now().Format(time.DateOnly)
	for _, a := range availability {
		if a.Part != e.part {
			continue
		}
		ans := a.Answer
		// A stale standing yes weighs as a maybe, as in the planner and Bezetting.
		if ans == "kan" && e.day >= today && StandingStale(a, time.Now().Add(-StaleAfter).Unix()) {
			ans = "misschien"
		}
		answers[a.Member] = ans
	}
	// What each person plays this evening: the Bezetting of its agenda or
	// set, else their usual roles.
	parts := map[int64][]string{}
	var roles rolePlan
	err = s.snapshot(ctx, func(tx *sql.Tx) error {
		if err := roles.loadMembers(ctx, tx, ws); err != nil {
			return err
		}
		return roles.loadTargets(ctx, tx, ws, SongRoleTarget{Event: id})
	})
	if err == nil && len(roles.targets) > 0 {
		v.Source = "bezetting"
		for _, target := range roles.targets {
			r := roles.resolve(target)
			for _, p := range r.Parts {
				if p.State != "assigned" {
					continue
				}
				inst := strings.ToLower(strings.TrimSpace(p.Instrument))
				for _, pl := range p.Players {
					if pl.Offer {
						continue
					}
					if !slices.Contains(parts[pl.ID], inst) {
						parts[pl.ID] = append(parts[pl.ID], inst)
					}
				}
			}
		}
	} else if err != nil && !errors.Is(err, ErrNotFound) {
		return v, err
	}
	var people []NeedPerson
	for _, x := range members {
		roles := x.usual
		if v.Source == "bezetting" {
			roles = parts[x.id]
		}
		people = append(people, NeedPerson{ID: x.id, Name: x.name, Answer: answers[x.id], Roles: roles, Brings: x.brings})
		if x.tier == TierLid {
			v.Members = append(v.Members, NeedAttendee{ID: x.id, Name: x.name})
		}
	}
	// A substitute found for this evening counts with their instrument.
	rows, err := s.DB.QueryContext(ctx, `SELECT instrument FROM invaller_requests WHERE workspace_id = ? AND event_id = ? AND kind = 'invaller' AND state = 'found' ORDER BY id`, ws, id)
	if err != nil {
		return v, err
	}
	for rows.Next() {
		var inst string
		if err := rows.Scan(&inst); err != nil {
			rows.Close()
			return v, err
		}
		people = append(people, NeedPerson{Name: "Invaller " + inst, Answer: "kan", Roles: []string{strings.ToLower(inst)}, Guest: true})
	}
	rows.Close()
	body, rev, asked, from, err := s.eventNeedsBody(ctx, s.DB, ws, id, e)
	if err != nil {
		return v, err
	}
	v.Changes, v.Rev, v.Asked, v.Carried = body, rev, asked, from
	room, gear, err := s.linkedRoom(ctx, ws, e)
	if err != nil {
		return v, err
	}
	v.Room = room
	v.NeedsResult = DeriveNeeds(NeedsInput{Profile: profile, People: people, Changes: body, Gig: v.Gig, HasRoom: room != nil, RoomGear: gear})
	if asked != nil {
		v.Diff = AskedDiff(asked.Lines, v.Lines)
	}
	return v, nil
}

func bandMember(ctx context.Context, q queryer, ws int64) func(int64) bool {
	return func(id int64) bool {
		var ok bool
		_ = q.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members WHERE id = ? AND workspace_id = ? AND removed_at IS NULL AND tier IN ('lid', 'invaller'))`, id, ws).Scan(&ok)
		return ok
	}
}

func needsID() string { return strings.ToLower(rand.Text()[:8]) }

// ChangeNeeds applies one change to an appointment on base rev. A stale rev gives
// ErrStale; the caller returns the current list so the client can re-apply.
func (s *Store) ChangeNeeds(ctx context.Context, m Member, id, rev int64, op NeedsOp) (NeedsView, error) {
	if m.Tier != TierLid {
		return NeedsView{}, ErrForbidden // a substitute changes only what they bring
	}
	ws := m.Workspace.ID
	e, err := s.needsEvent(ctx, ws, id)
	if err != nil {
		return NeedsView{}, err
	}
	err = s.tx(ctx, func(tx *sql.Tx) error {
		// Take the write lock first: two first saves must not both see rev 0.
		if _, err := tx.ExecContext(ctx, "UPDATE event_needs SET rev = rev WHERE 0"); err != nil {
			return err
		}
		body, cur, _, _, err := s.eventNeedsBody(ctx, tx, ws, id, e)
		if err != nil {
			return err
		}
		if cur != rev {
			return ErrStale
		}
		if op.Op == "split" && e.kind != "optreden" {
			return ErrBadChoice
		}
		if err := body.apply(op, bandMember(ctx, tx, ws), needsID); err != nil {
			return err
		}
		b, err := json.Marshal(body)
		if err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `INSERT INTO event_needs(event_id, workspace_id, body_json, updated_by, updated_at) VALUES (?,?,?,?,unixepoch())
			ON CONFLICT(event_id) DO UPDATE SET body_json = excluded.body_json, rev = rev + 1, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
			id, ws, string(b), m.ID)
		return err
	})
	if err != nil && !errors.Is(err, ErrStale) {
		return NeedsView{}, err
	}
	v, e2 := s.Needs(ctx, m, id)
	if e2 != nil {
		return v, e2
	}
	return v, err
}

// AskNeeds records that the list was asked of the room: the copied text and
// a snapshot of the lines, to show what changed since.
func (s *Store) AskNeeds(ctx context.Context, m Member, id int64, text string) (NeedsView, error) {
	if m.Tier != TierLid {
		return NeedsView{}, ErrForbidden
	}
	text = strings.TrimSpace(text)
	if text == "" || len(text) > 4000 {
		return NeedsView{}, ErrBadChoice
	}
	v, err := s.Needs(ctx, m, id)
	if err != nil {
		return v, err
	}
	a, err := json.Marshal(NeedsAsked{At: time.Now().Unix(), By: m.ID, Name: m.DisplayName, Text: text, Lines: askedLines(v.Lines)})
	if err != nil {
		return v, err
	}
	body, err := json.Marshal(v.Changes)
	if err != nil {
		return v, err
	}
	// The first write keeps the carried starting point as this evening's own.
	if _, err := s.DB.ExecContext(ctx, `INSERT INTO event_needs(event_id, workspace_id, body_json, asked_json, updated_by) VALUES (?,?,?,?,?)
		ON CONFLICT(event_id) DO UPDATE SET asked_json = excluded.asked_json`, id, m.Workspace.ID, string(body), string(a), m.ID); err != nil {
		return v, err
	}
	return s.Needs(ctx, m, id)
}

// ---------- band profile ----------

// NeedsProfileView is the profile with what the editor needs.
type NeedsProfileView struct {
	Profile NeedsProfile          `json:"profile"`
	Rev     int64                 `json:"rev"`
	Roles   []string              `json:"roles"`   // roles in the band
	Kinds   []NeedKind            `json:"kinds"`   // the vocabulary
	Suggest map[string][]NeedItem `json:"suggest"` // for roles not set up yet
	Plot    *NeedsPlot            `json:"plot,omitempty"`
}

// NeedsPlot compares the Podiumplan with the profile at full strength.
type NeedsPlot struct {
	Counts  map[string]int `json:"counts"`  // per line key, from the plan
	Profile map[string]int `json:"profile"` // per line key, everyone with usual roles
	Add     []NeedItem     `json:"add"`     // fixed extras Overnemen would add
}

// NeedsProfileChange sets one role's items, or the fixed extras, or takes
// over the Podiumplan's surplus as extras, or takes over every suggestion
// for the roles not set up yet (Suggested) in one revision.
type NeedsProfileChange struct {
	Rev       int64       `json:"rev"`
	Suggested bool        `json:"suggested,omitempty"`
	Role      string      `json:"role,omitempty"`
	Items     []NeedItem  `json:"items,omitempty"`
	Clear     bool        `json:"clear,omitempty"` // role back to "not set up"
	Extras    *[]NeedItem `json:"extras,omitempty"`
	Plot      bool        `json:"plot,omitempty"`
}

func plotKey(k, label string) string {
	l := strings.ToLower(label)
	switch k {
	case "mic":
		return "mic:zang"
	case "versterker":
		switch {
		case strings.Contains(l, "bas"):
			return "versterker:bas"
		case strings.Contains(l, "key") || strings.Contains(l, "toets"):
			return "versterker:toetsen"
		}
		return "versterker:gitaar"
	case "di", "monitor", "stroom":
		return k
	}
	return ""
}

func (s *Store) needsPlot(ctx context.Context, ws int64, p NeedsProfile, members []needsMember) (*NeedsPlot, error) {
	plot, err := s.StagePlot(ctx, ws)
	if err != nil || plot.Rev == 0 {
		return nil, err
	}
	var body struct {
		Items []struct{ K, L string }
	}
	if json.Unmarshal(plot.Body, &body) != nil {
		return nil, nil
	}
	out := &NeedsPlot{Counts: map[string]int{}, Profile: map[string]int{}, Add: []NeedItem{}}
	for _, it := range body.Items {
		if key := plotKey(it.K, it.L); key != "" {
			out.Counts[key]++
		}
	}
	if len(out.Counts) == 0 {
		return nil, nil
	}
	var people []NeedPerson
	for _, x := range members {
		people = append(people, NeedPerson{ID: x.id, Name: x.name, Answer: "kan", Roles: x.usual})
	}
	for _, l := range DeriveNeeds(NeedsInput{Profile: p, People: people}).Lines {
		out.Profile[l.Key] = l.N
	}
	for _, k := range NeedKinds {
		if d := out.Counts[k.K] - out.Profile[k.K]; d > 0 {
			out.Add = append(out.Add, NeedItem{K: k.K, N: d})
		}
	}
	return out, nil
}

// NeedsProfileFor loads the profile editor's view (full members).
func (s *Store) NeedsProfileFor(ctx context.Context, m Member) (NeedsProfileView, error) {
	if !Full(m.Tier) {
		return NeedsProfileView{}, ErrForbidden
	}
	ws := m.Workspace.ID
	p, rev, err := s.NeedsProfileOf(ctx, ws)
	if err != nil {
		return NeedsProfileView{}, err
	}
	v := NeedsProfileView{Profile: p, Rev: rev, Kinds: NeedKinds, Roles: []string{}, Suggest: map[string][]NeedItem{}}
	members, err := s.needsMembers(ctx, ws)
	if err != nil {
		return v, err
	}
	for _, x := range members {
		for _, r := range x.roles {
			if !slices.Contains(v.Roles, r) {
				v.Roles = append(v.Roles, r)
			}
		}
	}
	for r := range p.Roles {
		if !slices.Contains(v.Roles, r) {
			v.Roles = append(v.Roles, r)
		}
	}
	slices.Sort(v.Roles)
	for _, r := range v.Roles {
		if _, ok := p.Roles[r]; !ok {
			if s := SuggestNeeds(r); s != nil {
				v.Suggest[r] = s
			}
		}
	}
	v.Plot, err = s.needsPlot(ctx, ws, p, members)
	return v, err
}

// ChangeNeedsProfile applies one change on base rev (lid only).
func (s *Store) ChangeNeedsProfile(ctx context.Context, m Member, q NeedsProfileChange) (NeedsProfileView, error) {
	if m.Tier != TierLid {
		return NeedsProfileView{}, ErrForbidden
	}
	ws := m.Workspace.ID
	err := s.tx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, "UPDATE band_needs SET rev = rev WHERE 0"); err != nil {
			return err
		}
		var body string
		var rev int64
		err := tx.QueryRowContext(ctx, `SELECT body_json, rev FROM band_needs WHERE workspace_id = ?`, ws).Scan(&body, &rev)
		if errors.Is(err, sql.ErrNoRows) {
			body, err = "{}", nil
		}
		if err != nil {
			return err
		}
		if rev != q.Rev {
			return ErrStale
		}
		p := NeedsProfile{}
		if err := json.Unmarshal([]byte(body), &p); err != nil {
			return err
		}
		if p.Roles == nil {
			p.Roles = map[string][]NeedItem{}
		}
		switch {
		case q.Suggested:
			members, err := s.needsMembers(ctx, ws)
			if err != nil {
				return err
			}
			n := 0
			for _, x := range members {
				for _, r := range x.roles {
					if _, ok := p.Roles[r]; ok || len(p.Roles) >= 40 {
						continue
					}
					if sug := SuggestNeeds(r); sug != nil {
						p.Roles[r] = sug
						n++
					}
				}
			}
			if n == 0 {
				return ErrBadChoice
			}
		case q.Plot:
			members, err := s.needsMembers(ctx, ws)
			if err != nil {
				return err
			}
			plot, err := s.needsPlot(ctx, ws, p, members)
			if err != nil {
				return err
			}
			if plot == nil || len(plot.Add) == 0 {
				return ErrBadChoice
			}
			for _, add := range plot.Add {
				if i := slices.IndexFunc(p.Extras, func(x NeedItem) bool { return x.Key() == add.Key() }); i >= 0 {
					p.Extras[i].N = p.Extras[i].count() + add.N
				} else {
					p.Extras = append(p.Extras, add)
				}
			}
		case q.Extras != nil:
			items, ok := cleanItems(*q.Extras, 20)
			if !ok {
				return ErrBadChoice
			}
			p.Extras = items
		default:
			role := strings.ToLower(strings.TrimSpace(q.Role))
			if role == "" || !validLabel(role, 30) {
				return ErrBadChoice
			}
			if q.Clear {
				delete(p.Roles, role)
				break
			}
			items, ok := cleanItems(q.Items, 8)
			if !ok || len(p.Roles) >= 40 {
				return ErrBadChoice
			}
			p.Roles[role] = items
		}
		b, err := json.Marshal(p)
		if err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `INSERT INTO band_needs(workspace_id, body_json, updated_by) VALUES (?,?,?)
			ON CONFLICT(workspace_id) DO UPDATE SET body_json = excluded.body_json, rev = rev + 1, updated_by = excluded.updated_by, updated_at = unixepoch()`, ws, string(b), m.ID)
		return err
	})
	if err != nil && !errors.Is(err, ErrStale) {
		return NeedsProfileView{}, err
	}
	v, e2 := s.NeedsProfileFor(ctx, m)
	if e2 != nil {
		return v, e2
	}
	return v, err
}

// ---------- what a member brings ----------

// BringOption is one thing a member can tick for a role.
type BringOption struct {
	K     string `json:"k"`
	Label string `json:"label"`
}

// BringRole is one of the member's roles with its options and choices.
type BringRole struct {
	Role    string        `json:"role"`
	Usual   bool          `json:"usual"`
	Set     bool          `json:"set"` // the band profile covers this role
	Options []BringOption `json:"options"`
	Brings  []string      `json:"brings"`
}

func bringOptions(items []NeedItem) []BringOption {
	out := []BringOption{}
	for _, it := range items {
		k, _ := needKind(it.K)
		switch {
		case len(k.Parts) > 0:
			for _, part := range k.Parts {
				out = append(out, BringOption{K: part, Label: strings.ToUpper(DrumParts[part][:1]) + DrumParts[part][1:]})
			}
		case it.K == "overig":
			out = append(out, BringOption{K: it.K, Label: "Eigen " + it.L})
		case k.Own != "":
			if !slices.ContainsFunc(out, func(o BringOption) bool { return o.K == it.K }) {
				out = append(out, BringOption{K: it.K, Label: k.Own})
			}
		}
	}
	return out
}

// Brings lists the member's roles with what they bring.
func (s *Store) Brings(ctx context.Context, m Member) ([]BringRole, error) {
	if !Full(m.Tier) {
		return nil, ErrForbidden
	}
	p, _, err := s.NeedsProfileOf(ctx, m.Workspace.ID)
	if err != nil {
		return nil, err
	}
	roles, err := memberRoles(ctx, s.DB, m.ID)
	if err != nil {
		return nil, err
	}
	mine := map[string][]string{}
	rows, err := s.DB.QueryContext(ctx, `SELECT role, kind FROM member_brings WHERE member_id = ? ORDER BY role, kind`, m.ID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var role, kind string
		if err := rows.Scan(&role, &kind); err != nil {
			return nil, err
		}
		mine[role] = append(mine[role], kind)
	}
	out := []BringRole{}
	for _, r := range roles.Roles {
		items, set := p.Roles[r]
		b := BringRole{Role: r, Usual: slices.Contains(roles.Usual, r), Set: set, Options: bringOptions(items), Brings: []string{}}
		for _, k := range mine[r] {
			if slices.ContainsFunc(b.Options, func(o BringOption) bool { return o.K == k }) {
				b.Brings = append(b.Brings, k)
			}
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

// SetBrings replaces what member m brings for one of their own roles.
func (s *Store) SetBrings(ctx context.Context, m Member, role string, kinds []string) ([]BringRole, error) {
	if !Full(m.Tier) {
		return nil, ErrForbidden
	}
	cur, err := s.Brings(ctx, m)
	if err != nil {
		return nil, err
	}
	i := slices.IndexFunc(cur, func(b BringRole) bool { return b.Role == role })
	if i < 0 || len(kinds) > 10 {
		return nil, ErrBadChoice
	}
	for _, k := range kinds {
		if !slices.ContainsFunc(cur[i].Options, func(o BringOption) bool { return o.K == k }) {
			return nil, ErrBadChoice
		}
	}
	err = s.tx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `DELETE FROM member_brings WHERE member_id = ? AND role = ?`, m.ID, role); err != nil {
			return err
		}
		for _, k := range kinds {
			if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO member_brings(member_id, role, kind) VALUES (?,?,?)`, m.ID, role, k); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return s.Brings(ctx, m)
}

// ---------- tasks ----------

// NeedsTask: a rehearsal within a week whose list still has open lines,
// for its organiser (who asked the room, else who planned it).
type NeedsTask struct {
	Event int64  `json:"event"`
	Day   string `json:"day"`
	Part  string `json:"part"`
	Open  int    `json:"open"`
}

func (s *Store) NeedsTasks(ctx context.Context, m Member) ([]NeedsTask, error) {
	out := []NeedsTask{}
	if m.Tier != TierLid {
		return out, nil
	}
	now := time.Now()
	rows, err := s.DB.QueryContext(ctx, `SELECT e.id, coalesce(json_extract(n.asked_json, '$.by'), e.created_by, 0) FROM events e
		LEFT JOIN event_needs n ON n.event_id = e.id
		WHERE e.workspace_id = ? AND e.kind = 'repetitie' AND e.state != 'geschrapt' AND e.day BETWEEN ? AND ?
		AND EXISTS(SELECT 1 FROM band_needs b WHERE b.workspace_id = e.workspace_id) ORDER BY e.day, e.id LIMIT 20`,
		m.Workspace.ID, now.Format(time.DateOnly), now.AddDate(0, 0, 7).Format(time.DateOnly))
	if err != nil {
		return out, err
	}
	var ids []int64
	for rows.Next() {
		var id, by int64
		if err := rows.Scan(&id, &by); err != nil {
			rows.Close()
			return out, err
		}
		if by == m.ID {
			ids = append(ids, id)
		}
	}
	rows.Close()
	for _, id := range ids {
		v, err := s.Needs(ctx, m, id)
		if err != nil {
			continue
		}
		if v.Open > 0 {
			out = append(out, NeedsTask{Event: id, Day: v.Day, Part: v.Part, Open: v.Open})
		}
	}
	return out, nil
}

// NeedsUpcoming: the lists of the next rehearsals within two weeks (at most
// three), for Band → Spullen's who-brings-what checklist (full members).
func (s *Store) NeedsUpcoming(ctx context.Context, m Member) ([]NeedsView, error) {
	out := []NeedsView{}
	if !Full(m.Tier) {
		return out, ErrForbidden
	}
	now := time.Now()
	rows, err := s.DB.QueryContext(ctx, `SELECT id FROM events WHERE workspace_id = ? AND kind = 'repetitie' AND state != 'geschrapt'
		AND day BETWEEN ? AND ? ORDER BY day, CASE part WHEN 'middag' THEN 0 ELSE 1 END, id LIMIT 3`,
		m.Workspace.ID, now.Format(time.DateOnly), now.AddDate(0, 0, 14).Format(time.DateOnly))
	if err != nil {
		return out, err
	}
	var ids []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return out, err
		}
		ids = append(ids, id)
	}
	rows.Close()
	for _, id := range ids {
		if v, err := s.Needs(ctx, m, id); err == nil {
			out = append(out, v)
		}
	}
	return out, nil
}

// ---------- shared room list ----------

// SetRoomGear replaces what stands in a shared room, on base rev (any lid
// of a band in the room). It is room data: no band, member or attendance.
func (s *Store) SetRoomGear(ctx context.Context, m Member, id, rev int64, items []NeedItem) (Room, error) {
	if m.Tier != TierLid {
		return Room{}, ErrForbidden
	}
	if err := s.inRoom(ctx, m.Workspace.ID, id); err != nil {
		return Room{}, err
	}
	clean, ok := cleanItems(items, 30)
	if !ok {
		return Room{}, ErrBadChoice
	}
	b, err := json.Marshal(clean)
	if err != nil {
		return Room{}, err
	}
	res, err := s.DB.ExecContext(ctx, `UPDATE rooms SET gear_json = ?, gear_rev = gear_rev + 1 WHERE id = ? AND gear_rev = ?`, string(b), id, rev)
	if err != nil {
		return Room{}, err
	}
	room, e2 := s.Room(ctx, m, id, "", "")
	if e2 != nil {
		return room, e2
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return room, ErrStale
	}
	return room, nil
}

// GigGearLine is a count for a released stage plan. Free labels, people,
// notes, inventory and loans stay inside the band.
type GigGearLine struct {
	Label string `json:"label"`
	N     int    `json:"n"`
	Room  int    `json:"room"`
	Open  int    `json:"open"`
}

// GigEquipment needs a separate seat authorization at the HTTP boundary.
func (s *Store) GigEquipment(ctx context.Context, ws, id int64) ([]GigGearLine, error) {
	e, err := s.needsEvent(ctx, ws, id)
	if err != nil {
		return nil, err
	}
	if e.kind != "optreden" || e.state != "bevestigd" {
		return nil, ErrNotFound
	}
	v, err := s.eventEquipment(ctx, ws, id, e, false)
	if err != nil {
		return nil, err
	}
	// Aggregate by the fixed vocabulary before naming anything. The number
	// and order of private labels must not survive as separate rows.
	totals := map[string]GigGearLine{}
	for _, l := range v.Lines {
		if l.N <= 0 {
			continue
		}
		row := totals[l.K]
		row.N += l.N
		row.Room += max(0, l.Ask-l.Open)
		row.Open += l.Open
		totals[l.K] = row
	}
	out := []GigGearLine{}
	for _, k := range NeedKinds {
		if row, ok := totals[k.K]; ok {
			row.Label = noun(k.One, k.Many, row.N)
			if k.K == "overig" {
				row.Label = "overig"
			}
			out = append(out, row)
		}
	}
	return out, nil
}

// RoomNeeds is what a gig link tells the room (S87): what the band asks of
// it and what it brings itself, as counts and kinds in the band's words,
// never names (the same wording as the copied text, needstext.ts roomText).
type RoomNeeds struct {
	Ask   []string `json:"ask"`
	Bring []string `json:"bring"`
}

// Empty: nothing to ask and nothing brought.
func (r RoomNeeds) Empty() bool { return len(r.Ask) == 0 && len(r.Bring) == 0 }

// RoomNeedsOf derives the evening's list of a band's rehearsal or gig and
// keeps only what the room may read.
func (s *Store) RoomNeedsOf(ctx context.Context, ws, id int64) (RoomNeeds, error) {
	e, err := s.needsEvent(ctx, ws, id)
	if err != nil {
		return RoomNeeds{}, err
	}
	v, err := s.eventEquipment(ctx, ws, id, e, false)
	if err != nil {
		return RoomNeeds{}, err
	}
	return roomNeeds(v.Lines), nil
}

func roomNeeds(lines []NeedLine) RoomNeeds {
	out := RoomNeeds{Ask: []string{}, Bring: []string{}}
	seen := map[string]bool{}
	bring := func(x string) {
		if !seen[x] {
			seen[x] = true
			out.Bring = append(out.Bring, x)
		}
	}
	for _, l := range lines {
		if l.Ask > 0 {
			out.Ask = append(out.Ask, needAmount(l, l.Ask))
		}
		if l.BrN > 0 {
			switch {
			case l.K == "overig":
				bring(needAmount(NeedLine{K: l.K, One: l.One, Many: l.Many}, l.BrN))
			case l.BrN == 1:
				bring(l.One)
			default:
				bring(fmt.Sprintf("%d %s", l.BrN, l.Many))
			}
		}
		for _, p := range l.Without {
			if n, ok := DrumParts[p]; ok {
				bring(n)
			} else {
				bring(p)
			}
		}
	}
	return out
}

// needAmount: "2 gitaarversterkers", "drumstel zonder bekkens en snare", "2× congas".
func needAmount(l NeedLine, n int) string {
	if l.K == "overig" {
		if n == 1 {
			return l.One
		}
		return fmt.Sprintf("%d× %s", n, l.One)
	}
	base := fmt.Sprintf("%d %s", n, noun(l.One, l.Many, n))
	if l.K == "drumstel" && n == 1 {
		base = l.One
	}
	if len(l.Without) == 0 {
		return base
	}
	parts := make([]string, len(l.Without))
	for i, p := range l.Without {
		parts[i] = p
		if x, ok := DrumParts[p]; ok {
			parts[i] = x
		}
	}
	list := parts[0]
	if len(parts) > 1 {
		list = strings.Join(parts[:len(parts)-1], ", ") + " en " + parts[len(parts)-1]
	}
	return base + " zonder " + list
}

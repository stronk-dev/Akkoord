package store

import (
	"context"
	"database/sql"
	"errors"
	"slices"
	"sort"
	"strings"
	"time"
)

// StaleAfter: a standing answer (the weekly default a rehearsal took over,
// Weekly) nobody re-confirmed for this long is asked again: a stale "kan"
// counts as "misschien" for the quorum, and the regelaar asks it again
// through the date's group link (Readiness.Reask). An answer someone gave
// for the date itself never ages (leader, 25 Dec 2026): its age is only shown.
const StaleAfter = 6 * 7 * 24 * time.Hour

// StandingStale: a's standing answer is older than cutoff (unix s) and asks
// to be confirmed again. Dated answers and automatic ones never are.
func StandingStale(a Availability, cutoff int64) bool {
	return a.Weekly && !a.Auto && a.Answer != "" && a.Confirmed > 0 && a.Confirmed < cutoff
}

// RecentChanges: changes by others this recent are marked in the grid.
const RecentChanges = 3 * 24 * time.Hour

const keepChanges = 60 * 24 * time.Hour

func nowMS() int64 { return time.Now().UnixMilli() }

// ErrConflict: the request is valid but refers to things that don't fit
// together (e.g. merging members of different bands).
var ErrConflict = errors.New("conflict")

// PlanMember is a band member as the planner sees them.
type PlanMember struct {
	ID       int64    `json:"id"`
	Name     string   `json:"name"`
	Roles    []string `json:"roles"` // usual, for quorum
	AllRoles []string `json:"all_roles"`
	Avatar   int64    `json:"avatar,omitempty"` // avatar version, 0 = none
	// Tier: lid or invaller (the planner lists only these). An invaller
	// counts for a date only when asked for it (asked.go).
	Tier string `json:"tier,omitempty"`
	// Seat: nobody signs in as this member yet (A2 M39): counted once
	// someone answers for them, else "nog niet binnen".
	Seat bool `json:"seat,omitempty"`
}

type Availability struct {
	Weekly    bool   `json:"weekly,omitempty"`
	Exception bool   `json:"exception,omitempty"`
	Member    int64  `json:"member"`
	Day       string `json:"day"`
	Part      string `json:"part"`
	Answer    string `json:"answer"`
	Updated   int64  `json:"updated_at"`
	Confirmed int64  `json:"confirmed_at"`
	// Auto: filled in from the member's bookings in their other bands (no
	// hand answer newer than them). Override: a hand answer given after
	// such a booking. Busy names those bands either way (docs/BANDS.md §13).
	Auto     bool   `json:"auto,omitempty"`
	Override bool   `json:"override,omitempty"`
	Hand     string `json:"hand,omitempty"` // the older hand answer an automatic one hides
	Busy     []Busy `json:"busy,omitempty"`
	// By: the lid who recorded this answer for the member ("via {naam}",
	// SetAvailabilityFor); 0 = the member's own. ByName is that lid's name.
	By     int64  `json:"by,omitempty"`
	ByName string `json:"by_name,omitempty"`
	setMS  int64
}

// Busy: the member is booked in another band of theirs on this day part.
// Only the band and the state cross bands, never the event (no title, kind,
// place, time or setlist).
type Busy struct {
	Band   int64   `json:"band,omitempty"` // 0 and no name: only "bezet" (withAuto)
	Name   string  `json:"name,omitempty"`
	State  string  `json:"state"` // optie | bevestigd
	Badges []Badge `json:"badges,omitempty"`
}

// Change is one planner change by a member: an answer (what = the new answer
// or "gewist") or an event (what = gepland/gewijzigd/geschrapt).
type Change struct {
	Member    int64  `json:"member"`
	Name      string `json:"name"`
	Day       string `json:"day"`
	Part      string `json:"part"`
	What      string `json:"what"`
	EventKind string `json:"event_kind,omitempty"`
	At        int64  `json:"at"` // unix ms
	// By: an answer a bandmate recorded for Member (via {naam}); its name.
	By     int64  `json:"by,omitempty"`
	ByName string `json:"by_name,omitempty"`
}

type Event struct {
	Recorded     bool   `json:"recorded,omitempty"` // viewer can see a recording (Agenda only)
	WeeklySeries int64  `json:"weekly_series,omitempty"`
	ID           int64  `json:"id"`
	Day          string `json:"day"`
	Part         string `json:"part"`
	Kind         string `json:"kind"`
	SceneKind    string `json:"scene_kind,omitempty"`
	Start        string `json:"start"`
	Place        string `json:"place"`
	Note         string `json:"note"`
	Setlist      int64  `json:"setlist,omitempty"`
	SetlistName  string `json:"setlist_name,omitempty"`
	// SetCopied: this save linked a copy of that set, which another
	// appointment holds (one set per gig, M18). Only on the save's answer.
	SetCopied int64 `json:"set_copied,omitempty"`
	// SetlistTitles: the linked setlist's song titles (aanhang's planner only, tiers.go).
	SetlistTitles []string `json:"setlist_titles,omitempty"`
	CreatedBy     string   `json:"created_by"`
	Creator       int64    `json:"creator,omitempty"` // the member who planned it (MayManageEvent)
	Rev           int64    `json:"rev"`
	UpdatedAt     int64    `json:"updated_at"`
	State         string   `json:"state"`    // voorstel | optie | bevestigd | geschrapt
	StateAt       int64    `json:"state_at"` // unix ms: took this state (or moved)
	// StateBy: who gave it this state (Bevestigd door …); empty when unknown.
	StateBy string `json:"state_by,omitempty"`
	// Details: the draaiboek of a gig (gig.go); nil when nothing is filled in.
	Details *GigDetails `json:"details,omitempty"`
	// Mediated: the mediated evening (mediation.go) this gig came from.
	Mediated     int64  `json:"mediated,omitempty"`
	Programme    string `json:"programme,omitempty"` // the committee programme's name (programme.go), when Mediated is one
	Agreement    string `json:"agreement,omitempty"` // a direct gig or a chosen band gets its own card
	AgreementRev int64  `json:"agreement_rev,omitempty"`

	// Bill: the shared evening of two bands this gig belongs to (doublebill.go).
	Bill *BillRef `json:"bill,omitempty"`
	// Lineup: who plays this date (eventlineup.go); LineupOwn: the date
	// has its own copy instead of following the standing line-up.
	Lineup    []LineupSlot `json:"lineup,omitempty"`
	LineupOwn bool         `json:"lineup_own,omitempty"`
	// Asked: the band's invallers asked to play this event; Subs: the
	// instruments of substitutes found for it (asked.go). Planner only.
	Asked []int64  `json:"asked,omitempty"`
	Subs  []string `json:"subs,omitempty"`

	// RSVP and Watch: aanhang's planner only (tiers.go plannerFor), so their
	// Agenda shows the gig whole (W32). RSVP: *Kom je?* is theirs to answer
	// (the band shared the gig with the aanhang or the hub as a scene event),
	// with their own answer. Watch: the night's watch link, while its stream
	// is for an audience they belong to.
	RSVP  *GigRSVP `json:"rsvp,omitempty"`
	Watch string   `json:"watch,omitempty"`
}

// GigRSVP: the viewer's scene RSVP for a gig ("" when they have not said
// they come; going, waitlist or pending as social.go keeps it).
type GigRSVP struct {
	Mine string `json:"mine"`
}

// MayManageEvent: may m edit, move or delete e? A lid any event of the
// band; an invaller only one they planned themselves (U49).
func MayManageEvent(m Member, e Event) bool {
	return m.Tier == TierLid || m.Tier == TierInvaller && e.Creator != 0 && e.Creator == m.ID
}

// Event states and the moves between them. Releasing an optie (vrijgeven)
// makes it a voorstel again; a cancelled event can be brought back as one.
var eventMoves = map[string][]string{
	"voorstel":  {"optie", "bevestigd", "geschrapt"},
	"optie":     {"bevestigd", "voorstel", "geschrapt"},
	"bevestigd": {"optie", "geschrapt"},
	"geschrapt": {"voorstel"},
}

// ValidState reports whether s is an event state.
func ValidState(s string) bool { _, ok := eventMoves[s]; return ok }

// CanMove reports whether an event may go from state a to state b.
func CanMove(a, b string) bool {
	for _, x := range eventMoves[a] {
		if x == b {
			return true
		}
	}
	return false
}

// autoAnswer: what a booking in another band means here. A confirmed gig:
// kan niet. An optie, or any rehearsal: misschien. Anything else: nothing.
func autoAnswer(kind, state string) string {
	switch {
	case state != "optie" && state != "bevestigd":
		return ""
	case kind == "optreden" && state == "bevestigd":
		return "niet"
	default:
		return "misschien"
	}
}

// Planner is everything the planner view needs for a date range.
type Planner struct {
	Weekly   []WeeklyAnswer `json:"weekly,omitempty"`
	Members  []PlanMember   `json:"members"`
	Required []string       `json:"required"` // the standing line-up's parts when saved (former Vereist)
	// Lineup: the band's standing line-up (eventlineup.go); LineupSet: the
	// band saved one (false: every lid on their usual role).
	Lineup    []LineupSlot `json:"lineup"`
	LineupSet bool         `json:"lineup_set"`
	// RoleVocab: the band's roles a part is chosen from (rolevocab.go);
	// RoleInstruments: the platform's instrument list, for "Andere rol…".
	RoleVocab       []RoleWord     `json:"role_vocab"`
	RoleInstruments []string       `json:"role_instruments"`
	Availability    []Availability `json:"availability"`
	Events          []Event        `json:"events"`
	Feed            bool           `json:"feed"`
	// LastSeen: when this member opened the planner before (unix ms).
	LastSeen int64 `json:"last_seen"`
	// FirstVisit: this member never opened the planner before, so there is
	// no "since your last visit" to show (the change list starts next time).
	FirstVisit bool     `json:"first_visit,omitempty"`
	Changes    []Change `json:"changes"`
	StaleDays  int      `json:"stale_days"`
	MyStale    int      `json:"my_stale"` // my standing answers from today on that are stale
	// MyConfirmed: when I last confirmed my whole schedule (unix s, 0 = never).
	MyConfirmed int64 `json:"my_confirmed"`
	Now         int64 `json:"now"` // server time, unix ms
}

func column(ctx context.Context, db *sql.DB, q string, args ...any) ([]string, error) {
	rows, err := db.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []string{}
	for rows.Next() {
		var s string
		if err := rows.Scan(&s); err != nil {
			return nil, err
		}
		out = append(out, s)
	}
	return out, rows.Err()
}

// Planner loads a date range for member m. With markSeen it records this visit;
// LastSeen is always the visit before.
func (s *Store) Planner(ctx context.Context, m Member, from, to string, markSeen bool) (Planner, error) {
	ws := m.Workspace.ID
	// A standing weekly rehearsal always has its dates RuleHorizon ahead (M25);
	// the planner's month and week views extend it further (server planner).
	if err := s.ExtendRules(ctx, ws, ""); err != nil {
		return Planner{}, err
	}
	p := Planner{Members: []PlanMember{}, Availability: []Availability{}, StaleDays: int(StaleAfter / (24 * time.Hour)), Now: nowMS()}
	// A coach is never asked and never counts (askedRule, G26 Q4): not a
	// member of the planner, and their answers are left out below.
	rows, err := s.DB.QueryContext(ctx, `SELECT m.id, m.display_name, coalesce(a.updated_at, 0), m.tier, m.account_id IS NULL FROM members m LEFT JOIN member_avatars a ON a.member_id = m.id
		WHERE m.workspace_id = ? AND m.removed_at IS NULL AND m.coach = 0 ORDER BY m.id`, ws)
	if err != nil {
		return p, err
	}
	for rows.Next() {
		m := PlanMember{Roles: []string{}, AllRoles: []string{}}
		if err := rows.Scan(&m.ID, &m.Name, &m.Avatar, &m.Tier, &m.Seat); err != nil {
			rows.Close()
			return p, err
		}
		p.Members = append(p.Members, m)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return p, err
	}
	rows, err = s.DB.QueryContext(ctx, `SELECT r.member_id, r.role, coalesce(r.usual, 0) FROM member_roles r JOIN members m ON m.id = r.member_id
		WHERE m.workspace_id = ? AND m.removed_at IS NULL ORDER BY r.role`, ws)
	if err != nil {
		return p, err
	}
	for rows.Next() {
		var id int64
		var role string
		var usual bool
		if err := rows.Scan(&id, &role, &usual); err != nil {
			rows.Close()
			return p, err
		}
		for i := range p.Members {
			if p.Members[i].ID == id {
				p.Members[i].AllRoles = append(p.Members[i].AllRoles, role)
				if usual {
					p.Members[i].Roles = append(p.Members[i].Roles, role)
				}
			}
		}
	}
	rows.Close()
	if p.Lineup, p.LineupSet, err = s.BandLineup(ctx, ws); err != nil {
		return p, err
	}
	if p.RoleVocab, err = s.RoleVocab(ctx, ws); err != nil {
		return p, err
	}
	p.RoleInstruments = PrikInstruments
	p.Required = []string{}
	if p.LineupSet {
		for _, sl := range p.Lineup {
			if sl.Role != "" && !slices.ContainsFunc(p.Required, func(x string) bool { return strings.EqualFold(x, sl.Role) }) {
				p.Required = append(p.Required, sl.Role)
			}
		}
		sort.Strings(p.Required)
	}
	if p.Availability, err = s.availabilityForDates(ctx, ws, m.ID, from, to, p.Now); err != nil {
		return p, err
	}
	counted := map[int64]bool{}
	for _, x := range p.Members {
		counted[x.ID] = true
	}
	av := p.Availability[:0]
	for _, a := range p.Availability {
		if counted[a.Member] {
			av = append(av, a)
		}
	}
	p.Availability = av
	if Full(m.Tier) {
		if p.Weekly, err = s.weeklyAnswers(ctx, ws, m.ID); err != nil {
			return p, err
		}
	}
	if p.Events, err = s.events(ctx, `e.workspace_id = ? AND e.day BETWEEN ? AND ?`, ws, from, to); err != nil {
		return p, err
	}
	ids := make([]int64, 0, len(p.Events))
	for _, e := range p.Events {
		ids = append(ids, e.ID)
	}
	lineups, own, err := s.EventLineups(ctx, ws, ids)
	if err != nil {
		return p, err
	}
	asks, err := s.eventAsks(ctx, ws, ids)
	if err != nil {
		return p, err
	}
	for i := range p.Events {
		id := p.Events[i].ID
		p.Events[i].Lineup, p.Events[i].LineupOwn = lineups[id], own[id]
		p.Events[i].Asked, p.Events[i].Subs = asks.asked[id], asks.subs[id]
	}
	if err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM calendar_feeds WHERE workspace_id = ?)`, ws).Scan(&p.Feed); err != nil {
		return p, err
	}
	if p.LastSeen, err = s.lastSeen(ctx, m.ID); err != nil {
		return p, err
	}
	if p.FirstVisit, err = s.firstPlannerVisit(ctx, m.ID); err != nil {
		return p, err
	}
	since := min(p.LastSeen, p.Now-RecentChanges.Milliseconds())
	if p.Changes, err = s.changes(ctx, m, since, 200); err != nil {
		return p, err
	}
	if err := s.DB.QueryRowContext(ctx, `SELECT count(*) FROM availability WHERE member_id = ? AND weekly = 1 AND day >= date('now', 'localtime') AND confirmed_at < ?`,
		m.ID, time.Now().Add(-StaleAfter).Unix()).Scan(&p.MyStale); err != nil {
		return p, err
	}
	if err := s.DB.QueryRowContext(ctx, `SELECT coalesce(planner_confirmed_at, 0) FROM members WHERE id = ?`, m.ID).Scan(&p.MyConfirmed); err != nil {
		return p, err
	}
	if markSeen {
		err = s.MarkPlannerSeen(ctx, m.ID)
	}
	return p, err
}

// lastSeen: the member's previous planner visit; before the first, when they joined.
// firstPlannerVisit: the member never opened the Planner, so there is no
// "since your last visit" yet (no change list, no unseen count).
func (s *Store) firstPlannerVisit(ctx context.Context, member int64) (bool, error) {
	var first bool
	err := s.DB.QueryRowContext(ctx, `SELECT planner_seen_at IS NULL FROM members WHERE id = ?`, member).Scan(&first)
	return first, err
}

func (s *Store) lastSeen(ctx context.Context, member int64) (int64, error) {
	var t int64
	err := s.DB.QueryRowContext(ctx, `SELECT coalesce(planner_seen_at, created_at * 1000) FROM members WHERE id = ?`, member).Scan(&t)
	return t, err
}

func (s *Store) MarkPlannerSeen(ctx context.Context, member int64) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE members SET planner_seen_at = max(coalesce(planner_seen_at, 0), ?) WHERE id = ?`, nowMS(), member)
	return err
}

// changes lists what other active members of m's band changed after since, newest first.
func (s *Store) changes(ctx context.Context, m Member, since int64, limit int) ([]Change, error) {
	// A change counts as someone else's when someone else made it: an answer
	// a bandmate gave for me shows to me too, mine for them not to me.
	rows, err := s.DB.QueryContext(ctx, `SELECT c.member_id, mb.display_name, c.day, c.part, c.what, coalesce(c.event_kind, ''), c.at,
		coalesce(c.by_member, 0), coalesce(bm.display_name, '')
		FROM planner_changes c JOIN members mb ON mb.id = c.member_id LEFT JOIN members bm ON bm.id = c.by_member
		WHERE c.workspace_id = ? AND coalesce(c.by_member, c.member_id) != ? AND c.at > ? AND mb.removed_at IS NULL
		ORDER BY c.at DESC, c.id DESC LIMIT ?`, m.Workspace.ID, m.ID, since, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Change{}
	for rows.Next() {
		var c Change
		if err := rows.Scan(&c.Member, &c.Name, &c.Day, &c.Part, &c.What, &c.EventKind, &c.At, &c.By, &c.ByName); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// Unseen counts changes by others since the member last opened the planner.
// Before their first visit there is nothing to compare with: a newcomer
// gets no count of everything changed since joining (U80, U85).
func (s *Store) Unseen(ctx context.Context, m Member) (int, error) {
	if first, err := s.firstPlannerVisit(ctx, m.ID); err != nil || first {
		return 0, err
	}
	since, err := s.lastSeen(ctx, m.ID)
	if err != nil {
		return 0, err
	}
	var n int
	err = s.DB.QueryRowContext(ctx, `SELECT count(*) FROM planner_changes c JOIN members mb ON mb.id = c.member_id
		WHERE c.workspace_id = ? AND coalesce(c.by_member, c.member_id) != ? AND c.at > ? AND mb.removed_at IS NULL`, m.Workspace.ID, m.ID, since).Scan(&n)
	return n, err
}

// AskDays: how far ahead "needs my answer" looks, from today.
const AskDays = 30

// AskWindow: the days "needs my answer" covers, today (YYYY-MM-DD) through
// AskDays later.
func AskWindow(today string) (from, to string, err error) {
	d, err := time.Parse("2006-01-02", today)
	if err != nil {
		return "", "", err
	}
	return today, d.AddDate(0, 0, AskDays).Format("2006-01-02"), nil
}

// askOpen is the one rule for "needs my answer" (UX §4ad, *Kom je?*): a
// rehearsal or gig e (any state but geschrapt) in AskWindow, for whose day
// part the member has no answer yet. The bar badge (OpenAsks), Straks
// (MyEvent.Waits) and Begin hier (BeginFacts.Ask) all use it; the answer
// itself is given on the day sheet only. Who is asked follows askedRule
// (G26 Q4, S93): a lid, an invaller only for their own dates, never a
// coach. A band's only lid is never asked (E95): she is the band, and the
// date counts as covered unless she answers otherwise herself (quorum.ts);
// a hired invaller still is. Once a date has begun (its start, or its day
// part's: EventStart, on this server's clock) nothing asks about it any
// more (S63); the day sheet still takes an answer.
// Parameters: askArgs (from, to and the clock), member id.
var askOpen = `e.state != 'geschrapt' AND e.day BETWEEN ? AND ?
		AND NOT (e.day = ? AND ? >= ` + eventStartSQL + `)
		AND EXISTS (SELECT 1 FROM members am WHERE am.id = ? AND am.workspace_id = e.workspace_id AND am.removed_at IS NULL AND ` + askedOf("am") + `
			AND NOT EXISTS (SELECT 1 FROM availability a WHERE a.member_id = am.id AND a.day = e.day AND a.part = e.part)
			AND NOT (am.tier = 'lid' AND NOT EXISTS (SELECT 1 FROM members so
				WHERE so.workspace_id = am.workspace_id AND so.id <> am.id AND so.removed_at IS NULL AND so.tier = 'lid')))`

// eventStartSQL is EventStart's clock time of event e in SQL: its own start,
// or its day part's usual one (partStart).
const eventStartSQL = `coalesce(nullif(e.start, ''), CASE e.part WHEN 'middag' THEN '14:00' WHEN 'avond' THEN '20:00' END, '99:99')`

// askArgs: askOpen's first parameters, the window from..to (the caller's
// today) and this server's clock (the day and HH:MM a date of today counts
// as begun by).
func (s *Store) askArgs(from, to string) []any {
	now := s.clockNow()
	return []any{from, to, now.Format(time.DateOnly), now.Format("15:04")}
}

// clockNow is the store's time (Store.Now; tests move it).
func (s *Store) clockNow() time.Time {
	if s.Now != nil {
		return s.Now()
	}
	return time.Now()
}

// OpenAsk is one day part that needs the member's answer: the first event of
// that day part (by start), for the line "Nog jouw antwoord" and Volgende.
type OpenAsk struct {
	Event int64  `json:"event"`
	Day   string `json:"day"`
	Part  string `json:"part"`
	Kind  string `json:"kind"`
	State string `json:"state"`
	Start string `json:"start,omitempty"`
}

// OpenAsks lists the day parts that need m's answer (askOpen), soonest
// first: what the planner needs from them (the bar badge counts them).
// Changes by others are history, not a to-do, and never count here.
func (s *Store) OpenAsks(ctx context.Context, m Member, today string) ([]OpenAsk, error) {
	from, to, err := AskWindow(today)
	if err != nil {
		return nil, err
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT e.id, e.day, e.part, e.kind, e.state, coalesce(e.start, '') FROM events e
		WHERE e.workspace_id = ? AND `+askOpen+`
		ORDER BY e.day, CASE e.part WHEN 'ochtend' THEN 0 WHEN 'middag' THEN 1 ELSE 2 END, e.start, e.id`,
		append(append([]any{m.Workspace.ID}, s.askArgs(from, to)...), m.ID)...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []OpenAsk{}
	seen := map[string]bool{}
	for rows.Next() {
		var a OpenAsk
		if err := rows.Scan(&a.Event, &a.Day, &a.Part, &a.Kind, &a.State, &a.Start); err != nil {
			return nil, err
		}
		if k := a.Day + " " + a.Part; !seen[k] {
			seen[k] = true
			out = append(out, a)
		}
	}
	return out, rows.Err()
}

// UnseenGigs: Unseen for aanhang, who see only confirmed gigs change.
func (s *Store) UnseenGigs(ctx context.Context, m Member) (int, error) {
	since, err := s.lastSeen(ctx, m.ID)
	if err != nil {
		return 0, err
	}
	var n int
	err = s.DB.QueryRowContext(ctx, `SELECT count(*) FROM planner_changes c JOIN members mb ON mb.id = c.member_id
		WHERE c.workspace_id = ? AND c.member_id != ? AND c.at > ? AND mb.removed_at IS NULL AND c.event_kind = 'optreden'
		AND EXISTS (SELECT 1 FROM events e WHERE e.workspace_id = c.workspace_id AND e.day = c.day AND e.part = c.part AND e.kind = 'optreden' AND e.state = 'bevestigd')`, m.Workspace.ID, m.ID, since).Scan(&n)
	return n, err
}

type execer interface {
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
}

// logChange records a change; for answers only the latest per member/day/part is kept.
func logChange(ctx context.Context, db execer, m Member, day, part, what, eventKind string) error {
	return logChangeBy(ctx, db, m, day, part, what, eventKind, 0)
}

// logChangeBy: by, when not 0, recorded m's answer for them (via {naam}).
func logChangeBy(ctx context.Context, db execer, m Member, day, part, what, eventKind string, by int64) error {
	if eventKind == "" {
		if _, err := db.ExecContext(ctx, `DELETE FROM planner_changes WHERE member_id = ? AND day = ? AND part = ? AND event_kind IS NULL`, m.ID, day, part); err != nil {
			return err
		}
	}
	t := nowMS()
	if _, err := db.ExecContext(ctx, `INSERT INTO planner_changes(workspace_id, member_id, day, part, what, event_kind, at, by_member) VALUES (?,?,?,?,?,?,?,?)`,
		m.Workspace.ID, m.ID, day, part, what, nullable(eventKind), t, nullable(by)); err != nil {
		return err
	}
	_, err := db.ExecContext(ctx, `DELETE FROM planner_changes WHERE workspace_id = ? AND at < ?`, m.Workspace.ID, t-keepChanges.Milliseconds())
	return err
}

// ConfirmAvailability re-confirms the member's answers from today on (in one
// month "YYYY-MM" if given) without counting as a change for others. Confirming
// everything is remembered, to show when it was done last.
func (s *Store) ConfirmAvailability(ctx context.Context, m Member, today, month string) (int64, error) {
	t := now()
	if month == "" {
		if _, err := s.DB.ExecContext(ctx, `UPDATE weekly_answers SET updated_at=? WHERE member_id=?`, t, m.ID); err != nil {
			return 0, err
		}
		if _, err := s.DB.ExecContext(ctx, `UPDATE members SET planner_confirmed_at = ? WHERE id = ?`, t, m.ID); err != nil {
			return 0, err
		}
	}
	// Confirming makes an answer a bandmate gave for them their own (E12).
	q := `UPDATE availability SET confirmed_at = ?, answered_by = NULL WHERE member_id = ? AND day >= ?`
	args := []any{t, m.ID, today}
	if month != "" {
		q += ` AND substr(day, 1, 7) = ?`
		args = append(args, month)
	}
	res, err := s.DB.ExecContext(ctx, q, args...)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

// SetAvailability stores a member's answer; answer "" clears it. Giving the
// same answer again only re-confirms it.
func (s *Store) SetAvailability(ctx context.Context, m Member, day, part, answer string) error {
	return s.tx(ctx, func(tx *sql.Tx) error { return setOwnAnswer(ctx, tx, m, day, part, answer) })
}

// setOwnAnswer is SetAvailability inside a caller's transaction, so a write
// that also gives the member's answer (Ik neem over) commits both or neither.
func setOwnAnswer(ctx context.Context, tx *sql.Tx, m Member, day, part, answer string) error {
	// Acquire the writer before reading the previous answer. Otherwise a
	// concurrent job commit invalidates the snapshot before we can save.
	if _, err := tx.ExecContext(ctx, `UPDATE availability SET answer=answer WHERE 0`); err != nil {
		return err
	}
	var old string
	var via int64
	err := tx.QueryRowContext(ctx, `SELECT answer, coalesce(answered_by, 0) FROM availability WHERE member_id = ? AND day = ? AND part = ?`, m.ID, day, part).Scan(&old, &via)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	t := now()
	switch {
	case old == answer && answer != "":
		// Giving the same answer again is still a hand answer: it overrides
		// an automatic one that came after it.
		// It also makes an answer a bandmate gave for them their own (Klopt).
		if _, err := tx.ExecContext(ctx, `UPDATE availability SET confirmed_at = ?, set_ms = ?, answered_by = NULL WHERE member_id = ? AND day = ? AND part = ?`, t, nowMS(), m.ID, day, part); err != nil {
			return err
		}
		if via != 0 {
			// The trail no longer says "via": the member answered themselves.
			return logChange(ctx, tx, m, day, part, answer, "")
		}
		return nil
	case old == answer:
		return nil // nothing to clear
	}
	return writeAvailability(ctx, tx, m, Availability{Day: day, Part: part, Answer: answer, Updated: t, Confirmed: t, setMS: nowMS()})
}

func writeAvailability(ctx context.Context, tx *sql.Tx, m Member, a Availability) error {
	day, part, answer := a.Day, a.Part, a.Answer
	var err error
	switch {
	case answer == "":
		_, err = tx.ExecContext(ctx, `DELETE FROM availability WHERE member_id = ? AND day = ? AND part = ?`, m.ID, day, part)
	default:
		_, err = tx.ExecContext(ctx, `INSERT INTO availability(workspace_id, member_id, day, part, answer, updated_at, confirmed_at, set_ms, answered_by) VALUES (?,?,?,?,?,?,?,?,?)
		ON CONFLICT(member_id, day, part) DO UPDATE SET answer = excluded.answer, updated_at = excluded.updated_at, confirmed_at = excluded.confirmed_at, set_ms = excluded.set_ms, weekly=0, answered_by = excluded.answered_by`,
			m.Workspace.ID, m.ID, day, part, answer, a.Updated, a.Confirmed, a.setMS, nullable(a.By))
	}
	if err != nil {
		return err
	}
	what := answer
	if what == "" {
		what = "gewist"
		if _, err = tx.ExecContext(ctx, applyWeekly+` AND day=? ON CONFLICT DO NOTHING`, m.ID, part, day); err != nil {
			return err
		}
	}
	return logChangeBy(ctx, tx, m, day, part, what, "", a.By)
}

func (s *Store) replaceRoles(ctx context.Context, del, ins string, key int64, roles []string) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, del, key); err != nil {
		return err
	}
	for _, r := range roles {
		if _, err := tx.ExecContext(ctx, ins, key, r); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// SetRequiredRoles: the former Vereist, now a standing line-up of these
// parts with their usual players (none: back to the automatic line-up).
func (s *Store) SetRequiredRoles(ctx context.Context, ws int64, roles []string) error {
	slots, err := s.LineupFromRoles(ctx, ws, roles)
	if err != nil {
		return err
	}
	return s.SetBandLineup(ctx, ws, slots)
}

// ---------- events ----------

func (s *Store) events(ctx context.Context, where string, args ...any) ([]Event, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT e.id, e.day, e.part, e.kind, coalesce(e.start, ''), e.place, e.note,
		coalesce(e.setlist_id, 0), coalesce(l.name, ''), coalesce(c.display_name, ''), coalesce(e.created_by, 0), e.rev, e.updated_at, e.state, e.state_at, e.details,
		coalesce(a.request_id,0),
        CASE WHEN r.purged_at IS NOT NULL THEN 'verlopen' WHEN r.deleted_at IS NOT NULL THEN 'verwijderd'
             WHEN a.role='gekozen' AND r.proposal_at IS NOT NULL THEN 'kaart'
             WHEN a.event_id IS NULL AND e.kind='optreden' AND e.state!='geschrapt' THEN 'direct'
             WHEN a.role='reserve' THEN 'reserve' WHEN a.answer='interesse' AND r.cancelled_at IS NULL THEN 'wacht' ELSE '' END,
        CASE WHEN a.role='gekozen' THEN r.card_rev
             WHEN a.event_id IS NULL AND e.kind='optreden' THEN coalesce((SELECT max(d.rev) FROM direct_agreements d WHERE d.event_id=e.id AND d.workspace_id=e.workspace_id),0)
             ELSE 0 END,
        coalesce((SELECT l.set_end FROM evening_lines l WHERE a.role='gekozen' AND l.request_id=a.request_id
          AND l.workspace_id=e.workspace_id AND l.party='band' AND l.cancelled_at IS NULL LIMIT 1),''),
         coalesce(sb.display_name, ''),coalesce((SELECT hub_kind FROM social_events WHERE event_id=e.id),''),
        coalesce((SELECT s.id FROM event_series s WHERE s.id=e.series_id AND s.cadence='weekly' AND s.workspace_id=e.workspace_id),0),
        CASE WHEN r.mode='programma' THEN coalesce(nullif(r.title,''),r.town,'') ELSE '' END
        FROM events e LEFT JOIN setlists l ON l.id = e.setlist_id AND l.workspace_id = e.workspace_id
		LEFT JOIN evening_asks a ON a.event_id=e.id AND a.workspace_id=e.workspace_id
        LEFT JOIN evening_requests r ON r.id=a.request_id
        LEFT JOIN members c ON c.id = e.created_by LEFT JOIN members sb ON sb.id = e.state_by
		WHERE `+where+` ORDER BY e.day, e.part = 'avond', coalesce(e.start, ''), e.id`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Event{}
	for rows.Next() {
		var e Event
		var details, setEnd string
		if err := rows.Scan(&e.ID, &e.Day, &e.Part, &e.Kind, &e.Start, &e.Place, &e.Note, &e.Setlist, &e.SetlistName, &e.CreatedBy, &e.Creator, &e.Rev, &e.UpdatedAt, &e.State, &e.StateAt, &details, &e.Mediated, &e.Agreement, &e.AgreementRev, &setEnd, &e.StateBy, &e.SceneKind, &e.WeeklySeries, &e.Programme); err != nil {
			return nil, err
		}
		e.Details = parseDetails(details)
		if setEnd != "" {
			if e.Details == nil {
				e.Details = &GigDetails{}
			}
			e.Details.SetEnd = setEnd
		}
		out = append(out, e)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows.Close()
	s.billRefs(ctx, out)
	return out, nil
}

func (s *Store) Event(ctx context.Context, ws, id int64) (Event, error) {
	es, err := s.events(ctx, `e.workspace_id = ? AND e.id = ?`, ws, id)
	if err != nil {
		return Event{}, err
	}
	if len(es) == 0 {
		return Event{}, ErrNotFound
	}
	return es[0], nil
}

// AllEvents lists a band's events from a day on (the calendar feed).
func (s *Store) AllEvents(ctx context.Context, ws int64, from string) ([]Event, error) {
	return s.events(ctx, `e.workspace_id = ? AND e.day >= ?`, ws, from)
}

func nullable[T comparable](v T) any {
	var zero T
	if v == zero {
		return nil
	}
	return v
}

// checkSetlist: a linked setlist must belong to the same band.
func (s *Store) checkSetlist(ctx context.Context, ws, id int64) error {
	if id == 0 {
		return nil
	}
	var ok bool
	if err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM setlists WHERE id = ? AND workspace_id = ?)`, id, ws).Scan(&ok); err != nil {
		return err
	}
	if !ok {
		return ErrNotFound
	}
	return nil
}

func (s *Store) CreateEvent(ctx context.Context, m Member, e Event) (Event, error) {
	if err := s.checkSetlist(ctx, m.Workspace.ID, e.Setlist); err != nil {
		return Event{}, err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return Event{}, err
	}
	defer tx.Rollback()
	asked := e.Setlist
	if e.Setlist, err = ownSet(ctx, tx, m.Workspace.ID, 0, e.Setlist); err != nil {
		return Event{}, err
	}
	id, err := insertEvent(ctx, tx, m, e)
	if err != nil {
		return Event{}, err
	}
	if err := tx.Commit(); err != nil {
		return Event{}, err
	}
	// A losse opname of that day may now have its afspraak (S96 Q1).
	if err := s.JoinDayNights(ctx, m.Workspace.ID, e.Day, m.ID); err != nil {
		return Event{}, err
	}
	out, err := s.Event(ctx, m.Workspace.ID, id)
	if err == nil && out.Setlist != asked {
		out.SetCopied = asked
	}
	return out, err
}

// insertEvent also participates in the atomic conversion of a loose session.
func insertEvent(ctx context.Context, db execer, m Member, e Event) (int64, error) {
	if e.State == "" {
		e.State = "bevestigd"
	}
	if !ValidState(e.State) || e.State == "geschrapt" {
		return 0, ErrConflict
	}
	t := now()
	res, err := db.ExecContext(ctx, `INSERT INTO events(workspace_id, day, part, kind, start, place, note, setlist_id, created_by, updated_by, created_at, updated_at, state, state_at, details, state_by)
		VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, m.Workspace.ID, e.Day, e.Part, e.Kind, nullable(e.Start), e.Place, e.Note, nullable(e.Setlist), m.ID, m.ID, t, t, e.State, nowMS(), detailsJSON(e.Details), m.ID)
	if err != nil {
		return 0, err
	}
	id, err := res.LastInsertId()
	if err != nil {
		return 0, err
	}
	what := map[string]string{"voorstel": "voorgesteld", "optie": "optie", "bevestigd": "gepland"}[e.State]
	return id, logChange(ctx, db, m, e.Day, e.Part, what, e.Kind)
}

// UpdateEvent saves only on the current rev; otherwise ErrStale with the current event.
func (s *Store) UpdateEvent(ctx context.Context, m Member, baseRev int64, e Event) (Event, error) {
	if err := s.checkSetlist(ctx, m.Workspace.ID, e.Setlist); err != nil {
		return Event{}, err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return Event{}, err
	}
	defer tx.Rollback()
	var old Night
	if err := tx.QueryRowContext(ctx, `SELECT day, part FROM events WHERE workspace_id=? AND id=?`, m.Workspace.ID, e.ID).Scan(&old.Day, &old.Part); err != nil && !errors.Is(err, sql.ErrNoRows) {
		return Event{}, err
	}
	asked := e.Setlist
	if e.Setlist, err = ownSet(ctx, tx, m.Workspace.ID, e.ID, e.Setlist); err != nil {
		return Event{}, err
	}
	// Moving to another day part (or changing what it is) counts as a new
	// booking for the automatic answers in the members' other bands.
	res, err := tx.ExecContext(ctx, `UPDATE events SET state_at = CASE WHEN day != ?1 OR part != ?2 OR kind != ?3 THEN ?12 ELSE state_at END,
		day = ?1, part = ?2, kind = ?3, start = ?4, place = ?5, note = ?6, setlist_id = ?7,
		details = CASE WHEN ?14 IS NULL THEN details
            WHEN json_type(details,'$.announcement')='object' THEN json_set(?14,'$.announcement',json_extract(details,'$.announcement'))
            ELSE ?14 END,
		updated_by = ?8, rev = rev + 1, updated_at = ?9 WHERE workspace_id = ?10 AND id = ?11 AND rev = ?13`,
		e.Day, e.Part, e.Kind, nullable(e.Start), e.Place, e.Note, nullable(e.Setlist), m.ID, now(), m.Workspace.ID, e.ID, nowMS(), baseRev, detailsArg(e.Details))
	if err != nil {
		return Event{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		// Stale: nothing of this save stays, not even a copy of the set.
		tx.Rollback()
		cur, err := s.Event(ctx, m.Workspace.ID, e.ID)
		if err != nil {
			return Event{}, err
		}
		return cur, ErrStale
	}
	// Moving an afspraak takes its evening along (S96 M2): its takes,
	// photos, kladblok and notes stay on its page.
	if n, _ := res.RowsAffected(); n > 0 && (old.Day != e.Day || old.Part != e.Part) {
		old.Event = e.ID
		if err := carryEventNight(ctx, tx, m, e.ID, old, Night{Day: e.Day, Part: e.Part, Event: e.ID}); err != nil {
			return Event{}, err
		}
	}
	if err := tx.Commit(); err != nil {
		return Event{}, err
	}
	cur, err := s.Event(ctx, m.Workspace.ID, e.ID)
	if err != nil {
		return Event{}, err
	}
	if cur.Setlist != asked {
		cur.SetCopied = asked
	}
	if err := checkGigSupport(ctx, s.DB, m.Workspace.ID, e.ID, s.clock()); err != nil {
		return cur, err
	}
	s.billAfterEventChange(ctx, m, e.ID)
	// Moved to another day part: a losse opname there may now have its afspraak (S96 Q1).
	if old.Day != e.Day || old.Part != e.Part {
		if err := s.JoinDayNights(ctx, m.Workspace.ID, e.Day, m.ID); err != nil {
			return cur, err
		}
	}
	return cur, logChange(ctx, s.DB, m, e.Day, e.Part, "gewijzigd", e.Kind)
}

// SetEventState moves an event to another state on the current rev: ErrStale
// (with the current event) when someone saved in between, ErrConflict when
// the move is not allowed from the current state.
func (s *Store) SetEventState(ctx context.Context, m Member, id, baseRev int64, state string) (Event, error) {
	cur, err := s.Event(ctx, m.Workspace.ID, id)
	if err != nil {
		return Event{}, err
	}
	if cur.Rev != baseRev {
		return cur, ErrStale
	}
	if !CanMove(cur.State, state) {
		return cur, ErrConflict
	}
	res, err := s.DB.ExecContext(ctx, `UPDATE events SET state = ?, state_at = ?, updated_by = ?, state_by = ?3, rev = rev + 1, updated_at = ?
		WHERE workspace_id = ? AND id = ? AND rev = ? AND state = ?`, state, nowMS(), m.ID, now(), m.Workspace.ID, id, baseRev, cur.State)
	if err != nil {
		return Event{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		cur, _ = s.Event(ctx, m.Workspace.ID, id)
		return cur, ErrStale
	}
	if err := checkGigSupport(ctx, s.DB, m.Workspace.ID, id, s.clock()); err != nil {
		return cur, err
	}
	s.billAfterEventChange(ctx, m, id)
	if state == "bevestigd" {
		if err := s.JoinDayNights(ctx, m.Workspace.ID, cur.Day, m.ID); err != nil {
			return Event{}, err
		}
	}
	what := state
	switch {
	case cur.State == "optie" && state == "voorstel":
		what = "vrijgegeven"
	case cur.State == "geschrapt":
		what = "teruggehaald"
	case state == "voorstel":
		what = "voorgesteld"
	}
	if err := logChange(ctx, s.DB, m, cur.Day, cur.Part, what, cur.Kind); err != nil {
		return Event{}, err
	}
	return s.Event(ctx, m.Workspace.ID, id)
}

// LinkedBands lists the other bands that share an active person with band
// ws: whose automatic answers change when ws's bookings do.
func (s *Store) LinkedBands(ctx context.Context, ws int64) ([]int64, error) {
	return s.cells().linkedBands(ctx, ws)
}

func (s localCells) linkedBands(ctx context.Context, ws int64) ([]int64, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT DISTINCT o.workspace_id FROM members m
		JOIN members o ON o.account_id = m.account_id AND o.workspace_id != m.workspace_id AND o.removed_at IS NULL AND o.tier IN ('lid', 'invaller')
		WHERE m.workspace_id = ? AND m.removed_at IS NULL AND m.account_id IS NOT NULL ORDER BY 1`, ws)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}

// A booking stripped of event details before it can cross bands. Since
// and Answer let the receiving planner apply its own override rules. Named:
// the musician lets their other bands see this band's name (members.
// busy_named, band leader's decision of 20 Dec 2026); otherwise the other
// band sees only "bezet" (withAuto strips the band).
type busyDay struct {
	Busy
	Member, Since     int64
	Day, Part, Answer string
	Named             bool
}

func (s localCells) busyDays(ctx context.Context, ws int64, from, to string) ([]busyDay, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT m.id, e.day, e.part, e.kind, e.state, e.state_at, w.id, w.name, o.busy_named
		FROM members m
		JOIN members o ON o.account_id = m.account_id AND o.workspace_id != m.workspace_id AND o.removed_at IS NULL AND o.tier IN ('lid', 'invaller')
		JOIN events e ON e.workspace_id = o.workspace_id AND e.state IN ('optie', 'bevestigd') AND e.day BETWEEN ? AND ?
		JOIN workspaces w ON w.id = e.workspace_id
		WHERE m.workspace_id = ? AND m.removed_at IS NULL AND m.account_id IS NOT NULL
		  -- Only a date of the other band that asks them (askedRule, S93): a
		  -- coach or an invaller not booked for it is not held by it.
		  AND `+askedOf("o")+`
		  -- One shared evening of both bands (doublebill.go): playing in both is not busy.
		  AND NOT EXISTS (SELECT 1 FROM double_bills s WHERE s.cancelled_at IS NULL AND s.guest_cancelled_at IS NULL
		    AND ((s.host_event = e.id AND s.guest_ws = m.workspace_id) OR (s.guest_event = e.id AND s.host_ws = m.workspace_id)))
		ORDER BY e.day, e.part, m.id, w.name COLLATE NOCASE, w.id`, from, to, ws)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []busyDay
	var bands []int64
	seen := map[int64]bool{}
	for rows.Next() {
		var d busyDay
		var kind string
		if err := rows.Scan(&d.Member, &d.Day, &d.Part, &kind, &d.State, &d.Since, &d.Band, &d.Name, &d.Named); err != nil {
			return nil, err
		}
		d.Answer = autoAnswer(kind, d.State)
		out = append(out, d)
		if !seen[d.Band] {
			bands = append(bands, d.Band)
			seen[d.Band] = true
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	// The global badge directory can answer the whole range in one query.
	badges := s.BadgesOf(ctx, bands...)
	for i := range out {
		out[i].Badges = badges[out[i].Band]
	}
	return out, nil
}

// withAuto merges the automatic answers into band ws's hand answers: for
// each member, the strongest booking in their other bands on a day part
// (kan niet over misschien). A hand answer given after that booking wins
// (an override); an older one is hidden behind the automatic answer.
// Nothing is stored, so releasing or cancelling a booking lifts it at once.
//
// Who sees which band (band leader, 20 Dec 2026): the viewer sees the names
// of their own other bands; for anyone else a booking shows only "bezet"
// (no band id, name or badges) unless that musician switched on showing
// this band's name (Ik → Instellingen → Privacy). Hidden bookings fold into
// one "bezet".
func (s *Store) withAuto(ctx context.Context, ws, viewer int64, from, to string, hand []Availability, nowMs int64) ([]Availability, error) {
	days, err := s.cells().busyDays(ctx, ws, from, to)
	if err != nil {
		return nil, err
	}
	for i := range days {
		if days[i].Member != viewer && !days[i].Named {
			days[i].Busy = Busy{State: days[i].State}
		}
	}
	type slot struct {
		member    int64
		day, part string
	}
	type auto struct {
		answer string
		since  int64
		busy   []Busy
	}
	strength := map[string]int{"misschien": 1, "niet": 2}
	autos := map[slot]*auto{}
	var order []slot
	for _, d := range days {
		k := slot{d.Member, d.Day, d.Part}
		ans, at := d.Answer, d.Since
		a := autos[k]
		if a == nil {
			a = &auto{}
			autos[k] = a
			order = append(order, k)
		}
		switch {
		case strength[ans] > strength[a.answer]:
			a.answer, a.since = ans, at
		case ans == a.answer:
			a.since = max(a.since, at)
		}
		seen := false
		for i, b := range a.busy {
			if b.Band == d.Band {
				seen = true
				if d.State == "bevestigd" {
					a.busy[i].State = d.State
				}
			}
		}
		if !seen {
			a.busy = append(a.busy, d.Busy)
		}
	}
	if len(autos) == 0 {
		return hand, nil
	}
	out := make([]Availability, 0, len(hand)+len(autos))
	for _, h := range hand {
		k := slot{h.Member, h.Day, h.Part}
		a := autos[k]
		switch {
		case a == nil:
			out = append(out, h)
		case h.setMS >= a.since:
			h.Override, h.Busy = true, a.busy
			out = append(out, h)
			delete(autos, k)
		default:
			out = append(out, Availability{Member: h.Member, Day: h.Day, Part: h.Part, Answer: a.answer, Updated: a.since / 1000,
				Confirmed: nowMs / 1000, Auto: true, Weekly: h.Weekly, Exception: h.Exception || h.Weekly && h.Answer != a.answer, Hand: h.Answer, Busy: a.busy})
			delete(autos, k)
		}
	}
	for _, k := range order {
		if a := autos[k]; a != nil {
			out = append(out, Availability{Member: k.member, Day: k.day, Part: k.part, Answer: a.answer, Updated: a.since / 1000,
				Confirmed: nowMs / 1000, Auto: true, Busy: a.busy})
		}
	}
	sort.SliceStable(out, func(i, j int) bool {
		x, y := out[i], out[j]
		if x.Day != y.Day {
			return x.Day < y.Day
		}
		if x.Part != y.Part {
			return x.Part < y.Part
		}
		return x.Member < y.Member
	})
	return out, nil
}

func (s *Store) DeleteEvent(ctx context.Context, m Member, id, rev int64) error {
	var day, part, kind string
	var support int64
	err := s.DB.QueryRowContext(ctx, `DELETE FROM events WHERE workspace_id = ? AND id = ? AND rev = ? RETURNING day, part, kind,coalesce(json_extract(details,'$.announcement.support'),0)`, m.Workspace.ID, id, rev).Scan(&day, &part, &kind, &support)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrStale
	}
	if err != nil {
		return err
	}
	if err := closeSupport(ctx, s.DB, m.Workspace.ID, support, s.clock()); err != nil {
		return err
	}
	return logChange(ctx, s.DB, m, day, part, "geschrapt", kind)
}

// ---------- calendar feed ----------

// NewFeed replaces the band's calendar feed token: old subscription URLs stop working.
func (s *Store) NewFeed(ctx context.Context, m Member) (string, error) {
	tok, h := NewToken()
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `DELETE FROM calendar_feeds WHERE workspace_id = ?`, m.Workspace.ID); err != nil {
		return "", err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO calendar_feeds(token_hash, workspace_id, created_by) VALUES (?,?,?)`, h, m.Workspace.ID, m.ID); err != nil {
		return "", err
	}
	return tok, tx.Commit()
}

func (s *Store) RevokeFeed(ctx context.Context, ws int64) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM calendar_feeds WHERE workspace_id = ?`, ws)
	return err
}

// Feed resolves a calendar token to its band.
func (s *Store) Feed(ctx context.Context, token string) (Workspace, error) {
	var w Workspace
	err := s.DB.QueryRowContext(ctx, `SELECT w.id, w.name, coalesce(w.slug, '') FROM calendar_feeds f JOIN workspaces w ON w.id = f.workspace_id WHERE f.token_hash = ?`,
		HashToken(token)).Scan(&w.ID, &w.Name, &w.Slug)
	if errors.Is(err, sql.ErrNoRows) {
		return w, ErrNotFound
	}
	return w, err
}

// ---------- merging duplicate members ----------

// MergeMember folds member `from` into member `into` (same band, both active):
// devices, availability (into's answer wins), roles (union), the avatar (if
// `into` has none) and authorship move over, then `from` is deleted.
func (s *Store) MergeMember(ctx context.Context, ws, from, into int64, proof, targetSession string) error {
	if from == into {
		return ErrConflict
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	// Take the write lock and verify both sessions before touching either identity.
	err = affected(tx.ExecContext(ctx, `UPDATE sessions SET merge_hash=NULL WHERE account_id=(SELECT account_id FROM members WHERE id=?)
 AND merge_hash=? AND merge_into=? AND merge_until>unixepoch()
 AND EXISTS(SELECT 1 FROM sessions WHERE token_hash=? AND account_id=(SELECT account_id FROM members WHERE id=?))
 AND (SELECT count(*) FROM members WHERE id IN (?,?) AND workspace_id=? AND removed_at IS NULL)=2`,
		from, HashToken(proof), into, HashToken(targetSession), into, from, into, ws))
	if err != nil {
		return err
	}
	if err := mergeMemberTx(ctx, tx, from, into); err != nil {
		return err
	}
	// Only the band seat merges (band leader, 20 Dec 2026): lids never move
	// an account. The other account stays its owner's, with its card,
	// recordings, gesprekken and logins, also when it is left without a band.
	return tx.Commit()
}

// mergeMemberTx moves everything of member from (same band) to member into
// and deletes from. The accounts stay (linkTx folds a whole account only
// with the person's own proof or the admin's CLI).
func mergeMemberTx(ctx context.Context, tx *sql.Tx, from, into int64) error {
	for _, q := range []string{
		// Deletion cascades to source sessions and pairing links. Never transfer logins.
		`UPDATE invites SET created_by = ?2 WHERE created_by = ?1`,
		`UPDATE revisions SET author_id = ?2 WHERE author_id = ?1`,
		`UPDATE share_links SET created_by = ?2 WHERE created_by = ?1`,

		`UPDATE events SET created_by = ?2 WHERE created_by = ?1`,
		`UPDATE events SET updated_by = ?2 WHERE updated_by = ?1`,
		`UPDATE calendar_feeds SET created_by = ?2 WHERE created_by = ?1`,
		`INSERT OR IGNORE INTO weekly_answers(workspace_id,member_id,weekday,part,answer,updated_at)
        SELECT workspace_id,?2,weekday,part,answer,updated_at FROM weekly_answers WHERE member_id=?1`,
		`INSERT OR IGNORE INTO availability(workspace_id, member_id, day, part, answer, updated_at, confirmed_at, set_ms, weekly, answered_by)
            SELECT workspace_id, ?2, day, part, answer, updated_at, confirmed_at, set_ms, weekly, answered_by FROM availability WHERE member_id = ?1`,
		// An answer one of the two gave for the other is now the member's own.
		`UPDATE availability SET answered_by = ?2 WHERE answered_by = ?1`,
		`UPDATE availability SET answered_by = NULL WHERE member_id = ?2 AND answered_by = ?2`,
		`UPDATE planner_changes SET member_id = ?2 WHERE member_id = ?1`,
		`UPDATE planner_changes SET by_member = ?2 WHERE by_member = ?1`,
		`UPDATE planner_changes SET by_member = NULL WHERE member_id = ?2 AND by_member = ?2`,
		// Practice: drill scores and the work list move over; an open item
		// the remaining member already has open is dropped.
		`UPDATE practice_log SET member_id = ?2 WHERE member_id = ?1`,
		// Personal song views (Bekijken): the remaining member's own win.
		`INSERT OR IGNORE INTO song_views(member_id, song_id, semis, capo, updated_at)
			SELECT ?2, song_id, semis, capo, updated_at FROM song_views WHERE member_id = ?1`,
		// Own keys sounds (W80): the remaining member's own win.
		`INSERT OR IGNORE INTO own_sounds(member_id, song_id, cue, patch, updated_at)
			SELECT ?2, song_id, cue, patch, updated_at FROM own_sounds WHERE member_id = ?1`,
		// PDF reading views (M29): the remaining member's own win.
		`INSERT OR IGNORE INTO song_readings(member_id, song_id, file_id, updated_at)
			SELECT ?2, song_id, file_id, updated_at FROM song_readings WHERE member_id = ?1`,
		`INSERT OR IGNORE INTO own_sound_words(member_id, cue, patch, updated_at)
			SELECT ?2, cue, patch, updated_at FROM own_sound_words WHERE member_id = ?1`,
		// Personal collecties belong to the account (moved below when it goes).
		`UPDATE voicing_sheets SET owner_id = ?2 WHERE owner_id = ?1`,
		`DELETE FROM work_items WHERE member_id = ?1 AND done_at IS NULL AND EXISTS (SELECT 1 FROM work_items o
			WHERE o.member_id = ?2 AND o.done_at IS NULL AND o.song_id IS work_items.song_id AND o.sheet_id IS work_items.sheet_id
              AND (o.sheet_id IS NOT NULL OR o.song_id IS NOT NULL) AND o.section = work_items.section
              AND o.part_key=work_items.part_key AND o.shapes=work_items.shapes AND (o.shapes!='' OR o.change=work_items.change)
              AND o.take_id IS work_items.take_id AND coalesce(o.take_start,0)=coalesce(work_items.take_start,0))`,
		`UPDATE work_items SET member_id = ?2 WHERE member_id = ?1`,
		`INSERT OR IGNORE INTO member_roles(member_id, role, usual) SELECT ?2, role, usual FROM member_roles WHERE member_id = ?1`,
		// A fresh version, so no cached URL of into's earlier avatar shows this one.
		`INSERT OR IGNORE INTO member_avatars(member_id, mime, bytes, updated_at)
			SELECT ?2, mime, bytes, max(updated_at, CAST(unixepoch('subsec') * 1000 AS INTEGER)) FROM member_avatars WHERE member_id = ?1`,
		`UPDATE members SET planner_confirmed_at = (SELECT max(coalesce(planner_confirmed_at, 0)) FROM members WHERE id IN (?1, ?2)) WHERE id = ?2`,
		// Ink: the merged member's layer joins the other one (strokes combined).
		`UPDATE ink SET strokes = (SELECT json_group_array(json(value)) FROM (SELECT value FROM json_each(ink.strokes)
			UNION ALL SELECT j.value FROM ink f, json_each(f.strokes) j WHERE f.song_id = ink.song_id AND f.layer = ?1)), rev = rev + 1
			WHERE layer = ?2 AND song_id IN (SELECT song_id FROM ink WHERE layer = ?1)`,
		`UPDATE OR IGNORE ink SET layer = ?2 WHERE layer = ?1`,
		`DELETE FROM ink WHERE layer = ?1`,
		`UPDATE ink SET updated_by = ?2 WHERE updated_by = ?1`,
		// The band layer's drawers and its history (S59, inkerased.go).
		`UPDATE ink SET strokes = (SELECT json_group_array(CASE WHEN json_extract(value, '$.a') = ?1 THEN json_set(value, '$.a', ?2) ELSE json(value) END)
			FROM json_each(ink.strokes)) WHERE layer = 0 AND instr(strokes, '"a":') > 0`,
		`UPDATE ink_erased SET author = ?2 WHERE author = ?1`,
		`UPDATE ink_erased SET erased_by = ?2 WHERE erased_by = ?1`,
		// Own private ink and own kanttekeningen (ownnotes.go) stay the person's.
		`UPDATE ink_private SET strokes = (SELECT json_group_array(json(value)) FROM (SELECT value FROM json_each(ink_private.strokes)
			UNION ALL SELECT j.value FROM ink_private f, json_each(f.strokes) j WHERE f.song_id = ink_private.song_id AND f.member_id = ?1)), rev = rev + 1
			WHERE member_id = ?2 AND song_id IN (SELECT song_id FROM ink_private WHERE member_id = ?1)`,
		`UPDATE OR IGNORE ink_private SET member_id = ?2 WHERE member_id = ?1`,
		`DELETE FROM ink_private WHERE member_id = ?1`,
		`UPDATE margin_notes SET member_id = ?2 WHERE member_id = ?1`,
		// What a former membership of ?1 handed over comes back to ?2 (E93).
		`UPDATE own_notes_left SET member_id = ?2 WHERE member_id = ?1`,
		// Overleg: authorship moves; votes too, unless the remaining member voted.
		`UPDATE messages SET author_id = ?2 WHERE author_id = ?1`,
		`UPDATE agendas SET updated_by = ?2 WHERE updated_by = ?1`,
		`UPDATE conversations SET created_by = ?2 WHERE created_by = ?1`,
		`UPDATE conversations SET closed_by = ?2 WHERE closed_by = ?1`,
		`INSERT OR IGNORE INTO conversation_votes(conversation_id, member_id, choice, at) SELECT conversation_id, ?2, choice, at FROM conversation_votes WHERE member_id = ?1`,
		`INSERT INTO conversation_reads(member_id, conversation_id, seen_at) SELECT ?2, conversation_id, seen_at FROM conversation_reads WHERE member_id = ?1
			ON CONFLICT(member_id, conversation_id) DO UPDATE SET seen_at = max(seen_at, excluded.seen_at)`,
		`INSERT OR IGNORE INTO conversation_members(conversation_id, member_id) SELECT conversation_id, ?2 FROM conversation_members WHERE member_id = ?1`,
		`INSERT OR IGNORE INTO message_reactions(message_id, member_id, reaction, at) SELECT message_id, ?2, reaction, at FROM message_reactions WHERE member_id = ?1`,
		// Both memberships may already have the same nightly judge invitation.
		`UPDATE OR IGNORE notices SET member_id = ?2 WHERE member_id = ?1`,
		`UPDATE notices SET by_member = ?2 WHERE by_member = ?1`,
		`UPDATE space_bands SET accepted_by = ?2 WHERE accepted_by = ?1`,
		`UPDATE space_items SET shared_by = ?2 WHERE shared_by = ?1`,
		`UPDATE band_connections SET requested_by = ?2 WHERE requested_by = ?1`,
		`UPDATE band_connections SET decided_by = ?2 WHERE decided_by = ?1`,
		// Recordings: uploads (and so private rounds), comments, takes, rounds and what was seen.
		`UPDATE recordings SET uploaded_by = ?2 WHERE uploaded_by = ?1`,
		`INSERT OR IGNORE INTO recording_takes(member_id, song_id, workspace_id, recording_id, chapter, updated_at)
			SELECT ?2, song_id, workspace_id, recording_id, chapter, updated_at FROM recording_takes WHERE member_id = ?1`,
		// Keep the survivor's complete voting history where both judged a
		// take, otherwise move the other member's history as one unit.
		`UPDATE take_ratings SET member_id = ?2 WHERE member_id = ?1
		 AND take_key NOT IN (SELECT take_key FROM take_ratings WHERE member_id = ?2)`,
		`UPDATE OR IGNORE judge_progress SET member_id = ?2 WHERE member_id = ?1`,
		`UPDATE song_refs SET set_by = ?2 WHERE set_by = ?1`,
		`INSERT OR IGNORE INTO recording_helpers(recording_id, member_id, added_at)
			SELECT recording_id, ?2, added_at FROM recording_helpers h WHERE member_id = ?1
			AND NOT EXISTS (SELECT 1 FROM recordings r WHERE r.id = h.recording_id AND r.uploaded_by = ?2)`,
		`DELETE FROM recording_helpers WHERE member_id = ?2 AND recording_id IN (SELECT id FROM recordings WHERE uploaded_by = ?2)`,
		`INSERT OR IGNORE INTO recording_seen(member_id, recording_id, seen_at) SELECT ?2, recording_id, seen_at FROM recording_seen WHERE member_id = ?1`,
		`INSERT OR IGNORE INTO setlist_seen(member_id, setlist_id, seen_at) SELECT ?2, setlist_id, seen_at FROM setlist_seen WHERE member_id = ?1`,
		// Photos and videos (their tray too) and the clock nudges.
		`UPDATE media SET client_key = '' WHERE uploader_id = ?1 AND client_key IN (SELECT client_key FROM media WHERE uploader_id = ?2)`,
		`UPDATE media SET uploader_id = ?2 WHERE uploader_id = ?1`,
		// The pot: lines and shares move over (one share per entry).
		`UPDATE pot_entries SET holder = ?2 WHERE holder = ?1`,
		`UPDATE pot_entries SET to_member = ?2 WHERE to_member = ?1`,
		`UPDATE pot_entries SET created_by = ?2 WHERE created_by = ?1`,
		`UPDATE OR IGNORE pot_shares SET member_id = ?2 WHERE member_id = ?1`,
		`DELETE FROM pot_shares WHERE member_id = ?1`,
		// Verrekenen: transfers keep their sides; one between the two hats nets out and goes.
		`DELETE FROM settlements WHERE ((from_member = ?1 AND to_member = ?2) OR (from_member = ?2 AND to_member = ?1))`,
		`UPDATE settlements SET from_member = ?2 WHERE from_member = ?1 AND to_member <> ?2`,
		`UPDATE settlements SET to_member = ?2 WHERE to_member = ?1 AND from_member <> ?2`,
		`UPDATE settlements SET created_by = ?2 WHERE created_by = ?1`,
		`UPDATE settlements SET paid_by = ?2 WHERE paid_by = ?1`,
		// Wie betaalde wat: expenses, parts (a part of both adds up), Betalingen, the log.
		`UPDATE wbw_expenses SET payer = ?2 WHERE payer = ?1`,
		`UPDATE wbw_expenses SET created_by = ?2 WHERE created_by = ?1`,
		`UPDATE wbw_expenses SET updated_by = ?2 WHERE updated_by = ?1`,
		`UPDATE wbw_expenses SET deleted_by = ?2 WHERE deleted_by = ?1`,
		`UPDATE wbw_parts SET amount = amount + (SELECT f.amount FROM wbw_parts f WHERE f.expense_id = wbw_parts.expense_id AND f.member_id = ?1)
			WHERE member_id = ?2 AND expense_id IN (SELECT expense_id FROM wbw_parts WHERE member_id = ?1)`,
		`UPDATE OR IGNORE wbw_parts SET member_id = ?2 WHERE member_id = ?1`,
		`DELETE FROM wbw_parts WHERE member_id = ?1`,
		`UPDATE wbw_payments SET from_member = ?2 WHERE from_member = ?1`,
		`UPDATE wbw_payments SET to_member = ?2 WHERE to_member = ?1`,
		`UPDATE wbw_payments SET created_by = ?2 WHERE created_by = ?1`,
		`UPDATE wbw_log SET by_member = ?2 WHERE by_member = ?1`,
		`DELETE FROM members WHERE id = ?1`,
	} {
		if _, err := tx.ExecContext(ctx, q, from, into); err != nil {
			return err
		}
	}
	return nil
}

// A zero viewer is an internal calculation without any named cross-band detail.
func (s *Store) availabilityForDates(ctx context.Context, ws, viewer int64, from, to string, now int64) ([]Availability, error) {
	answers := []Availability{}
	rows, err := s.DB.QueryContext(ctx, `SELECT a.member_id, a.day, a.part, a.answer, a.updated_at, a.confirmed_at, a.set_ms, a.weekly, EXISTS(
        SELECT 1 FROM weekly_answers w WHERE w.member_id=a.member_id AND w.part=a.part
        AND w.weekday=CAST(strftime('%w',a.day) AS INTEGER) AND w.answer<>a.answer
        AND EXISTS(SELECT 1 FROM events e WHERE e.workspace_id=a.workspace_id AND e.day=a.day AND e.part=a.part AND e.kind='repetitie' AND e.state<>'geschrapt')
    ), coalesce(a.answered_by, 0), coalesce(b.display_name, '') FROM availability a JOIN members m ON m.id = a.member_id LEFT JOIN members b ON b.id = a.answered_by
		WHERE a.workspace_id = ? AND m.workspace_id = a.workspace_id AND m.removed_at IS NULL AND a.day BETWEEN ? AND ? ORDER BY a.day, a.part, a.member_id`, ws, from, to)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var a Availability
		if err := rows.Scan(&a.Member, &a.Day, &a.Part, &a.Answer, &a.Updated, &a.Confirmed, &a.setMS, &a.Weekly, &a.Exception, &a.By, &a.ByName); err != nil {
			rows.Close()
			return nil, err
		}
		answers = append(answers, a)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return s.withAuto(ctx, ws, viewer, from, to, answers, now)
}

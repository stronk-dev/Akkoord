package store

import (
	"context"
	"database/sql"
	"encoding/base64"
	"errors"
	"sort"
	"strconv"
	"strings"
	"time"
)

// Datum prikken with one group link (G18, UX §4bb). A lid picks a subset of
// day parts with a small filter form over the planner's own answers, shares
// them as lettered dates with a deadline and one link in the band's group
// app, and anyone holding the link fills in anyone's row (band leader's
// decision, 23 Dec 2026: no trust machinery for this kind of coordination).
// The answers are ordinary availability: the planner's statuses (kan, misschien, niet;
// no row = no answer, which never counts), the member's own when they gave
// it, otherwise answered_by names who filled it in (-1: someone through the
// link who did not say who). A round only keeps the dates it asked, its
// deadline and its link.

// ErrRoundClosed: the round's deadline passed (read-only) or it ended.
var ErrRoundClosed = errors.New("round closed")

// viaLink: answered_by for an answer someone gave through the group link
// without saying who they are ("via de groepslink").
const viaLink = -1

// roundLinkDays: how long after its deadline a round's link still opens
// (read-only, "De keuze volgt") when nobody chose.
const roundLinkDays = 14

type Round struct {
	ID          int64         `json:"id"`
	Kind        string        `json:"kind"` // repetitie | optreden
	Title       string        `json:"title"`
	Start       string        `json:"start,omitempty"`
	Place       string        `json:"place,omitempty"`
	Deadline    string        `json:"deadline"` // YYYY-MM-DD, answers through that day; "" none (S43)
	State       string        `json:"state"`    // open | gekozen | gestopt
	Closed      bool          `json:"closed"`   // past the deadline or ended: read-only
	ChosenEvent int64         `json:"chosen_event,omitempty"`
	CreatedBy   int64         `json:"created_by,omitempty"`
	Options     []RoundOption `json:"options"`
	workspace   int64
	gen         int64
}

type RoundOption struct {
	ID     int64  `json:"id"`
	Day    string `json:"day"`
	Part   string `json:"part"`
	Letter string `json:"letter"`
}

// RoundMember: a row of the grid. Name is the first name, unless two lids
// share it.
type RoundMember struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
}

// RoundCell: an answer on one of the round's dates. By: who filled it in
// for the member (0: their own; -1: via the group link); ByName that lid's
// first name. Weekly: the member's standing weekly answer (a default, which
// anyone may fill over for this date, as in E12).
type RoundCell struct {
	Member int64  `json:"member"`
	Option int64  `json:"option"`
	Answer string `json:"answer"`
	By     int64  `json:"by,omitempty"`
	ByName string `json:"by_name,omitempty"`
	Weekly bool   `json:"weekly,omitempty"`
	// Aged: a standing answer nobody confirmed for six weeks (StandingStale,
	// M22): the link asks it again instead of counting it as said.
	Aged bool `json:"aged,omitempty"`
	// Weeks: how old an aged answer is, in whole weeks.
	Weeks int `json:"weeks,omitempty"`
}

type RoundGrid struct {
	Round
	Members []RoundMember `json:"members"`
	Cells   []RoundCell   `json:"cells"`
	// Person: the member a personal link opens on (their row only, their
	// own answers); 0 for the group link and in the app.
	Person int64 `json:"-"`
	// Event: the date a date link (G22) opens on, its one option; nil for a round.
	Event *Event `json:"-"`
}

func roundToday() string { return time.Now().Format(time.DateOnly) }

func roundLetter(i int) string {
	if i < 26 {
		return string(rune('A' + i))
	}
	return strconv.Itoa(i + 1)
}

// roundToken: the group link's token, derived from the server's link secret
// so that every lid can share the same link again; only its hash is stored.
func (s *Store) roundToken(ctx context.Context, id, gen int64) string {
	mac := s.MailMAC(ctx, "prik:"+strconv.FormatInt(id, 10)+":"+strconv.FormatInt(gen, 10))
	return base64.RawURLEncoding.EncodeToString(mac[:18])
}

func validRoundDay(d string) bool {
	_, err := time.Parse(time.DateOnly, d)
	return err == nil && len(d) == 10
}

// CreateRound saves a round of a lid's band and returns it with its link
// token. The deadline is optional (S43). ErrConflict: no dates, a date in
// the past or twice, or a deadline before today.
func (s *Store) CreateRound(ctx context.Context, m Member, in Round) (Round, string, error) {
	if m.Tier != TierLid {
		return Round{}, "", ErrNotFound
	}
	if len(in.Options) == 0 || len(in.Options) > 26 || (in.Deadline != "" && (!validRoundDay(in.Deadline) || in.Deadline < roundToday())) {
		return Round{}, "", ErrConflict
	}
	if in.Kind != "optreden" {
		in.Kind = "repetitie"
	}
	// The letters follow the dates (A the first) and stay with them when
	// Opnieuw delen narrows the round (G19), so the dates are stored in order.
	sort.SliceStable(in.Options, func(i, j int) bool {
		a, b := in.Options[i], in.Options[j]
		return a.Day < b.Day || (a.Day == b.Day && a.Part == "middag" && b.Part != "middag")
	})
	seen := map[string]bool{}
	for _, o := range in.Options {
		k := o.Day + " " + o.Part
		if !validRoundDay(o.Day) || o.Day < roundToday() || (o.Part != "middag" && o.Part != "avond") || seen[k] {
			return Round{}, "", ErrConflict
		}
		seen[k] = true
	}
	s.MailSecret(ctx) // made outside the transaction below, never inside it
	var id int64
	err := s.tx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `INSERT INTO date_rounds(workspace_id, kind, title, start, place, deadline, created_by) VALUES (?,?,?,?,?,?,?)`,
			m.Workspace.ID, in.Kind, roundTrim(in.Title, 80), roundTrim(in.Start, 5), roundTrim(in.Place, 120), in.Deadline, m.ID)
		if err != nil {
			return err
		}
		id, _ = res.LastInsertId()
		for i, o := range in.Options {
			if _, err := tx.ExecContext(ctx, `INSERT INTO date_round_options(round_id, day, part, pos) VALUES (?,?,?,?)`, id, o.Day, o.Part, i); err != nil {
				return err
			}
		}
		_, err = tx.ExecContext(ctx, `UPDATE date_rounds SET token_hash = ? WHERE id = ?`, HashToken(s.roundToken(ctx, id, 1)), id)
		return err
	})
	if err != nil {
		return Round{}, "", err
	}
	r, err := s.round(ctx, `r.id = ?`, id)
	return r, s.roundToken(ctx, id, 1), err
}

func roundTrim(v string, n int) string {
	v = strings.TrimSpace(v)
	if len([]rune(v)) > n {
		v = string([]rune(v)[:n])
	}
	return v
}

// round: one round with its dates (sorted by day and part, lettered).
func (s *Store) round(ctx context.Context, where string, args ...any) (Round, error) {
	var r Round
	var chosen sql.NullInt64
	var by sql.NullInt64
	err := s.DB.QueryRowContext(ctx, `SELECT r.id, r.workspace_id, r.kind, r.title, r.start, r.place, r.deadline, r.state, r.chosen_event, r.created_by, r.gen FROM date_rounds r WHERE `+where, args...).
		Scan(&r.ID, &r.workspace, &r.Kind, &r.Title, &r.Start, &r.Place, &r.Deadline, &r.State, &chosen, &by, &r.gen)
	if errors.Is(err, sql.ErrNoRows) {
		return r, ErrNotFound
	}
	if err != nil {
		return r, err
	}
	r.ChosenEvent, r.CreatedBy = chosen.Int64, by.Int64
	rows, err := s.DB.QueryContext(ctx, `SELECT id, day, part, pos FROM date_round_options WHERE round_id = ? ORDER BY day, part = 'avond', pos`, r.ID)
	if err != nil {
		return r, err
	}
	defer rows.Close()
	for rows.Next() {
		var o RoundOption
		var pos int
		if err := rows.Scan(&o.ID, &o.Day, &o.Part, &pos); err != nil {
			return r, err
		}
		// A date keeps its letter when others leave the round (G19): the
		// chat already says "A en D".
		o.Letter = roundLetter(pos)
		r.Options = append(r.Options, o)
	}
	r.Closed = r.State != "open" || roundToday() > r.lastDay()
	return r, rows.Err()
}

// lastDay: the last day answers are taken: the deadline, or without one
// the round's last date (a round nobody chooses closes by itself, rule 7).
func (r Round) lastDay() string {
	if r.Deadline != "" {
		return r.Deadline
	}
	last := ""
	for _, o := range r.Options {
		if o.Day > last {
			last = o.Day
		}
	}
	return last
}

// linkAlive: the link opens while the round is open, read-only for
// roundLinkDays after its deadline (or its last date); Kiezen and Stoppen
// end it.
func (r Round) linkAlive() bool {
	if r.State != "open" {
		return false
	}
	d, err := time.Parse(time.DateOnly, r.lastDay())
	return err == nil && roundToday() <= d.AddDate(0, 0, roundLinkDays).Format(time.DateOnly)
}

// Grid: the round's rows (the band's lids) and its answers on its dates.
func (s *Store) roundGrid(ctx context.Context, r Round) (RoundGrid, error) {
	g := RoundGrid{Round: r, Members: []RoundMember{}, Cells: []RoundCell{}}
	members, firstOf, err := s.roundLids(ctx, r.workspace)
	if err != nil {
		return g, err
	}
	g.Members = members
	now := time.Now()
	cutoff, today := now.Add(-StaleAfter).Unix(), now.Format(time.DateOnly)
	for _, o := range r.Options {
		cells, err := s.DB.QueryContext(ctx, `SELECT a.member_id, a.answer, coalesce(a.answered_by, 0), a.weekly, a.confirmed_at FROM availability a
			JOIN members m ON m.id = a.member_id AND m.removed_at IS NULL AND m.tier = 'lid'
			WHERE a.workspace_id = ? AND a.day = ? AND a.part = ?`, r.workspace, o.Day, o.Part)
		if err != nil {
			return g, err
		}
		for cells.Next() {
			c := RoundCell{Option: o.ID}
			var confirmed int64
			if err := cells.Scan(&c.Member, &c.Answer, &c.By, &c.Weekly, &confirmed); err != nil {
				cells.Close()
				return g, err
			}
			if o.Day >= today && StandingStale(Availability{Weekly: c.Weekly, Answer: c.Answer, Confirmed: confirmed}, cutoff) {
				c.Aged, c.Weeks = true, int(now.Unix()-confirmed)/(7*24*3600)
			}
			if c.By > 0 {
				c.ByName = firstOf[c.By]
				if c.ByName == "" {
					c.By = viaLink // a former member: say only that someone else did
				}
			}
			g.Cells = append(g.Cells, c)
		}
		cells.Close()
		if err := cells.Err(); err != nil {
			return g, err
		}
	}
	return g, nil
}

// roundLids: the band's lids as the rows of a link page (first names), and
// each lid's first name by id.
func (s *Store) roundLids(ctx context.Context, ws int64) ([]RoundMember, map[int64]string, error) {
	out := []RoundMember{}
	rows, err := s.DB.QueryContext(ctx, `SELECT id, display_name FROM members WHERE workspace_id = ? AND removed_at IS NULL AND tier = 'lid' ORDER BY display_name COLLATE NOCASE, id`, ws)
	if err != nil {
		return out, nil, err
	}
	defer rows.Close()
	var full []string
	for rows.Next() {
		var m RoundMember
		var name string
		if err := rows.Scan(&m.ID, &name); err != nil {
			return out, nil, err
		}
		out = append(out, m)
		full = append(full, name)
	}
	if err := rows.Err(); err != nil {
		return out, nil, err
	}
	names := firstNames(full)
	firstOf := map[int64]string{}
	for i := range out {
		out[i].Name = names[i]
		firstOf[out[i].ID] = names[i]
	}
	return out, firstOf, nil
}

// firstNames: each name's first word, or the whole name where two share it.
func firstNames(full []string) []string {
	out := make([]string, len(full))
	count := map[string]int{}
	for i, n := range full {
		f, _, _ := strings.Cut(strings.TrimSpace(n), " ")
		out[i] = f
		count[strings.ToLower(f)]++
	}
	for i, n := range full {
		if count[strings.ToLower(out[i])] > 1 || out[i] == "" {
			out[i] = strings.TrimSpace(n)
		}
	}
	return out
}

// Rounds: the band's rounds whose link still opens, newest first, with
// their grids and links (for the round card in the app).
func (s *Store) Rounds(ctx context.Context, m Member) ([]RoundGrid, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id FROM date_rounds WHERE workspace_id = ? AND state = 'open' ORDER BY id DESC`, m.Workspace.ID)
	if err != nil {
		return nil, err
	}
	var ids []int64
	for rows.Next() {
		var id int64
		rows.Scan(&id)
		ids = append(ids, id)
	}
	rows.Close()
	out := []RoundGrid{}
	for _, id := range ids {
		r, err := s.round(ctx, `r.id = ?`, id)
		if err != nil {
			return nil, err
		}
		if !r.linkAlive() {
			continue
		}
		g, err := s.roundGrid(ctx, r)
		if err != nil {
			return nil, err
		}
		out = append(out, g)
	}
	return out, nil
}

// RoundOf: a round of m's band with its grid. ErrNotFound for another band's.
func (s *Store) RoundOf(ctx context.Context, m Member, id int64) (RoundGrid, error) {
	r, err := s.round(ctx, `r.id = ? AND r.workspace_id = ?`, id, m.Workspace.ID)
	if err != nil {
		return RoundGrid{}, err
	}
	return s.roundGrid(ctx, r)
}

// RoundLink: the current link token of a round of m's band.
func (s *Store) RoundLink(ctx context.Context, m Member, id int64) (string, error) {
	r, err := s.round(ctx, `r.id = ? AND r.workspace_id = ?`, id, m.Workspace.ID)
	if err != nil {
		return "", err
	}
	return s.roundToken(ctx, r.ID, r.gen), nil
}

// RoundByToken: the round a group link opens, with its grid, and its band.
// ErrNotFound when the link was replaced or the round ended. Reads only.
func (s *Store) RoundByToken(ctx context.Context, token string) (RoundGrid, int64, error) {
	if token == "" || len(token) > 64 {
		return RoundGrid{}, 0, ErrNotFound
	}
	// A date's group link (G22): "a<id>-<mac>", nothing stored.
	if g, ws, err := s.eventRoundByToken(ctx, token); !errors.Is(err, ErrNotFound) {
		return g, ws, err
	}
	h := HashToken(token)
	var person int64
	r, err := s.round(ctx, `r.token_hash = ?`, h)
	if errors.Is(err, ErrNotFound) {
		// A personal link: the same round on one member's row.
		if s.DB.QueryRowContext(ctx, `SELECT member_id FROM date_round_people WHERE token_hash = ?`, h).Scan(&person) != nil {
			return RoundGrid{}, 0, ErrNotFound
		}
		r, err = s.round(ctx, `r.id = (SELECT round_id FROM date_round_people WHERE token_hash = ?)`, h)
	}
	if err != nil {
		return RoundGrid{}, 0, err
	}
	if !r.linkAlive() {
		return RoundGrid{}, 0, ErrNotFound
	}
	g, err := s.roundGrid(ctx, r)
	if err == nil && person != 0 {
		if !g.IsRoundLid(person) {
			return RoundGrid{}, 0, ErrNotFound // no longer a lid of the band
		}
		g.Person = person
		for _, m := range g.Members {
			if m.ID == person {
				g.Members = []RoundMember{m}
				break
			}
		}
		cells := g.Cells[:0]
		for _, c := range g.Cells {
			if c.Member == person {
				cells = append(cells, c)
			}
		}
		g.Cells = cells
	}
	return g, r.workspace, err
}

// PersonalLink: the personal link of a lid of m's band on an open round
// (made once per link generation; asking again gives the same link).
func (s *Store) PersonalLink(ctx context.Context, m Member, id, member int64) (string, error) {
	r, err := s.round(ctx, `r.id = ? AND r.workspace_id = ?`, id, m.Workspace.ID)
	if err != nil {
		return "", err
	}
	if m.Tier != TierLid || !r.linkAlive() {
		return "", ErrNotFound
	}
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members WHERE id = ? AND workspace_id = ? AND removed_at IS NULL AND tier = 'lid')`, member, m.Workspace.ID).Scan(&ok)
	if !ok {
		return "", ErrNotFound
	}
	tok := s.personalToken(ctx, r.ID, r.gen, member)
	_, err = s.DB.ExecContext(ctx, `INSERT INTO date_round_people(round_id, member_id, token_hash) VALUES (?,?,?)
		ON CONFLICT(round_id, member_id) DO UPDATE SET token_hash = excluded.token_hash`, r.ID, member, HashToken(tok))
	return tok, err
}

func (s *Store) personalToken(ctx context.Context, id, gen, member int64) string {
	mac := s.MailMAC(ctx, "prik:"+strconv.FormatInt(id, 10)+":"+strconv.FormatInt(gen, 10)+":p:"+strconv.FormatInt(member, 10))
	return base64.RawURLEncoding.EncodeToString(mac[:18])
}

// RoundSessionLid: the lid of band ws behind a session token, or 0. Reads
// only (no sliding expiry, no last band): the group link's GET writes nothing.
func (s *Store) RoundSessionLid(ctx context.Context, session string, ws int64) int64 {
	if session == "" {
		return 0
	}
	var id int64
	s.DB.QueryRowContext(ctx, `SELECT m.id FROM sessions x JOIN members m ON m.account_id = x.account_id
		WHERE x.token_hash = ? AND m.workspace_id = ? AND m.removed_at IS NULL AND m.tier = 'lid'`, HashToken(session), ws).Scan(&id)
	return id
}

// IsRoundLid: member is a lid of the round's band (a row of its grid).
func (g RoundGrid) IsRoundLid(member int64) bool {
	for _, m := range g.Members {
		if m.ID == member {
			return true
		}
	}
	return false
}

// SetRoundCell records answer ("" clears) for target on one of the round's
// dates, filled in by filler (a lid of the band, or -1: via the link, who
// did not say). filler == target is the member's own answer. Someone else
// may fill over an empty, a via or a weekly answer; a member's own answer
// only with force (the page asked "Toch wijzigen?"), else ErrOwnAnswer.
// ErrRoundClosed after the deadline; ErrNotFound for a member or date that
// is not the round's.
func (s *Store) SetRoundCell(ctx context.Context, g RoundGrid, filler, target, option int64, answer string, force bool) error {
	if g.Closed {
		return ErrRoundClosed
	}
	if answer != "" && answer != "kan" && answer != "misschien" && answer != "niet" {
		return ErrConflict
	}
	if !g.IsRoundLid(target) || (filler != viaLink && !g.IsRoundLid(filler)) {
		return ErrNotFound
	}
	var o *RoundOption
	for i := range g.Options {
		if g.Options[i].ID == option {
			o = &g.Options[i]
		}
	}
	if o == nil {
		return ErrNotFound
	}
	if filler == target {
		return s.SetAvailability(ctx, Member{ID: target, Workspace: Workspace{ID: g.workspace}}, o.Day, o.Part, answer)
	}
	return s.setAvailabilityVia(ctx, g.workspace, filler, target, o.Day, o.Part, answer, force)
}

// roundAct: a change to a round of m's band by a lid.
func (s *Store) roundAct(ctx context.Context, m Member, id int64, q string, args ...any) error {
	if m.Tier != TierLid {
		return ErrNotFound
	}
	res, err := s.DB.ExecContext(ctx, q+` WHERE id = ? AND workspace_id = ? AND state = 'open'`, append(args, id, m.Workspace.ID)...)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// ExtendRound: Verlengen, a new deadline (today or later).
func (s *Store) ExtendRound(ctx context.Context, m Member, id int64, deadline string) error {
	if !validRoundDay(deadline) || deadline < roundToday() {
		return ErrConflict
	}
	return s.roundAct(ctx, m, id, `UPDATE date_rounds SET deadline = ?`, deadline)
}

// StopRound: Stoppen. The link ends; answers stay in the planner.
func (s *Store) StopRound(ctx context.Context, m Member, id int64) error {
	return s.roundAct(ctx, m, id, `UPDATE date_rounds SET state = 'gestopt', token_hash = NULL, closed_at = unixepoch()`)
}

// ChooseRound: Kiezen. event is the appointment just planned on one of the
// round's dates (the planner's own create); the round and its link end.
func (s *Store) ChooseRound(ctx context.Context, m Member, id, event int64) error {
	r, err := s.round(ctx, `r.id = ? AND r.workspace_id = ?`, id, m.Workspace.ID)
	if err != nil {
		return err
	}
	e, err := s.Event(ctx, m.Workspace.ID, event)
	if err != nil {
		return ErrNotFound
	}
	ok := false
	for _, o := range r.Options {
		ok = ok || (o.Day == e.Day && o.Part == e.Part)
	}
	if !ok {
		return ErrConflict
	}
	return s.roundAct(ctx, m, id, `UPDATE date_rounds SET state = 'gekozen', chosen_event = ?, token_hash = NULL, closed_at = unixepoch()`, event)
}

// NarrowRound: Opnieuw delen (G19). The organiser re-shares only the dates
// that still pass their filter; the others leave the round (the link page,
// the grid, the ranking and Kiezen), keep holds the ids that stay. The
// answers on the dates that left stay in the planner: they are ordinary
// availability. ErrConflict when keep is empty or names a date that is not
// the round's; ErrRoundClosed after the deadline or the end.
func (s *Store) NarrowRound(ctx context.Context, m Member, id int64, keep []int64) error {
	r, err := s.round(ctx, `r.id = ? AND r.workspace_id = ?`, id, m.Workspace.ID)
	if err != nil {
		return err
	}
	if m.Tier != TierLid {
		return ErrNotFound
	}
	if r.Closed {
		return ErrRoundClosed
	}
	stay := map[int64]bool{}
	for _, k := range keep {
		found := false
		for _, o := range r.Options {
			found = found || o.ID == k
		}
		if !found {
			return ErrConflict
		}
		stay[k] = true
	}
	if len(stay) == 0 {
		return ErrConflict
	}
	return s.tx(ctx, func(tx *sql.Tx) error {
		for _, o := range r.Options {
			if stay[o.ID] {
				continue
			}
			if _, err := tx.ExecContext(ctx, `DELETE FROM date_round_options WHERE id = ? AND round_id = ?`, o.ID, r.ID); err != nil {
				return err
			}
		}
		return nil
	})
}

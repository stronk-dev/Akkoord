package store

import (
	"context"
	"database/sql"
	"encoding/base64"
	"errors"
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
	Deadline    string        `json:"deadline"` // YYYY-MM-DD, answers through that day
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
}

type RoundGrid struct {
	Round
	Members []RoundMember `json:"members"`
	Cells   []RoundCell   `json:"cells"`
	// Person: the member a personal link opens on (their row only, their
	// own answers); 0 for the group link and in the app.
	Person int64 `json:"-"`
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
// token. ErrConflict: no dates, a date in the past or twice, or a deadline
// before today.
func (s *Store) CreateRound(ctx context.Context, m Member, in Round) (Round, string, error) {
	if m.Tier != TierLid {
		return Round{}, "", ErrNotFound
	}
	if len(in.Options) == 0 || len(in.Options) > 26 || !validRoundDay(in.Deadline) || in.Deadline < roundToday() {
		return Round{}, "", ErrConflict
	}
	if in.Kind != "optreden" {
		in.Kind = "repetitie"
	}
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
	r.Closed = r.State != "open" || roundToday() > r.Deadline
	rows, err := s.DB.QueryContext(ctx, `SELECT id, day, part FROM date_round_options WHERE round_id = ? ORDER BY day, part = 'avond', pos`, r.ID)
	if err != nil {
		return r, err
	}
	defer rows.Close()
	for rows.Next() {
		var o RoundOption
		if err := rows.Scan(&o.ID, &o.Day, &o.Part); err != nil {
			return r, err
		}
		o.Letter = roundLetter(len(r.Options))
		r.Options = append(r.Options, o)
	}
	return r, rows.Err()
}

// linkAlive: the link opens while the round is open, read-only for
// roundLinkDays after its deadline; Kiezen and Stoppen end it.
func (r Round) linkAlive() bool {
	if r.State != "open" {
		return false
	}
	d, err := time.Parse(time.DateOnly, r.Deadline)
	return err == nil && roundToday() <= d.AddDate(0, 0, roundLinkDays).Format(time.DateOnly)
}

// Grid: the round's rows (the band's lids) and its answers.
func (s *Store) roundGrid(ctx context.Context, r Round) (RoundGrid, error) {
	g := RoundGrid{Round: r, Members: []RoundMember{}, Cells: []RoundCell{}}
	rows, err := s.DB.QueryContext(ctx, `SELECT id, display_name FROM members WHERE workspace_id = ? AND removed_at IS NULL AND tier = 'lid' ORDER BY display_name COLLATE NOCASE, id`, r.workspace)
	if err != nil {
		return g, err
	}
	var full []string
	for rows.Next() {
		var m RoundMember
		var name string
		if err := rows.Scan(&m.ID, &name); err != nil {
			rows.Close()
			return g, err
		}
		g.Members = append(g.Members, m)
		full = append(full, name)
	}
	rows.Close()
	names := firstNames(full)
	firstOf := map[int64]string{}
	for i := range g.Members {
		g.Members[i].Name = names[i]
		firstOf[g.Members[i].ID] = names[i]
	}
	cells, err := s.DB.QueryContext(ctx, `SELECT a.member_id, o.id, a.answer, coalesce(a.answered_by, 0), a.weekly FROM date_round_options o
		JOIN availability a ON a.workspace_id = ? AND a.day = o.day AND a.part = o.part
		JOIN members m ON m.id = a.member_id AND m.removed_at IS NULL AND m.tier = 'lid'
		WHERE o.round_id = ?`, r.workspace, r.ID)
	if err != nil {
		return g, err
	}
	defer cells.Close()
	for cells.Next() {
		var c RoundCell
		if err := cells.Scan(&c.Member, &c.Option, &c.Answer, &c.By, &c.Weekly); err != nil {
			return g, err
		}
		if c.By > 0 {
			c.ByName = firstOf[c.By]
			if c.ByName == "" {
				c.By = viaLink // a former member: say only that someone else did
			}
		}
		g.Cells = append(g.Cells, c)
	}
	return g, cells.Err()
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
	err := s.tx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `UPDATE availability SET answer=answer WHERE 0`); err != nil {
			return err
		}
		var old string
		var via int64
		var weekly bool
		err := tx.QueryRowContext(ctx, `SELECT answer, coalesce(answered_by, 0), weekly FROM availability WHERE member_id = ? AND day = ? AND part = ?`, target, o.Day, o.Part).Scan(&old, &via, &weekly)
		switch {
		case errors.Is(err, sql.ErrNoRows):
			if answer == "" {
				return nil
			}
		case err != nil:
			return err
		case via == 0 && !weekly && !force:
			return ErrOwnAnswer
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM notices WHERE member_id = ? AND kind = 'invullen' AND day = ? AND read_at IS NULL AND what LIKE ?`, target, o.Day, "%:"+o.Part); err != nil {
			return err
		}
		if answer != "" {
			if _, err := tx.ExecContext(ctx, `INSERT INTO notices(member_id, kind, by_member, day, what, created_at) VALUES (?, 'invullen', ?, ?, ?, ?)`,
				target, nullable(max(filler, 0)), o.Day, answer+":"+o.Part, nowMS()); err != nil {
				return err
			}
		}
		t, ms := now(), nowMS()
		if old == answer && answer != "" && !weekly {
			_, err := tx.ExecContext(ctx, `UPDATE availability SET confirmed_at = ?, set_ms = ?, answered_by = ? WHERE member_id = ? AND day = ? AND part = ?`, t, ms, filler, target, o.Day, o.Part)
			return err
		}
		return writeAvailability(ctx, tx, Member{ID: target, Workspace: Workspace{ID: g.workspace}}, Availability{Day: o.Day, Part: o.Part, Answer: answer, Updated: t, Confirmed: t, setMS: ms, By: filler})
	})
	if err == nil {
		s.noticed(0, target, 0)
	}
	return err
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

// NewRoundLink: Nieuwe link. The old link stops working; returns the new token.
func (s *Store) NewRoundLink(ctx context.Context, m Member, id int64) (string, error) {
	r, err := s.round(ctx, `r.id = ? AND r.workspace_id = ?`, id, m.Workspace.ID)
	if err != nil {
		return "", err
	}
	tok := s.roundToken(ctx, id, r.gen+1)
	if err := s.roundAct(ctx, m, id, `UPDATE date_rounds SET gen = ?, token_hash = ?`, r.gen+1, HashToken(tok)); err != nil {
		return "", err
	}
	// Personal links of the old generation stop working too.
	_, err = s.DB.ExecContext(ctx, `DELETE FROM date_round_people WHERE round_id = ?`, id)
	return tok, err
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

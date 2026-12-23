package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/pot"
)

// Wie betaalde wat (DESIGN §10.7): who paid what at an event, for the people
// who were there, from any band. A ledger only: no payments, no payment
// links. Balances run on across events between the people involved; a
// Betaling ("X betaalt € Y aan Z") moves them; nobody is made to settle.
//
// People are members (the hat they were ticked as). The server adds up per
// account (one person, many hats) but never sends an account id: the other
// side of a balance is always the member it saw, "Naam · Band".
//
// Who sees what: an expense only the payer and its participants (and never
// someone the payer or the creator blocked); a Betaling only its two sides.
// Who may be ticked at an event: the host band's lids and invallers, and
// everyone with an accepted answer (going) on it, aanhang included (they
// were there). Wacht never. Never someone with a block either way with the
// payer or the person filling it in.

var (
	// ErrWbwNotThere: the person filling it in is not at the event.
	ErrWbwNotThere = errors.New("not at this event")
	// ErrWbwPerson: someone in it may not be ticked (not at the event, or a block).
	ErrWbwPerson = errors.New("person not allowed")
	// ErrWbwSplit: the weights or amounts do not work out.
	ErrWbwSplit = errors.New("bad split")
)

// WbwPerson is a member as the other side sees it.
type WbwPerson struct {
	Member  int64  `json:"member"`
	Name    string `json:"name"`
	Band    string `json:"band"`
	Account int64  `json:"-"`
}

// WbwPart is one participant of an expense.
type WbwPart struct {
	WbwPerson
	Weight int64 `json:"weight"` // halves: 2 = 1
	Amount int64 `json:"amount"` // cents this person bears
}

// WbwLog is one change to an expense.
type WbwLog struct {
	Action  string `json:"action"` // aangemaakt | aangepast | weggehaald
	By      string `json:"by"`
	Summary string `json:"summary"`
	At      int64  `json:"at"`
}

// WbwExpense is one expense, as one viewer sees it.
type WbwExpense struct {
	ID             int64     `json:"id"`
	Event          int64     `json:"event,omitempty"`
	EventWorkspace int64     `json:"-"`
	Session        bool      `json:"session,omitempty"`
	EventLabel     string    `json:"event_label"`
	Day            string    `json:"day"`
	Description    string    `json:"description"`
	Amount         int64     `json:"amount"`
	Mode           string    `json:"mode"` // weights | exact
	Payer          WbwPerson `json:"payer"`
	CreatedBy      string    `json:"created_by"`
	UpdatedBy      string    `json:"updated_by,omitempty"`
	DeletedBy      string    `json:"deleted_by,omitempty"`
	UpdatedAt      int64     `json:"updated_at"`
	Rev            int64     `json:"rev"`
	Parts          []WbwPart `json:"parts"`
	Log            []WbwLog  `json:"log,omitempty"`
	// Viewer-relative: their part (+ owed to them, − they owe) and whether
	// they may change it (the payer or who filled it in).
	Mine    int64 `json:"mine"`
	CanEdit bool  `json:"can_edit,omitempty"`
	Deleted bool  `json:"deleted,omitempty"` // removed: struck, out of the balances
	// InBand: everyone in it is a band person of this band, so it counts in
	// that band's running balance (Band → Pot, Verrekenen), not between
	// people in Ik → Wie betaalde wat. Set in the overview only.
	InBand string `json:"in_band,omitempty"`

	payerAcct, creatorAcct int64
	creator                int64 // member
}

// involves: acct paid or shares it.
func (e WbwExpense) involves(acct int64) bool {
	if e.payerAcct == acct {
		return true
	}
	for _, p := range e.Parts {
		if p.Account == acct {
			return true
		}
	}
	return false
}

// mine: what the expense means for acct (+ owed to them, − they owe).
func (e WbwExpense) mine(acct int64) int64 {
	var v int64
	for _, p := range e.Parts {
		switch {
		case e.payerAcct == acct && p.Account != acct:
			v += p.Amount
		case p.Account == acct && e.payerAcct != acct:
			v -= p.Amount
		}
	}
	return v
}

// WbwVisible: may acct see expense e? Involved, and not blocked by its payer
// or creator.
func (s *Store) WbwVisible(ctx context.Context, e WbwExpense, acct int64) bool {
	if !e.involves(acct) {
		return false
	}
	return !s.BlockedBy(ctx, e.payerAcct, acct) && !s.BlockedBy(ctx, e.creatorAcct, acct)
}

// view fills the viewer-relative fields.
func (e WbwExpense) view(acct int64) WbwExpense {
	e.Mine = e.mine(acct)
	e.CanEdit = !e.Deleted && (e.payerAcct == acct || e.creatorAcct == acct)
	return e
}

// blockedEither: a block between two accounts, either way.
func (s *Store) blockedEither(ctx context.Context, a, b int64) bool {
	return a != b && (s.BlockedBy(ctx, a, b) || s.BlockedBy(ctx, b, a))
}

// wbwPeople loads members as people (removed members too: they may still owe).
func (s *Store) wbwPeople(ctx context.Context, ids []int64) (map[int64]WbwPerson, error) {
	out := map[int64]WbwPerson{}
	if len(ids) == 0 {
		return out, nil
	}
	q := `SELECT * FROM (
		SELECT m.id AS id, m.display_name, w.name, coalesce(m.account_id, 0) FROM members m JOIN workspaces w ON w.id = m.workspace_id
		UNION ALL SELECT -id,name,'',coalesce(account_id,0) FROM scene_people
	) WHERE id IN (?` + strings.Repeat(",?", len(ids)-1) + `)`
	args := make([]any, len(ids))
	for i, id := range ids {
		args[i] = id
	}
	rows, err := s.DB.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var p WbwPerson
		if err := rows.Scan(&p.Member, &p.Name, &p.Band, &p.Account); err != nil {
			return nil, err
		}
		out[p.Member] = p
	}
	return out, rows.Err()
}

func person(ps map[int64]WbwPerson, id int64) WbwPerson {
	if p, ok := ps[id]; ok {
		return p
	}
	if id < 0 {
		return WbwPerson{Member: id, Name: "oud lid", Account: id}
	}
	return WbwPerson{Member: id, Name: "oud lid", Account: -id} // gone: nobody's account
}

// ---------- the event: who was there ----------

// WbwAttendee: the member acct was at event e as: a lid or invaller of the
// host band, else their accepted answer (going). ok=false: not there.
func (s *Store) WbwAttendee(ctx context.Context, e SceneEvent, acct int64) (int64, bool) {
	var id int64
	if e.Band == 0 && e.HostAccount == acct {
		err := s.DB.QueryRowContext(ctx, `SELECT -id FROM scene_people WHERE account_id=?`, acct).Scan(&id)
		return id, err == nil
	}
	err := s.DB.QueryRowContext(ctx, `SELECT id FROM members WHERE account_id = ? AND workspace_id = ? AND removed_at IS NULL AND tier IN ('lid', 'invaller') AND coach = 0
		ORDER BY id LIMIT 1`, acct, e.Band).Scan(&id)
	if err == nil {
		return id, true
	}
	err = s.DB.QueryRowContext(ctx, `SELECT coalesce(r.member_id,-sp.id) FROM event_rsvps r LEFT JOIN members m ON m.id = r.member_id LEFT JOIN scene_people sp ON sp.account_id=r.account_id
		WHERE r.event_id = ? AND r.account_id = ? AND r.status = 'going' AND m.removed_at IS NULL AND (m.tier != 'wacht' OR r.member_id IS NULL)`, e.ID, acct).Scan(&id)
	return id, err == nil
}

// WbwCandidates: who may be ticked at event e, as seen by acct: the host
// band's lids and invallers and everyone going, one hat per person (the host
// band's first), without anyone with a block either way with acct. In
// member id order.
func (s *Store) WbwCandidates(ctx context.Context, e SceneEvent, acct int64) ([]WbwPerson, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id, 0 FROM members WHERE workspace_id = ?1 AND removed_at IS NULL AND tier IN ('lid', 'invaller') AND coach = 0
		UNION ALL SELECT -id,0 FROM scene_people WHERE account_id=?3 AND ?1=0
		UNION ALL SELECT coalesce(r.member_id,-sp.id), 1 FROM event_rsvps r LEFT JOIN members m ON m.id = r.member_id LEFT JOIN scene_people sp ON sp.account_id=r.account_id
		WHERE r.event_id = ?2 AND r.status = 'going' AND m.removed_at IS NULL AND (m.tier != 'wacht' OR r.member_id IS NULL)
		AND (?1!=0 OR r.show_name=1 OR r.account_id=?4 OR ?3=?4)
		ORDER BY 2, 1`, e.Band, e.ID, e.HostAccount, acct)
	if err != nil {
		return nil, err
	}
	var ids []int64
	for rows.Next() {
		var id, rsvp int64
		if err := rows.Scan(&id, &rsvp); err != nil {
			rows.Close()
			return nil, err
		}
		ids = append(ids, id)
	}
	rows.Close()
	ps, err := s.wbwPeople(ctx, ids)
	if err != nil {
		return nil, err
	}
	seen := map[int64]bool{}
	out := []WbwPerson{}
	for _, id := range ids {
		p := ps[id]
		if p.Account == 0 || seen[p.Account] || s.blockedEither(ctx, acct, p.Account) {
			continue
		}
		seen[p.Account] = true
		out = append(out, p)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Member < out[j].Member })
	return out, nil
}

// WbwNoEvent stands for a cost at no event (Ik → Wie betaalde wat): band ws's
// lids and invallers may be ticked, nobody by an answer. ID 0 stores as no event.
func WbwNoEvent(ws int64, band, day string) SceneEvent {
	return SceneEvent{ID: 0, Band: ws, BandName: band, Day: day}
}

// WbwRecentEvents: band ws's evenings of the last 60 days up to today, newest
// first, at most 12, without cancelled ones: what a cost added from Ik may
// belong to.
func (s *Store) WbwRecentEvents(ctx context.Context, ws int64, today string) ([]SceneEvent, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id FROM events WHERE workspace_id = ? AND state != 'geschrapt' AND day BETWEEN date(?, '-60 days') AND ?
		ORDER BY day DESC, id DESC LIMIT 12`, ws, today, today)
	if err != nil {
		return nil, err
	}
	var ids []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return nil, err
		}
		ids = append(ids, id)
	}
	rows.Close()
	out := []SceneEvent{}
	for _, id := range ids {
		if e, err := s.SceneEvent(ctx, id); err == nil {
			out = append(out, e)
		}
	}
	return out, rows.Err()
}

// WbwEventLabel names an event for the record: "20 dec · Open jam · De Wolven";
// a cost at no event only its day and band: "20 dec · De Wolven".
func WbwEventLabel(e SceneEvent) string {
	if e.ID == 0 {
		return fmt.Sprintf("%s · %s", dayNL(e.Day), e.BandName)
	}
	kind := "Optreden"
	switch {
	case e.Kind == "jam":
		kind = "Open jam"
	case e.PlanKind == "repetitie" && e.Visibility != VisBand && e.Kind == "open":
		kind = "Open repetitie"
	case e.PlanKind == "repetitie":
		kind = "Repetitie"
	case e.PlanKind == "studio":
		kind = "Studiodag"
	}
	return fmt.Sprintf("%s · %s · %s", dayNL(e.Day), kind, e.BandName)
}

var monthsNL = []string{"jan", "feb", "mrt", "apr", "mei", "jun", "jul", "aug", "sep", "okt", "nov", "dec"}

func dayNL(day string) string {
	t, err := time.Parse("2006-01-02", day)
	if err != nil {
		return day
	}
	return fmt.Sprintf("%d %s %d", t.Day(), monthsNL[t.Month()-1], t.Year())
}

// ---------- expenses ----------

// WbwPartIn is a participant as asked: a weight in halves, or an exact amount.
type WbwPartIn struct {
	Member int64 `json:"member"`
	Weight int64 `json:"weight"`
	Amount int64 `json:"amount"`
}

// WbwExpenseIn is an expense as asked.
type WbwExpenseIn struct {
	VenueRev    int64       `json:"-"`
	Description string      `json:"description"`
	Amount      int64       `json:"amount"`
	Mode        string      `json:"mode"`
	Payer       int64       `json:"payer"`
	Parts       []WbwPartIn `json:"parts"`
	Rev         int64       `json:"rev"`
}

// WbwSplit works out the parts (member id order): by weights (halves) or
// exact amounts that add up to the amount.
func WbwSplit(in WbwExpenseIn) ([]WbwPart, error) {
	if len(in.Parts) == 0 || len(in.Parts) > 100 {
		return nil, ErrWbwSplit
	}
	ps := append([]WbwPartIn(nil), in.Parts...)
	sort.Slice(ps, func(i, j int) bool { return ps[i].Member < ps[j].Member })
	out := make([]WbwPart, len(ps))
	vals := make([]int64, len(ps))
	for i, p := range ps {
		if p.Member == 0 || i > 0 && ps[i-1].Member == p.Member {
			return nil, ErrWbwSplit
		}
		out[i].Member = p.Member
		if in.Mode == "exact" {
			vals[i] = p.Amount
		} else {
			vals[i] = p.Weight
			out[i].Weight = p.Weight
		}
	}
	switch in.Mode {
	case "exact":
		if err := pot.Exact(in.Amount, vals); err != nil {
			return nil, ErrWbwSplit
		}
		for i := range out {
			out[i].Amount = vals[i]
		}
	case "weights":
		amts, err := pot.ByWeights(in.Amount, vals)
		if err != nil {
			return nil, ErrWbwSplit
		}
		for i := range out {
			out[i].Amount = amts[i]
		}
	default:
		return nil, ErrWbwSplit
	}
	return out, nil
}

// checkWbwPeople: the payer and every participant may be in this expense
// at event e: there (or already in it: keep), and no block either way with
// the payer or with by. The person saving must be the payer or ticked.
func (s *Store) checkWbwPeople(ctx context.Context, e SceneEvent, by Member, payer int64, parts []WbwPart, keep map[int64]bool) (map[int64]WbwPerson, error) {
	cands, err := s.WbwCandidates(ctx, e, by.Account)
	if err != nil {
		return nil, err
	}
	allowed := map[int64]bool{}
	for _, c := range cands {
		allowed[c.Member] = true
	}
	ids := []int64{payer}
	for _, p := range parts {
		ids = append(ids, p.Member)
	}
	ps, err := s.wbwPeople(ctx, ids)
	if err != nil {
		return nil, err
	}
	pp, ok := ps[payer]
	if !ok || !allowed[payer] && !keep[payer] {
		return nil, ErrWbwPerson
	}
	self := pp.Account == by.Account
	accts := map[int64]bool{}
	for _, p := range parts {
		q, ok := ps[p.Member]
		if !ok || !allowed[p.Member] && !keep[p.Member] || accts[q.Account] || s.blockedEither(ctx, pp.Account, q.Account) || s.blockedEither(ctx, by.Account, q.Account) {
			return nil, ErrWbwPerson
		}
		accts[q.Account] = true // one hat per person
		if q.Account == by.Account {
			self = true
		}
	}
	if !self {
		return nil, ErrWbwPerson
	}
	return ps, nil
}

func wbwSummary(amount int64, n int) string {
	if n == 1 {
		return "€ " + euros(amount) + " · 1 persoon"
	}
	return fmt.Sprintf("%s · %d mensen", "€ "+euros(amount), n)
}

func writeWbwParts(ctx context.Context, tx *sql.Tx, id int64, parts []WbwPart) error {
	if _, err := tx.ExecContext(ctx, `DELETE FROM wbw_parts WHERE expense_id = ?`, id); err != nil {
		return err
	}
	for _, p := range parts {
		if _, err := tx.ExecContext(ctx, `INSERT INTO wbw_parts(expense_id, member_id, weight, amount) VALUES (?,?,?,?)`, id, p.Member, p.Weight, p.Amount); err != nil {
			return err
		}
	}
	return nil
}

// CreateWbwExpense records an expense at event e, filled in by `by` (who is
// at the event, as their attendee hat). Validated text by the caller.
func (s *Store) CreateWbwExpense(ctx context.Context, e SceneEvent, by Member, in WbwExpenseIn) (WbwExpense, error) {
	parts, err := WbwSplit(in)
	if err != nil {
		return WbwExpense{}, err
	}
	if _, err := s.checkWbwPeople(ctx, e, by, in.Payer, parts, nil); err != nil {
		return WbwExpense{}, err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return WbwExpense{}, err
	}
	defer tx.Rollback()
	t := nowMS()
	res, err := tx.ExecContext(ctx, `INSERT INTO wbw_expenses(event_id, event_label, day, description, amount, mode, payer, created_by, created_at, updated_at)
		VALUES (?,?,?,?,?,?,?,?,?,?)`, nullable(e.ID), WbwEventLabel(e), e.Day, in.Description, in.Amount, in.Mode, in.Payer, by.ID, t, t)
	if err != nil {
		return WbwExpense{}, err
	}
	id, _ := res.LastInsertId()
	if in.VenueRev != 0 {
		if err := claimVenueCost(ctx, tx, by.Workspace.ID, e.ID, in.VenueRev, id, 0); err != nil {
			return WbwExpense{}, err
		}
	}
	if err := writeWbwParts(ctx, tx, id, parts); err != nil {
		return WbwExpense{}, err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO wbw_log(expense_id, by_member, action, summary, at) VALUES (?,?,?,?,?)`, id, by.ID, "aangemaakt", wbwSummary(in.Amount, len(parts)), t); err != nil {
		return WbwExpense{}, err
	}
	if err := tx.Commit(); err != nil {
		return WbwExpense{}, err
	}
	x, err := s.WbwExpense(ctx, id)
	if err == nil {
		s.wbwNotifyExpense(ctx, x, by)
	}
	return x.view(by.Account), err
}

// wbwNotifyExpense: a bell notice for everyone in x but who filled it in.
func (s *Store) wbwNotifyExpense(ctx context.Context, x WbwExpense, by Member) {
	who := s.memberLabel(ctx, by.ID)
	done := map[int64]bool{by.Account: true}
	accts := []int64{x.payerAcct}
	for _, p := range x.Parts {
		accts = append(accts, p.Account)
	}
	for _, a := range accts {
		if a <= 0 || done[a] {
			continue
		}
		done[a] = true
		s.wbwNotice(ctx, a, "expense", who, x.Description, x.Event, x.ID)
	}
}

// wbwNotice records a bell notice for acct. For the expense variant the
// numeric payload (count) is the linked expense ID. Older notices use zero.
// SceneNotices decodes it into a typed field before serving the member.
func (s *Store) wbwNotice(ctx context.Context, acct int64, what, who, about string, event, expense int64) {
	if _, err := s.DB.ExecContext(ctx, `INSERT INTO scene_notices(account_id, kind, event_id, band_name, day, what, count, created_at) VALUES (?,?,?,?,?,?,?,?)`,
		acct, "wbw", nullable(event), who, about, what, expense, nowMS()); err == nil {
		s.noticed(acct, 0, 0)
	}
}

func (s *Store) memberLabel(ctx context.Context, id int64) string {
	ps, _ := s.wbwPeople(ctx, []int64{id})
	p := person(ps, id)
	if p.Band == "" {
		return p.Name
	}
	return p.Name + " · " + p.Band
}

// hat: the member by acts as on x (the payer's or the creator's hat it has there).
func (x WbwExpense) hat(by Member) Member {
	switch by.Account {
	case x.payerAcct:
		by.ID = x.Payer.Member
	case x.creatorAcct:
		by.ID = x.creator
	}
	return by
}

// UpdateWbwExpense changes an expense: only its payer or creator, on the
// current rev (ErrConflict otherwise). Participants already in it may stay
// even if they are no longer listed at the event.
func (s *Store) UpdateWbwExpense(ctx context.Context, by Member, id int64, in WbwExpenseIn) (WbwExpense, error) {
	cur, err := s.WbwExpense(ctx, id)
	if err != nil || cur.Deleted {
		return WbwExpense{}, ErrNotFound
	}
	if !s.WbwVisible(ctx, cur, by.Account) {
		return WbwExpense{}, ErrNotFound
	}
	if cur.payerAcct != by.Account && cur.creatorAcct != by.Account {
		return WbwExpense{}, ErrForbidden
	}
	if in.Rev != cur.Rev {
		return WbwExpense{}, ErrConflict
	}
	by = cur.hat(by)
	parts, err := WbwSplit(in)
	if err != nil {
		return WbwExpense{}, err
	}
	e, err := s.SceneEvent(ctx, cur.Event)
	if cur.Event == 0 { // a cost at no event: the payer's band, as when it was added
		var ws int64
		s.DB.QueryRowContext(ctx, `SELECT workspace_id FROM members WHERE id = ?`, cur.Payer.Member).Scan(&ws)
		e, err = WbwNoEvent(ws, "", cur.Day), nil
	}
	if err != nil { // the event is gone: only the people already in it
		e = SceneEvent{ID: -1, Band: -1}
	}
	keep := map[int64]bool{cur.Payer.Member: true}
	for _, p := range cur.Parts {
		keep[p.Member] = true
	}
	if _, err := s.checkWbwPeople(ctx, e, by, in.Payer, parts, keep); err != nil {
		return WbwExpense{}, err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return WbwExpense{}, err
	}
	defer tx.Rollback()
	t := nowMS()
	res, err := tx.ExecContext(ctx, `UPDATE wbw_expenses SET description = ?, amount = ?, mode = ?, payer = ?, updated_by = ?, updated_at = ?, rev = rev + 1
		WHERE id = ? AND rev = ? AND deleted_at IS NULL`, in.Description, in.Amount, in.Mode, in.Payer, by.ID, t, id, in.Rev)
	if err != nil {
		return WbwExpense{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return WbwExpense{}, ErrConflict
	}
	if err := writeWbwParts(ctx, tx, id, parts); err != nil {
		return WbwExpense{}, err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO wbw_log(expense_id, by_member, action, summary, at) VALUES (?,?,?,?,?)`, id, by.ID, "aangepast", wbwSummary(in.Amount, len(parts)), t); err != nil {
		return WbwExpense{}, err
	}
	if err := tx.Commit(); err != nil {
		return WbwExpense{}, err
	}
	x, err := s.WbwExpense(ctx, id)
	return x.view(by.Account), err
}

// DeleteWbwExpense takes an expense out of the balances (payer or creator).
// It stays, struck, for the people involved ("weggehaald door …").
func (s *Store) DeleteWbwExpense(ctx context.Context, by Member, id int64) error {
	cur, err := s.WbwExpense(ctx, id)
	if err != nil || cur.Deleted || !s.WbwVisible(ctx, cur, by.Account) {
		return ErrNotFound
	}
	if cur.payerAcct != by.Account && cur.creatorAcct != by.Account {
		return ErrForbidden
	}
	by = cur.hat(by)
	t := nowMS()
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `UPDATE wbw_expenses SET deleted_by = ?, deleted_at = ?, rev = rev + 1 WHERE id = ?`, by.ID, t, id); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO wbw_log(expense_id, by_member, action, summary, at) VALUES (?,?,?,?,?)`, id, by.ID, "weggehaald", wbwSummary(cur.Amount, len(cur.Parts)), t); err != nil {
		return err
	}
	return tx.Commit()
}

// WbwExpense loads one expense (no viewer fields; see WbwVisible).
func (s *Store) WbwExpense(ctx context.Context, id int64) (WbwExpense, error) {
	xs, err := s.wbwLoad(ctx, `e.id = ?`, id)
	if err != nil {
		return WbwExpense{}, err
	}
	if len(xs) == 0 {
		return WbwExpense{}, ErrNotFound
	}
	return xs[0], nil
}

// wbwLoad loads expenses matching where (newest first) with their parts,
// people and log.
func (s *Store) wbwLoad(ctx context.Context, where string, args ...any) ([]WbwExpense, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT e.id, coalesce(e.event_id, 0), coalesce((SELECT workspace_id FROM events WHERE id=e.event_id), 0), e.event_label, e.day, e.description, e.amount, e.mode, e.payer, e.created_by,
		coalesce(e.updated_by, 0), coalesce(e.Deleted_by, 0), e.Deleted_at IS NOT NULL, e.updated_at, e.rev FROM wbw_expenses e WHERE `+where+` ORDER BY e.day DESC, e.id DESC`, args...)
	if err != nil {
		return nil, err
	}
	type raw struct {
		x                   WbwExpense
		payer, by, upd, del int64
	}
	var rs []raw
	idx := map[int64]int{}
	for rows.Next() {
		var r raw
		if err := rows.Scan(&r.x.ID, &r.x.Event, &r.x.EventWorkspace, &r.x.EventLabel, &r.x.Day, &r.x.Description, &r.x.Amount, &r.x.Mode, &r.payer, &r.by, &r.upd, &r.del,
			&r.x.Deleted, &r.x.UpdatedAt, &r.x.Rev); err != nil {
			rows.Close()
			return nil, err
		}
		idx[r.x.ID] = len(rs)
		rs = append(rs, r)
	}
	rows.Close()
	if len(rs) == 0 {
		return nil, nil
	}
	ids := make([]any, 0, len(rs))
	members := []int64{}
	for _, r := range rs {
		ids = append(ids, r.x.ID)
		members = append(members, r.payer, r.by, r.upd, r.del)
	}
	in := `(?` + strings.Repeat(",?", len(ids)-1) + `)`
	type rawPart struct {
		exp, member, weight, amount int64
	}
	var parts []rawPart
	prow, err := s.DB.QueryContext(ctx, `SELECT expense_id, member_id, weight, amount FROM wbw_parts WHERE expense_id IN `+in+` ORDER BY expense_id, member_id`, ids...)
	if err != nil {
		return nil, err
	}
	for prow.Next() {
		var p rawPart
		if err := prow.Scan(&p.exp, &p.member, &p.weight, &p.amount); err != nil {
			prow.Close()
			return nil, err
		}
		parts = append(parts, p)
		members = append(members, p.member)
	}
	prow.Close()
	type rawLog struct {
		exp, by int64
		l       WbwLog
	}
	var logs []rawLog
	lrow, err := s.DB.QueryContext(ctx, `SELECT expense_id, by_member, action, summary, at FROM wbw_log WHERE expense_id IN `+in+` ORDER BY id`, ids...)
	if err != nil {
		return nil, err
	}
	for lrow.Next() {
		var l rawLog
		if err := lrow.Scan(&l.exp, &l.by, &l.l.Action, &l.l.Summary, &l.l.At); err != nil {
			lrow.Close()
			return nil, err
		}
		logs = append(logs, l)
		members = append(members, l.by)
	}
	lrow.Close()
	ps, err := s.wbwPeople(ctx, members)
	if err != nil {
		return nil, err
	}
	label := func(id int64) string {
		if id == 0 {
			return ""
		}
		p := person(ps, id)
		return p.Name + " · " + p.Band
	}
	for i := range rs {
		r := &rs[i]
		r.x.Payer = person(ps, r.payer)
		r.x.payerAcct = r.x.Payer.Account
		r.x.creatorAcct, r.x.creator = person(ps, r.by).Account, r.by
		r.x.CreatedBy, r.x.UpdatedBy, r.x.DeletedBy = label(r.by), label(r.upd), label(r.del)
		r.x.Parts = []WbwPart{}
	}
	for _, p := range parts {
		r := &rs[idx[p.exp]]
		r.x.Parts = append(r.x.Parts, WbwPart{WbwPerson: person(ps, p.member), Weight: p.weight, Amount: p.amount})
	}
	for _, l := range logs {
		r := &rs[idx[l.exp]]
		l.l.By = label(l.by)
		r.x.Log = append(r.x.Log, l.l)
	}
	out := make([]WbwExpense, len(rs))
	for i, r := range rs {
		out[i] = r.x
	}
	return out, nil
}

// accountMembers: every member id of an account (removed ones too).
const accountMembers = `SELECT id FROM members WHERE account_id = ? UNION ALL SELECT -id FROM scene_people WHERE account_id=?`

// EventPotCost is a reference to an actual cost in the band's ledger.
// It is never a personal expense or part of anybody's personal balance.
type EventPotCost struct {
	ID          int64  `json:"id"`
	Description string `json:"description"`
	Amount      int64  `json:"amount"`
	Payer       string `json:"payer"`
}

// EventPotCosts only for a lid of the host band, even if somebody from
// another band was present or can see the evening through another hat.
func (s *Store) EventPotCosts(ctx context.Context, m Member, e SceneEvent) ([]EventPotCost, error) {
	if m.Tier != TierLid || e.Band == 0 || e.Band != m.Workspace.ID || e.ID == 0 {
		return nil, nil
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT p.id,p.description,p.amount,
		CASE WHEN p.holder=0 THEN 'De pot' ELSE coalesce(a.display_name,'oud lid') END
		FROM pot_entries p LEFT JOIN members a ON a.id=p.holder AND a.workspace_id=p.workspace_id
		WHERE p.workspace_id=? AND p.event_id=? AND p.kind='kosten' ORDER BY p.id`, e.Band, e.ID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []EventPotCost
	for rows.Next() {
		var cost EventPotCost
		if err := rows.Scan(&cost.ID, &cost.Description, &cost.Amount, &cost.Payer); err != nil {
			return nil, err
		}
		out = append(out, cost)
	}
	return out, rows.Err()
}

// WbwEventExpenses: the expenses at event ev that acct may see.
func (s *Store) WbwEventExpenses(ctx context.Context, ev, acct int64) ([]WbwExpense, error) {
	xs, err := s.wbwLoad(ctx, `e.event_id = ?`, ev)
	if err != nil {
		return nil, err
	}
	out := []WbwExpense{}
	for _, x := range xs {
		if s.WbwVisible(ctx, x, acct) {
			out = append(out, x.view(acct))
		}
	}
	return out, nil
}

// wbwInvolved: every expense acct paid or shares (deleted ones too).
func (s *Store) wbwInvolved(ctx context.Context, acct int64) ([]WbwExpense, error) {
	return s.wbwLoad(ctx, `e.payer IN (`+accountMembers+`) OR e.id IN (SELECT expense_id FROM wbw_parts WHERE member_id IN (`+accountMembers+`))`, acct, acct, acct, acct)
}

// ---------- Betalingen ----------

// WbwPayment is a Betaling as one of its sides sees it.
type WbwPayment struct {
	ID         int64     `json:"id"`
	From       WbwPerson `json:"from"`
	To         WbwPerson `json:"to"`
	Amount     int64     `json:"amount"`
	Note       string    `json:"note,omitempty"`
	State      string    `json:"state"` // open | klopt | klopt_niet
	CreatedBy  string    `json:"created_by"`
	CreatedAt  int64     `json:"created_at"`
	FromMe     bool      `json:"from_me"`               // the viewer paid
	Mine       bool      `json:"mine,omitempty"`        // the viewer recorded it (may remove it)
	CanConfirm bool      `json:"can_confirm,omitempty"` // the other side: klopt / klopt niet

	creatorAcct int64
}

// counts: an open or confirmed Betaling moves balances; a disputed one not.
func (p WbwPayment) counts() bool { return p.State != "klopt_niet" }

// wbwPayments: acct's Betalingen (either side), newest first.
func (s *Store) wbwPayments(ctx context.Context, acct int64) ([]WbwPayment, error) {
	return s.wbwPaymentsWhere(ctx, acct, `deleted_at IS NULL AND (from_member IN (`+accountMembers+`) OR to_member IN (`+accountMembers+`))`, acct, acct, acct, acct)
}

func (s *Store) wbwPaymentsWhere(ctx context.Context, acct int64, where string, args ...any) ([]WbwPayment, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id, from_member, to_member, amount, note, state, created_by, created_at FROM wbw_payments WHERE `+where+` ORDER BY id DESC`, args...)
	if err != nil {
		return nil, err
	}
	type raw struct {
		p            WbwPayment
		from, to, by int64
	}
	var rs []raw
	var ids []int64
	for rows.Next() {
		var r raw
		if err := rows.Scan(&r.p.ID, &r.from, &r.to, &r.p.Amount, &r.p.Note, &r.p.State, &r.by, &r.p.CreatedAt); err != nil {
			rows.Close()
			return nil, err
		}
		rs = append(rs, r)
		ids = append(ids, r.from, r.to, r.by)
	}
	rows.Close()
	ps, err := s.wbwPeople(ctx, ids)
	if err != nil {
		return nil, err
	}
	out := []WbwPayment{}
	for _, r := range rs {
		p := r.p
		p.From, p.To = person(ps, r.from), person(ps, r.to)
		by := person(ps, r.by)
		p.CreatedBy, p.creatorAcct = by.Name+" · "+by.Band, by.Account
		p.FromMe = p.From.Account == acct
		p.Mine = by.Account == acct
		p.CanConfirm = !p.Mine && (p.From.Account == acct || p.To.Account == acct)
		out = append(out, p)
	}
	return out, nil
}

// WbwPayment loads one Betaling for acct (ErrNotFound unless a side of it).
func (s *Store) WbwPayment(ctx context.Context, acct, id int64) (WbwPayment, error) {
	ps, err := s.wbwPaymentsWhere(ctx, acct, `id = ? AND deleted_at IS NULL`, id)
	if err != nil {
		return WbwPayment{}, err
	}
	if len(ps) == 0 || ps[0].From.Account != acct && ps[0].To.Account != acct {
		return WbwPayment{}, ErrNotFound
	}
	return ps[0], nil
}

// CreateWbwPayment records "from betaalt amount aan to"; by is one of the
// two (its member is one side), other the counterpart it saw in its
// balances. Refused (ErrNotFound) when the other is not someone by shares a
// balance history with, or blocked by.
func (s *Store) CreateWbwPayment(ctx context.Context, by Member, other int64, iPay bool, amount int64, note string) (WbwPayment, error) {
	ov, err := s.WbwOverview(ctx, by.Account, 0)
	if err != nil {
		return WbwPayment{}, err
	}
	known := false
	var oacct int64
	for _, c := range ov.known {
		if c.Member == other {
			known, oacct = true, c.Account
		}
	}
	if !known || s.BlockedBy(ctx, oacct, by.Account) {
		return WbwPayment{}, ErrNotFound
	}
	// If the caller paid for a personal evening, settle as that same person
	// even when recording the payment with a band open.
	for _, x := range ov.Expenses {
		if x.payerAcct != by.Account || x.Payer.Member >= 0 || x.Deleted {
			continue
		}
		for _, p := range x.Parts {
			if p.Member == other {
				by.ID = x.Payer.Member
			}
		}
	}
	if by.Tier == TierHome {
		if err := s.DB.QueryRowContext(ctx, `SELECT -id FROM scene_people WHERE account_id=?`, by.Account).Scan(&by.ID); err != nil {
			return WbwPayment{}, ErrNotFound
		}
	}
	from, to := other, by.ID
	if iPay {
		from, to = by.ID, other
	}
	res, err := s.DB.ExecContext(ctx, `INSERT INTO wbw_payments(from_member, to_member, amount, note, created_by, created_at) VALUES (?,?,?,?,?,?)`,
		from, to, amount, note, by.ID, nowMS())
	if err != nil {
		return WbwPayment{}, err
	}
	id, _ := res.LastInsertId()
	s.wbwNotice(ctx, oacct, "payment", s.memberLabel(ctx, by.ID), "€ "+euros(amount), 0, 0)
	return s.WbwPayment(ctx, by.Account, id)
}

// DecideWbwPayment: the other side says klopt (ok) or klopt niet.
func (s *Store) DecideWbwPayment(ctx context.Context, acct, id int64, ok bool) (WbwPayment, error) {
	p, err := s.WbwPayment(ctx, acct, id)
	if err != nil {
		return p, err
	}
	if !p.CanConfirm {
		return p, ErrForbidden
	}
	state := "klopt_niet"
	if ok {
		state = "klopt"
	}
	if _, err := s.DB.ExecContext(ctx, `UPDATE wbw_payments SET state = ?, decided_at = ? WHERE id = ?`, state, nowMS(), id); err != nil {
		return p, err
	}
	me := p.From
	if !p.FromMe {
		me = p.To
	}
	s.wbwNotice(ctx, p.creatorAcct, state, me.Name+" · "+me.Band, "€ "+euros(p.Amount), 0, 0)
	return s.WbwPayment(ctx, acct, id)
}

// DeleteWbwPayment: who recorded it takes it back.
func (s *Store) DeleteWbwPayment(ctx context.Context, acct, id int64) error {
	p, err := s.WbwPayment(ctx, acct, id)
	if err != nil {
		return err
	}
	if !p.Mine {
		return ErrForbidden
	}
	_, err = s.DB.ExecContext(ctx, `UPDATE wbw_payments SET deleted_at = ? WHERE id = ?`, nowMS(), id)
	return err
}

// ---------- the overview: balances, the red flag, suggestions ----------

// WbwBalance: the viewer's balance with one person (the member it saw).
// Positive: they owe the viewer; negative: the viewer owes them.
type WbwBalance struct {
	WbwPerson
	Balance int64 `json:"balance"`
	Red     bool  `json:"red,omitempty"` // they owe the viewer at least the threshold
	// PayTo: their own account number when the viewer owes them (WbwPayTo,
	// the read handler only); NoIBAN when they have none.
	PayTo  *PayTo `json:"pay_to,omitempty"`
	NoIBAN bool   `json:"no_iban,omitempty"`
}

// WbwSuggestion is a suggested Betaling: the viewer pays (FromMe) or is paid.
type WbwSuggestion struct {
	Other  WbwPerson `json:"other"`
	FromMe bool      `json:"from_me"`
	Amount int64     `json:"amount"`
}

// WbwBand is the viewer's running balance in one of their bands
// (Verrekenen, DESIGN §10.6): the band's own costs and Betalingen count
// there, not between people here.
type WbwBand struct {
	Name    string `json:"name"`
	Slug    string `json:"slug"`
	Balance int64  `json:"balance"` // + the band owes me, − I owe
}

// WbwView is the overview for one person.
type WbwView struct {
	Total       int64           `json:"total"`     // + owed to me, − I owe, over everyone and my bands
	Bands       []WbwBand       `json:"bands"`     // my stand per band (non-zero only)
	Threshold   int64           `json:"threshold"` // the red flag, cents
	Red         bool            `json:"red,omitempty"`
	People      []WbwBalance    `json:"people"`
	Suggestions []WbwSuggestion `json:"suggestions"`
	Payments    []WbwPayment    `json:"payments"`
	Expenses    []WbwExpense    `json:"expenses"`
	AskIBAN     bool            `json:"ask_iban,omitempty"` // someone owes the viewer, who has no account number yet

	known []WbwPerson // everyone with a history with the viewer (Betaling targets)
}

// WbwOverview works out acct's balances with everyone, the red flags (from
// threshold cents; 0 = none) and the fewest payments for the viewer.
func (s *Store) WbwOverview(ctx context.Context, acct, threshold int64) (WbwView, error) {
	v := WbwView{Threshold: threshold, Bands: []WbwBand{}, People: []WbwBalance{}, Suggestions: []WbwSuggestion{}, Expenses: []WbwExpense{}}
	xs, err := s.wbwInvolved(ctx, acct)
	if err != nil {
		return v, err
	}
	pays, err := s.wbwPayments(ctx, acct)
	if err != nil {
		return v, err
	}
	// The band's own money (every person in it a band person of one band)
	// counts in that band's running balance (Band → Pot, Verrekenen), not
	// between people here.
	ids := []int64{}
	for _, x := range xs {
		ids = append(ids, x.Payer.Member)
		for _, p := range x.Parts {
			ids = append(ids, p.Member)
		}
	}
	for _, p := range pays {
		ids = append(ids, p.From.Member, p.To.Member)
	}
	hats, err := s.bandHats(ctx, ids)
	if err != nil {
		return v, err
	}
	inBand := func(ms ...int64) bool {
		ws := hats[ms[0]]
		for _, m := range ms {
			if hats[m] == 0 || hats[m] != ws {
				return false
			}
		}
		return true
	}
	bal := map[int64]int64{}
	who := map[int64]WbwPerson{}
	note := func(p WbwPerson, d int64) {
		if p.Account == acct {
			return
		}
		if _, ok := who[p.Member]; !ok {
			who[p.Member] = p
			v.known = append(v.known, p)
		}
		bal[p.Member] += d
	}
	for _, x := range xs {
		if s.WbwVisible(ctx, x, acct) && len(v.Expenses) < 100 {
			v.Expenses = append(v.Expenses, x.view(acct))
		}
		if x.Deleted {
			continue
		}
		ms := []int64{x.Payer.Member}
		for _, p := range x.Parts {
			ms = append(ms, p.Member)
		}
		band := inBand(ms...)
		for _, p := range x.Parts {
			a := p.Amount
			if band {
				a = 0
			}
			switch {
			case x.payerAcct == acct && p.Account != acct:
				note(p.WbwPerson, a)
			case p.Account == acct && x.payerAcct != acct:
				note(x.Payer, -a)
			}
		}
	}
	// A Betaling between two people of one band counts in that band, unless
	// the two share a cost outside it: then it settles that, here.
	shared := map[int64]map[int64]bool{} // other account → bands of shared costs (0: outside any band)
	for _, x := range xs {
		if x.Deleted {
			continue
		}
		ms := []int64{x.Payer.Member}
		accts := []int64{x.payerAcct}
		for _, p := range x.Parts {
			ms = append(ms, p.Member)
			accts = append(accts, p.Account)
		}
		ws := int64(0)
		if inBand(ms...) {
			ws = hats[x.Payer.Member]
		}
		for _, a := range accts {
			if a != acct {
				if shared[a] == nil {
					shared[a] = map[int64]bool{}
				}
				shared[a][ws] = true
			}
		}
	}
	payInBand := func(p WbwPayment) bool {
		if !inBand(p.From.Member, p.To.Member) {
			return false
		}
		other := p.From.Account
		if p.FromMe {
			other = p.To.Account
		}
		for ws := range shared[other] {
			if ws != hats[p.From.Member] {
				return false
			}
		}
		return true
	}
	for _, p := range pays {
		d := p.Amount
		if !p.counts() || payInBand(p) {
			d = 0
		}
		if p.FromMe {
			note(p.To, d)
		} else {
			note(p.From, -d)
		}
	}
	for i := range v.Expenses {
		x := &v.Expenses[i]
		ms := []int64{x.Payer.Member}
		for _, p := range x.Parts {
			ms = append(ms, p.Member)
		}
		if inBand(ms...) {
			x.InBand = x.Payer.Band
		}
	}
	v.Payments = pays
	net := map[int64]int64{}
	for m, b := range bal {
		v.Total += b
		if b == 0 {
			continue // beyond what's needed: only people you have a balance with
		}
		net[m] = -b
		v.People = append(v.People, WbwBalance{WbwPerson: who[m], Balance: b, Red: threshold > 0 && b >= threshold})
	}
	sort.Slice(v.People, func(i, j int) bool {
		if v.People[i].Balance != v.People[j].Balance {
			return v.People[i].Balance < v.People[j].Balance
		}
		return v.People[i].Member < v.People[j].Member
	})
	v.Red = threshold > 0 && v.Total <= -threshold
	if v.Bands, err = s.myBandStands(ctx, acct); err != nil {
		return v, err
	}
	outside := v.Total
	for _, b := range v.Bands {
		v.Total += b.Balance
	}
	if v.Red {
		net[0] = outside // the viewer (members are > 0)
		for _, t := range pot.Settle(net) {
			if t.From == 0 {
				v.Suggestions = append(v.Suggestions, WbwSuggestion{Other: who[t.To], FromMe: true, Amount: t.Amount})
			}
		}
	}
	for _, b := range v.People {
		if b.Red {
			v.Suggestions = append(v.Suggestions, WbwSuggestion{Other: b.WbwPerson, Amount: b.Balance})
		}
	}
	return v, nil
}

// bandHats: of the given members, the band of each that is a band person
// there (not aanhang or wacht; removed members too). Others are absent.
func (s *Store) bandHats(ctx context.Context, ids []int64) (map[int64]int64, error) {
	out := map[int64]int64{}
	seen := map[int64]bool{}
	args := []any{}
	for _, id := range ids {
		if id > 0 && !seen[id] {
			seen[id] = true
			args = append(args, id)
		}
	}
	if len(args) == 0 {
		return out, nil
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT id, workspace_id FROM members WHERE tier NOT IN ('aanhang', 'wacht') AND id IN (?`+strings.Repeat(",?", len(args)-1)+`)`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var m, ws int64
		if err := rows.Scan(&m, &ws); err != nil {
			return nil, err
		}
		out[m] = ws
	}
	return out, rows.Err()
}

// myBandStands: acct's running balance in each band where it is a lid or
// invaller now, non-zero only, by band name.
func (s *Store) myBandStands(ctx context.Context, acct int64) ([]WbwBand, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT m.id, w.id, w.name, coalesce(w.slug, '') FROM members m JOIN workspaces w ON w.id = m.workspace_id
		WHERE m.account_id = ? AND m.removed_at IS NULL AND m.tier IN ('lid', 'invaller') AND m.coach = 0 ORDER BY w.name, w.id`, acct)
	if err != nil {
		return nil, err
	}
	type hat struct {
		m, ws      int64
		name, slug string
	}
	var hs []hat
	for rows.Next() {
		var h hat
		if err := rows.Scan(&h.m, &h.ws, &h.name, &h.slug); err != nil {
			rows.Close()
			return nil, err
		}
		hs = append(hs, h)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	out := []WbwBand{}
	for _, h := range hs {
		b, err := s.BandBalance(ctx, h.ws, h.m)
		if err != nil {
			return nil, err
		}
		if b != 0 {
			out = append(out, WbwBand{Name: h.name, Slug: h.slug, Balance: b})
		}
	}
	return out, nil
}

// WbwThreshold: band ws's red flag (cents).
func (s *Store) WbwThreshold(ctx context.Context, ws int64) int64 {
	var v int64
	if err := s.DB.QueryRowContext(ctx, `SELECT wbw_red FROM workspaces WHERE id = ?`, ws).Scan(&v); err != nil {
		return 3000
	}
	return v
}

// SetWbwThreshold sets band ws's red flag (cents, 0 = off).
func (s *Store) SetWbwThreshold(ctx context.Context, ws, cents int64) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE workspaces SET wbw_red = ? WHERE id = ?`, cents, ws)
	return err
}

package store

import (
	"context"
	"database/sql"
	"errors"
	"sort"

	"github.com/stronk-dev/akkoord/internal/pot"
)

// Verrekenen (DESIGN §10.6): one running balance per person per band, over
// the pot's ledger (gages with an invaller's fee, costs, room rent, shared
// costs, verrekend), the band's own Wie betaalde wat (an expense or a
// Betaling between the band's people only: an outing, strings, a taxi) and
// the transfers marked Betaald. Verrekenen suggests the fewest transfers
// (pot.Fewest; the pot pays out no more than it holds); a lid sends them, or lets the balance run on. The receiver
// marks a transfer Betaald (a lid for the pot); only then does it move the
// balance. Akkoord moves no money, links no payment service and stores no
// bank details here.

// ErrSettleChanged: the balances moved since the suggestion was shown.
var ErrSettleChanged = errors.New("balances changed")

// Settlement is one proposed or paid transfer, as the viewer sees it.
type Settlement struct {
	ID        int64  `json:"id"`
	From      int64  `json:"from"` // 0 = the pot
	To        int64  `json:"to"`   // 0 = the pot
	FromName  string `json:"from_name"`
	ToName    string `json:"to_name"`
	Amount    int64  `json:"amount"`
	State     string `json:"state"` // open | betaald
	CreatedBy string `json:"created_by,omitempty"`
	CreatedAt int64  `json:"created_at"`
	PaidBy    string `json:"paid_by,omitempty"`
	PaidAt    int64  `json:"paid_at,omitempty"`
	// CanPay: the viewer receives it (or it is for the pot and the viewer
	// is a lid) and may mark it Betaald.
	CanPay bool `json:"can_pay,omitempty"`
	// PayTo: the receiver's own account number, only for the viewer who
	// pays it (PotPayTo, the read handler); NoIBAN when they have none.
	PayTo  *PayTo `json:"pay_to,omitempty"`
	NoIBAN bool   `json:"no_iban,omitempty"`
}

// BandMoney is the Verrekenen part of the Pot view.
type BandMoney struct {
	// Suggestion: the fewest transfers for the balances as they are (lid only).
	Suggestion []pot.Transfer `json:"suggestion"`
	// Open: transfers sent and not yet marked Betaald (an invaller: theirs).
	Open []Settlement `json:"open"`
	// Paid: the latest transfers marked Betaald (at most 20; an invaller: theirs).
	Paid []Settlement `json:"paid"`
	// Stale: open transfers exist but would no longer bring everyone to
	// zero (something was added since): a lid verrekent again.
	Stale bool `json:"stale,omitempty"`
	// AskIBAN: someone owes the viewer an open transfer and the viewer has
	// no account number yet (PotPayTo).
	AskIBAN bool `json:"ask_iban,omitempty"`
}

// bandPeople: the members whose money is the band's: everyone but aanhang
// and wacht (removed members too, they may still owe).
const bandPeople = `SELECT id FROM members WHERE workspace_id = ? AND tier NOT IN ('aanhang', 'wacht')`

// bandBooks: the band's own Wie betaalde wat (expenses whose payer and
// every participant are band people, and Betalingen between band people
// that count) and the transfers marked Betaald.
func (s *Store) bandBooks(ctx context.Context, ws int64) (spent []pot.Spent, pays, paid []pot.Moved, err error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT e.id, e.payer, p.member_id, p.amount FROM wbw_expenses e JOIN wbw_parts p ON p.expense_id = e.id
		WHERE e.deleted_at IS NULL AND e.payer IN (`+bandPeople+`)
		  AND NOT EXISTS (SELECT 1 FROM wbw_parts q WHERE q.expense_id = e.id AND q.member_id NOT IN (`+bandPeople+`))
		ORDER BY e.id, p.member_id`, ws, ws)
	if err != nil {
		return nil, nil, nil, err
	}
	last := int64(-1)
	for rows.Next() {
		var id, payer, m, a int64
		if err := rows.Scan(&id, &payer, &m, &a); err != nil {
			rows.Close()
			return nil, nil, nil, err
		}
		if id != last {
			spent = append(spent, pot.Spent{Payer: payer, Parts: map[int64]int64{}})
			last = id
		}
		spent[len(spent)-1].Parts[m] += a
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, nil, nil, err
	}
	moves := func(q string, args ...any) ([]pot.Moved, error) {
		rows, err := s.DB.QueryContext(ctx, q, args...)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		var out []pot.Moved
		for rows.Next() {
			var m pot.Moved
			if err := rows.Scan(&m.From, &m.To, &m.Amount); err != nil {
				return nil, err
			}
			out = append(out, m)
		}
		return out, rows.Err()
	}
	// A Betaling between two band people counts here unless the two share a
	// cost outside this band (a jam with another band, an aanhang at the
	// table): then it settles that, between them in Wie betaalde wat.
	if pays, err = moves(`WITH bp AS (`+bandPeople+`)
		SELECT p.from_member, p.to_member, p.amount FROM wbw_payments p
		WHERE p.deleted_at IS NULL AND p.state <> 'klopt_niet' AND p.from_member IN (SELECT id FROM bp) AND p.to_member IN (SELECT id FROM bp)
		  AND NOT EXISTS (SELECT 1 FROM wbw_expenses e WHERE e.deleted_at IS NULL
		    AND (e.payer_account = p.from_account OR e.id IN (SELECT expense_id FROM wbw_parts WHERE account_id = p.from_account))
		    AND (e.payer_account = p.to_account OR e.id IN (SELECT expense_id FROM wbw_parts WHERE account_id = p.to_account))
		    AND (e.payer NOT IN (SELECT id FROM bp) OR EXISTS (SELECT 1 FROM wbw_parts q WHERE q.expense_id = e.id AND q.member_id NOT IN (SELECT id FROM bp))))`, ws); err != nil {
		return nil, nil, nil, err
	}
	paid, err = moves(`SELECT from_member, to_member, amount FROM settlements WHERE workspace_id = ? AND state = 'betaald'`, ws)
	return spent, pays, paid, err
}

// running: band ws's running balance per member (0 = the pot) from the
// ledger's result, the parts that came from the band's Wie betaalde wat and
// from transfers marked Betaald, and what the pot holds after those.
type running struct {
	Balance, Wbw, Paid map[int64]int64
	Kas                int64
}

func (s *Store) bandRunning(ctx context.Context, ws int64, r pot.Result) (running, error) {
	spent, pays, paid, err := s.bandBooks(ctx, ws)
	if err != nil {
		return running{}, err
	}
	out := running{
		Balance: pot.Running(r.Balance, spent, append(append([]pot.Moved{}, pays...), paid...)),
		Wbw:     pot.Running(nil, spent, pays),
		Paid:    pot.Running(nil, nil, paid),
		Kas:     r.Held[pot.PotKey],
	}
	for _, m := range paid {
		if m.To == pot.PotKey {
			out.Kas += m.Amount
		}
		if m.From == pot.PotKey {
			out.Kas -= m.Amount
		}
	}
	return out, nil
}

// BandBalance: member m's running balance in its band (+ is owed, − owes).
func (s *Store) BandBalance(ctx context.Context, ws, member int64) (int64, error) {
	es, err := s.potEntries(ctx, ws)
	if err != nil {
		return 0, err
	}
	r, err := work(es)
	if err != nil {
		return 0, err
	}
	run, err := s.bandRunning(ctx, ws, r)
	return run.Balance[member], err
}

func (s *Store) settlements(ctx context.Context, ws int64, names map[int64]string, where string, args ...any) ([]Settlement, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id, from_member, to_member, amount, state, coalesce(created_by, 0), created_at, coalesce(paid_by, 0), coalesce(paid_at, 0)
		FROM settlements WHERE workspace_id = ? AND `+where, append([]any{ws}, args...)...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Settlement{}
	for rows.Next() {
		var x Settlement
		var by, paid int64
		if err := rows.Scan(&x.ID, &x.From, &x.To, &x.Amount, &x.State, &by, &x.CreatedAt, &paid, &x.PaidAt); err != nil {
			return nil, err
		}
		x.FromName, x.ToName = nameOr(names, x.From), nameOr(names, x.To)
		if by != 0 {
			x.CreatedBy = nameOr(names, by)
		}
		if paid != 0 {
			x.PaidBy = nameOr(names, paid)
		}
		out = append(out, x)
	}
	return out, rows.Err()
}

func nameOr(names map[int64]string, id int64) string {
	if n, ok := names[id]; ok {
		return n
	}
	return "oud lid"
}

// bandMoney fills the Verrekenen part of m's Pot view from the running
// balances (lid: everything; invaller: only transfers they are in).
func (s *Store) bandMoney(ctx context.Context, m Member, lid bool, r running, names map[int64]string) (BandMoney, error) {
	run := r.Balance
	ws := m.Workspace.ID
	bm := BandMoney{Suggestion: []pot.Transfer{}}
	var err error
	if bm.Open, err = s.settlements(ctx, ws, names, `state = 'open' ORDER BY id`); err != nil {
		return bm, err
	}
	if bm.Paid, err = s.settlements(ctx, ws, names, `state = 'betaald' ORDER BY paid_at DESC, id DESC LIMIT 20`); err != nil {
		return bm, err
	}
	if len(bm.Open) > 0 {
		// Stale: after the open transfers, something could still be settled
		// (the pot's debt beyond its kas runs on and does not count).
		after, kas := map[int64]int64{}, r.Kas
		for k, v := range run {
			after[k] = v
		}
		for _, o := range bm.Open {
			after[o.From] += o.Amount
			after[o.To] -= o.Amount
			if o.To == pot.PotKey {
				kas += o.Amount
			}
			if o.From == pot.PotKey {
				kas -= o.Amount
			}
		}
		bm.Stale = len(pot.FewestFromPot(after, kas)) > 0
	}
	mine := func(xs []Settlement) []Settlement {
		out := []Settlement{}
		for _, x := range xs {
			x.CanPay = x.State == "open" && (x.To == m.ID || x.To == pot.PotKey && lid)
			if lid || x.From == m.ID || x.To == m.ID {
				out = append(out, x)
			}
		}
		return out
	}
	bm.Open, bm.Paid = mine(bm.Open), mine(bm.Paid)
	if lid {
		bm.Suggestion = pot.FewestFromPot(run, r.Kas)
	} else {
		bm.Stale = false
	}
	return bm, nil
}

// Verrekenen: a lid sends the fewest transfers for the balances as they are
// now. shown is the suggestion the lid saw; when the balances moved since,
// nothing is written and ErrSettleChanged returned. Earlier open transfers
// are replaced. Returns the new open transfers.
func (s *Store) Verrekenen(ctx context.Context, m Member, shown []pot.Transfer) ([]Settlement, error) {
	ws := m.Workspace.ID
	es, err := s.potEntries(ctx, ws)
	if err != nil {
		return nil, err
	}
	r, err := work(es)
	if err != nil {
		return nil, err
	}
	run, err := s.bandRunning(ctx, ws, r)
	if err != nil {
		return nil, err
	}
	want := pot.FewestFromPot(run.Balance, run.Kas)
	if len(want) == 0 || !sameTransfers(want, shown) {
		return nil, ErrSettleChanged
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `DELETE FROM settlements WHERE workspace_id = ? AND state = 'open'`, ws); err != nil {
		return nil, err
	}
	now := nowMS()
	for _, t := range want {
		if _, err := tx.ExecContext(ctx, `INSERT INTO settlements(workspace_id, from_member, to_member, amount, created_by, created_at) VALUES (?,?,?,?,?,?)`,
			ws, t.From, t.To, t.Amount, m.ID, now); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	names, err := s.potNames(ctx, ws)
	if err != nil {
		return nil, err
	}
	open, err := s.settlements(ctx, ws, names, `state = 'open' ORDER BY id`)
	if err != nil {
		return nil, err
	}
	for _, x := range open {
		for _, side := range []int64{x.From, x.To} {
			if side != pot.PotKey && side != m.ID {
				s.settleNotice(ctx, side, "verrekenen", m.Workspace, x.Amount)
			}
		}
	}
	return open, nil
}

func sameTransfers(a, b []pot.Transfer) bool {
	if len(a) != len(b) {
		return false
	}
	key := func(ts []pot.Transfer) []pot.Transfer {
		out := append([]pot.Transfer(nil), ts...)
		sort.Slice(out, func(i, j int) bool {
			if out[i].From != out[j].From {
				return out[i].From < out[j].From
			}
			if out[i].To != out[j].To {
				return out[i].To < out[j].To
			}
			return out[i].Amount < out[j].Amount
		})
		return out
	}
	x, y := key(a), key(b)
	for i := range x {
		if x[i] != y[i] {
			return false
		}
	}
	return true
}

// PaySettlement: the receiver marks an open transfer Betaald (a lid for
// the pot). ErrNotFound when it is not open in m's band or not theirs to
// mark.
func (s *Store) PaySettlement(ctx context.Context, m Member, id int64) (Settlement, error) {
	ws := m.Workspace.ID
	var to, from, amount int64
	err := s.DB.QueryRowContext(ctx, `SELECT from_member, to_member, amount FROM settlements WHERE id = ? AND workspace_id = ? AND state = 'open'`, id, ws).Scan(&from, &to, &amount)
	if errors.Is(err, sql.ErrNoRows) {
		return Settlement{}, ErrNotFound
	}
	if err != nil {
		return Settlement{}, err
	}
	lid := m.Tier == TierLid || m.Tier == ""
	if to != m.ID && !(to == pot.PotKey && lid) {
		return Settlement{}, ErrNotFound
	}
	res, err := s.DB.ExecContext(ctx, `UPDATE settlements SET state = 'betaald', paid_by = ?, paid_at = ? WHERE id = ? AND state = 'open'`, m.ID, nowMS(), id)
	if err != nil {
		return Settlement{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return Settlement{}, ErrNotFound
	}
	if from != pot.PotKey && from != m.ID {
		s.settleNotice(ctx, from, "betaald", m.Workspace, amount)
	}
	names, err := s.potNames(ctx, ws)
	if err != nil {
		return Settlement{}, err
	}
	xs, err := s.settlements(ctx, ws, names, `id = ?`, id)
	if err != nil || len(xs) == 0 {
		return Settlement{}, err
	}
	return xs[0], nil
}

// DeleteSettlement: a lid withdraws an open transfer. A paid one stays.
func (s *Store) DeleteSettlement(ctx context.Context, ws, id int64) error {
	res, err := s.DB.ExecContext(ctx, `DELETE FROM settlements WHERE id = ? AND workspace_id = ? AND state = 'open'`, id, ws)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// settleNotice: a bell notice (kind wbw) for the person behind member:
// what is verrekenen (a transfer with you was sent) or betaald (your
// transfer was marked Betaald); about is the amount, never a name or note.
// The band rides along (workspace_id) so the bell, push and mail open its Pot.
func (s *Store) settleNotice(ctx context.Context, member int64, what string, band Workspace, amount int64) {
	var acct int64
	if err := s.DB.QueryRowContext(ctx, `SELECT coalesce(account_id, 0) FROM members WHERE id = ? AND removed_at IS NULL`, member).Scan(&acct); err != nil || acct == 0 {
		return
	}
	if _, err := s.DB.ExecContext(ctx, `INSERT INTO scene_notices(account_id, kind, workspace_id, band_name, day, what, count, created_at) VALUES (?,?,?,?,?,?,0,?)`,
		acct, "wbw", band.ID, band.Name, "€ "+euros(amount), what, nowMS()); err == nil {
		s.noticed(acct, 0, 0)
	}
}

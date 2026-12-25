package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"sort"
	"strings"

	"github.com/stronk-dev/akkoord/internal/pot"
)

// The band pot (DESIGN §10.6): a ledger of income (a gage per gig), costs
// (room rent, gear, a studio, driving) and settlements (verrekend), with
// per-member balances worked out by internal/pot. Money is band-internal: a
// lid sees everything, an invaller only the lines they are in (and only
// their own part of them), aanhang nothing. Akkoord moves no money.

// PotShare is one participant of an entry. Member 0 is the pot. Amount is
// derived: what this account is entitled to (income) or bears (costs).
type PotShare struct {
	Member int64  `json:"member"`
	Weight int64  `json:"weight,omitempty"`
	Fee    *int64 `json:"fee,omitempty"`
	Amount int64  `json:"amount"`
}

// PotEntry is one line of the ledger.
type PotEntry struct {
	VenueRev    int64      `json:"-"`
	ID          int64      `json:"id"`
	Kind        string     `json:"kind"` // inkomst | kosten | verrekend
	Category    string     `json:"category"`
	Day         string     `json:"day"`
	Event       int64      `json:"event,omitempty"`
	EventName   string     `json:"event_name,omitempty"`
	Description string     `json:"description"`
	Amount      int64      `json:"amount"`
	Holder      int64      `json:"holder"` // 0 = the pot
	To          int64      `json:"to"`
	Split       string     `json:"split"`
	Km          int64      `json:"km,omitempty"`
	Rate        int64      `json:"rate,omitempty"`
	Seats       int64      `json:"seats,omitempty"`
	SharedCost  int64      `json:"shared_cost,omitempty"`
	CreatedBy   string     `json:"created_by"`
	Rev         int64      `json:"rev"`
	UpdatedAt   int64      `json:"updated_at"`
	Shares      []PotShare `json:"shares"`
	// CoveredBy: a cost taken off this income entry first (same event).
	CoveredBy int64 `json:"covered_by,omitempty"`
	// Net: income only, what was split (the amount minus its event's costs).
	Net int64 `json:"net,omitempty"`
	// Mine: the viewer's own part (entitled +, bears −).
	Mine int64 `json:"mine"`
}

// PotBalance: positive, the band owes this member; negative, they still
// have to pay out (they hold the band's money). Member 0 is the pot.
type PotBalance struct {
	Member  int64  `json:"member"`
	Name    string `json:"name"`
	Balance int64  `json:"balance"`
	// Of Balance (the running balance, Verrekenen): what the band's own Wie
	// betaalde wat and the transfers marked Betaald add to the pot's ledger.
	// Absent in the year summary.
	Wbw  int64 `json:"wbw,omitempty"`
	Paid int64 `json:"paid,omitempty"`
}

// PotSummary is one year in short (the treasurer, a tax return).
type PotSummary struct {
	Year     string           `json:"year"`
	Income   int64            `json:"income"`
	Costs    int64            `json:"costs"`
	ByCat    map[string]int64 `json:"by_category"`
	Result   int64            `json:"result"`
	Km       int64            `json:"km"`
	Gigs     int              `json:"gigs"`
	Settled  int64            `json:"settled"`
	PerShare []PotBalance     `json:"per_member"` // each account's part of the year's result
}

// Pot is the pot view for one year.
type InvallerFee struct {
	Event  int64 `json:"event"`
	Member int64 `json:"member"`
	Fee    int64 `json:"fee"`
}

type Pot struct {
	InvallerFees []InvallerFee    `json:"invaller_fees,omitempty"`
	Year         string           `json:"year"`
	Years        []string         `json:"years"`
	Members      []PlanMember     `json:"members,omitempty"` // active members (lid and invaller), for the forms
	Names        map[int64]string `json:"names"`
	Entries      []PotEntry       `json:"entries"`
	Balances     []PotBalance     `json:"balances"`
	Kas          int64            `json:"kas"` // what the pot itself holds (lid only)
	Proposals    []SharedCost     `json:"proposals"`
	Summary      *PotSummary      `json:"summary,omitempty"`
	Limited      bool             `json:"limited,omitempty"` // an invaller's view: only their own lines
	Money        BandMoney        `json:"money"`                // Verrekenen: suggestion, open and paid transfers
}

var potCats = map[string][]string{
	pot.Income:  {"gage", "inkomst"},
	pot.Cost:    {"oefenruimte", "gear", "studio", "rijden", "gedeeld", "overig"},
	pot.Settled: {""},
}

// ValidPotCategory reports whether cat fits kind.
func ValidPotCategory(kind, cat string) bool {
	for _, c := range potCats[kind] {
		if c == cat {
			return true
		}
	}
	return false
}

// potEntries loads every entry of a band with its shares, oldest first.
func (s *Store) potEntries(ctx context.Context, ws int64) ([]PotEntry, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT p.id, p.kind, p.category, p.day, coalesce(p.event_id, 0),
		coalesce(CASE WHEN e.id IS NULL THEN '' WHEN e.place != '' THEN e.place ELSE e.kind END, ''),
		p.description, p.amount, p.holder, p.to_member, p.split, coalesce(p.km, 0), coalesce(p.rate, 0), coalesce(p.seats, 0),
		coalesce(p.shared_cost_id, 0), coalesce(c.display_name, ''), p.rev, p.updated_at
		FROM pot_entries p LEFT JOIN events e ON e.id = p.event_id AND e.workspace_id = p.workspace_id
		LEFT JOIN members c ON c.id = p.created_by
		WHERE p.workspace_id = ? ORDER BY p.day, p.id`, ws)
	if err != nil {
		return nil, err
	}
	out := []PotEntry{}
	idx := map[int64]int{}
	for rows.Next() {
		var e PotEntry
		if err := rows.Scan(&e.ID, &e.Kind, &e.Category, &e.Day, &e.Event, &e.EventName, &e.Description, &e.Amount, &e.Holder, &e.To,
			&e.Split, &e.Km, &e.Rate, &e.Seats, &e.SharedCost, &e.CreatedBy, &e.Rev, &e.UpdatedAt); err != nil {
			rows.Close()
			return nil, err
		}
		e.Shares = []PotShare{}
		idx[e.ID] = len(out)
		out = append(out, e)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows, err = s.DB.QueryContext(ctx, `SELECT x.entry_id, x.member_id, x.weight, x.fee FROM pot_shares x JOIN pot_entries p ON p.id = x.entry_id
		WHERE p.workspace_id = ? ORDER BY x.entry_id, x.member_id`, ws)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		var sh PotShare
		var fee sql.NullInt64
		if err := rows.Scan(&id, &sh.Member, &sh.Weight, &fee); err != nil {
			return nil, err
		}
		if fee.Valid {
			f := fee.Int64
			sh.Fee = &f
		}
		if i, ok := idx[id]; ok {
			out[i].Shares = append(out[i].Shares, sh)
		}
	}
	return out, rows.Err()
}

func ledgerEntry(e PotEntry) pot.Entry {
	le := pot.Entry{ID: e.ID, Kind: e.Kind, Event: e.Event, Amount: e.Amount, Holder: e.Holder, To: e.To, Rule: pot.Rule(e.Split)}
	for _, sh := range e.Shares { // already ordered by member id (the pot, 0, first)
		p := pot.Part{Key: sh.Member, Weight: sh.Weight, Fee: pot.NoFee}
		if sh.Fee != nil {
			p.Fee = *sh.Fee
		}
		le.Parts = append(le.Parts, p)
	}
	return le
}

// work runs the ledger over entries and writes the derived amounts back.
func work(es []PotEntry) (pot.Result, error) {
	les := make([]pot.Entry, len(es))
	for i, e := range es {
		les[i] = ledgerEntry(e)
	}
	r, err := pot.Work(les)
	if err != nil {
		return r, err
	}
	for i := range es {
		e := &es[i]
		e.CoveredBy = r.Covered[e.ID]
		if e.Kind == pot.Income {
			e.Net = r.Net[e.ID]
		}
		for j := range e.Shares {
			e.Shares[j].Amount = r.Alloc[e.ID][e.Shares[j].Member]
		}
		// A fixed split with fees only: the rest went to the pot.
		if rest, ok := r.Alloc[e.ID][pot.PotKey]; ok && !hasShare(e.Shares, pot.PotKey) && rest != 0 {
			e.Shares = append([]PotShare{{Member: pot.PotKey, Amount: rest}}, e.Shares...)
		}
	}
	return r, nil
}

func hasShare(ss []PotShare, m int64) bool {
	for _, s := range ss {
		if s.Member == m {
			return true
		}
	}
	return false
}

// potNames: every member the band ever had (removed ones keep their name), and the pot.
func (s *Store) potNames(ctx context.Context, ws int64) (map[int64]string, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id, display_name FROM members WHERE workspace_id = ?`, ws)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int64]string{pot.PotKey: "De pot"}
	for rows.Next() {
		var id int64
		var n string
		if err := rows.Scan(&id, &n); err != nil {
			return nil, err
		}
		out[id] = n
	}
	return out, rows.Err()
}

// involves: is member m in this entry (holder, receiver or a share)?
func involves(e PotEntry, m int64) bool {
	return e.Holder == m || (e.Kind == pot.Settled && e.To == m) || hasShare(e.Shares, m)
}

// PotView loads the pot for a year ("" = this year's entries and all years).
// An invaller gets only the entries they are in, with only their own part,
// and only their own balance.
func (s *Store) PotView(ctx context.Context, m Member, year string) (Pot, error) {
	ws := m.Workspace.ID
	p := Pot{Year: year, Years: []string{}, Entries: []PotEntry{}, Balances: []PotBalance{}, Proposals: []SharedCost{}}
	es, err := s.potEntries(ctx, ws)
	if err != nil {
		return p, err
	}
	r, err := work(es)
	if err != nil {
		return p, err
	}
	if p.Names, err = s.potNames(ctx, ws); err != nil {
		return p, err
	}
	lid := m.Tier == TierLid || m.Tier == ""
	years := map[string]bool{year: true}
	for _, e := range es {
		years[e.Day[:4]] = true
	}
	for y := range years {
		p.Years = append(p.Years, y)
	}
	sort.Sort(sort.Reverse(sort.StringSlice(p.Years)))
	for _, e := range es {
		e.Mine = r.Alloc[e.ID][m.ID]
		if e.Day[:4] != year {
			continue
		}
		if !lid {
			if !involves(e, m.ID) {
				continue
			}
			e = redact(e, m.ID)
		}
		p.Entries = append(p.Entries, e)
	}
	// One running balance per person (Verrekenen): the ledger plus the
	// band's own Wie betaalde wat and the transfers marked Betaald.
	run, err := s.bandRunning(ctx, ws, r)
	if err != nil {
		return p, err
	}
	keys := []int64{}
	for k := range run.Balance {
		keys = append(keys, k)
	}
	sort.Slice(keys, func(i, j int) bool { return keys[i] < keys[j] })
	for _, k := range keys {
		if !lid && k != m.ID {
			continue
		}
		p.Balances = append(p.Balances, PotBalance{Member: k, Name: p.Names[k], Balance: run.Balance[k], Wbw: run.Wbw[k], Paid: run.Paid[k]})
	}
	if p.Money, err = s.bandMoney(ctx, m, lid, run, p.Names); err != nil {
		return p, err
	}
	if !lid {
		p.Limited = true
		names := map[int64]string{m.ID: p.Names[m.ID]}
		for _, x := range append(append([]Settlement{}, p.Money.Open...), p.Money.Paid...) {
			names[x.From], names[x.To] = x.FromName, x.ToName
		}
		p.Names = names
		return p, nil
	}
	p.Kas = run.Kas
	rows, err := s.DB.QueryContext(ctx, `SELECT id, display_name FROM members WHERE workspace_id = ? AND removed_at IS NULL AND tier IN ('lid', 'invaller') AND coach = 0 ORDER BY id`, ws)
	if err != nil {
		return p, err
	}
	for rows.Next() {
		x := PlanMember{Roles: []string{}}
		if err := rows.Scan(&x.ID, &x.Name); err != nil {
			rows.Close()
			return p, err
		}
		p.Members = append(p.Members, x)
	}
	rows.Close()
	if p.Proposals, err = s.SharedCosts(ctx, m, true); err != nil {
		return p, err
	}
	// Only a lid proposes a split, including on an already recorded
	// payment from an organiser. An offer is never a ledger entry.
	rows, err = s.DB.QueryContext(ctx, `SELECT f.event_id,f.member_id,f.fee
        FROM event_invaller_fees f JOIN events e ON e.id=f.event_id
        JOIN members m ON m.id=f.member_id AND m.workspace_id=e.workspace_id
        WHERE e.workspace_id=? AND e.kind='optreden' AND e.state!='geschrapt' AND substr(e.day,1,4)=?
        ORDER BY e.id,m.id`, ws, year)
	if err != nil {
		return p, err
	}
	defer rows.Close()
	for rows.Next() {
		var x InvallerFee
		if err := rows.Scan(&x.Event, &x.Member, &x.Fee); err != nil {
			return p, err
		}
		p.InvallerFees = append(p.InvallerFees, x)
	}
	if err := rows.Err(); err != nil {
		return p, err
	}
	sum := summarize(year, p.Entries, p.Names)
	p.Summary = &sum
	return p, nil
}

// redact keeps an invaller's own part of an entry only.
func redact(e PotEntry, me int64) PotEntry {
	mine := []PotShare{}
	for _, sh := range e.Shares {
		if sh.Member == me {
			mine = append(mine, sh)
		}
	}
	e.Shares = mine
	if e.Holder != me && !(e.Kind == pot.Settled && e.To == me) {
		e.Amount, e.Net = 0, 0
	}
	if e.Holder != me {
		e.Holder = -1 // someone else
		e.Km, e.Rate, e.Seats = 0, 0, 0
	}
	if e.Kind == pot.Settled && e.To != me {
		e.To = -1
	}
	e.CoveredBy, e.CreatedBy = 0, ""
	return e
}

func summarize(year string, es []PotEntry, names map[int64]string) PotSummary {
	sum := PotSummary{Year: year, ByCat: map[string]int64{}}
	per := map[int64]int64{}
	for _, e := range es {
		switch e.Kind {
		case pot.Income:
			sum.Income += e.Amount
			if e.Category == "gage" {
				sum.Gigs++
			}
		case pot.Cost:
			sum.Costs += e.Amount
			sum.ByCat[e.Category] += e.Amount
			sum.Km += e.Km
		case pot.Settled:
			sum.Settled += e.Amount
		}
		for _, sh := range e.Shares {
			per[sh.Member] += sh.Amount
		}
	}
	sum.Result = sum.Income - sum.Costs
	keys := []int64{}
	for k := range per {
		keys = append(keys, k)
	}
	sort.Slice(keys, func(i, j int) bool { return keys[i] < keys[j] })
	sum.PerShare = []PotBalance{}
	for _, k := range keys {
		sum.PerShare = append(sum.PerShare, PotBalance{Member: k, Name: names[k], Balance: per[k]})
	}
	return sum
}

// ErrPotRef: an entry names a member or event the band doesn't have.
var ErrPotRef = errors.New("unknown member or event")

// checkPotRefs: every member in e belongs to the band; the event too.
func (s *Store) checkPotRefs(ctx context.Context, q queryer, ws int64, e PotEntry) error {
	ids := []int64{e.Holder, e.To}
	for _, sh := range e.Shares {
		ids = append(ids, sh.Member)
	}
	for _, id := range ids {
		if id == pot.PotKey {
			continue
		}
		var ok bool
		if err := q.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members WHERE id = ? AND workspace_id = ?)`, id, ws).Scan(&ok); err != nil {
			return err
		}
		if !ok {
			return ErrPotRef
		}
	}
	if e.Event != 0 {
		var ok bool
		if err := q.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM events WHERE id = ? AND workspace_id = ?)`, e.Event, ws).Scan(&ok); err != nil {
			return err
		}
		if !ok {
			return ErrPotRef
		}
	}
	return nil
}

// checkLedger: the band's ledger still works out with e in it (replacing
// the entry with e's id, if any).
func (s *Store) checkLedger(ctx context.Context, ws int64, e PotEntry) error {
	es, err := s.potEntries(ctx, ws)
	if err != nil {
		return err
	}
	found := false
	for i := range es {
		if es[i].ID == e.ID && e.ID != 0 {
			es[i], found = e, true
		}
	}
	if !found {
		e.ID = 1 << 60
		es = append(es, e)
	}
	if _, err := work(es); err != nil {
		return ErrConflict
	}
	return nil
}

func writeShares(ctx context.Context, tx *sql.Tx, id int64, shares []PotShare) error {
	if _, err := tx.ExecContext(ctx, `DELETE FROM pot_shares WHERE entry_id = ?`, id); err != nil {
		return err
	}
	for _, sh := range shares {
		if _, err := tx.ExecContext(ctx, `INSERT INTO pot_shares(entry_id, member_id, weight, fee) VALUES (?,?,?,?)`, id, sh.Member, sh.Weight, sh.Fee); err != nil {
			return err
		}
	}
	return nil
}

func sortShares(ss []PotShare) {
	sort.Slice(ss, func(i, j int) bool { return ss[i].Member < ss[j].Member })
}

// CreatePotEntry adds an entry (validated by the server: kind, category,
// amounts). The ledger must still work out (ErrConflict otherwise).
func (s *Store) CreatePotEntry(ctx context.Context, m Member, e PotEntry) (PotEntry, error) {
	return s.createPotEntry(ctx, m, e, 0)
}

func (s *Store) createPotEntry(ctx context.Context, m Member, e PotEntry, shared int64) (PotEntry, error) {
	return s.createPotEntryThen(ctx, m, e, shared, nil)
}

// createPotEntryThen creates the entry and runs then in the same transaction
// (ROB-3): accepting a shared cost or a gage books the entry and flips the
// proposal together, so neither a dropped connection nor a retry leaves money
// booked on a proposal that still asks, or books it twice.
func (s *Store) createPotEntryThen(ctx context.Context, m Member, e PotEntry, shared int64, then func(*sql.Tx, int64) error) (PotEntry, error) {
	ws := m.Workspace.ID
	sortShares(e.Shares)
	if err := s.checkPotRefs(ctx, s.DB, ws, e); err != nil {
		return PotEntry{}, err
	}
	if err := s.checkLedger(ctx, ws, e); err != nil {
		return PotEntry{}, err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return PotEntry{}, err
	}
	defer tx.Rollback()
	t := now()
	res, err := tx.ExecContext(ctx, `INSERT INTO pot_entries(workspace_id, kind, category, day, event_id, description, amount, holder, to_member, split, km, rate, seats,
		shared_cost_id, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		ws, e.Kind, e.Category, e.Day, nullable(e.Event), e.Description, e.Amount, e.Holder, e.To, e.Split, nullable(e.Km), nullable(e.Rate), nullable(e.Seats),
		nullable(shared), m.ID, t, t)
	if err != nil {
		return PotEntry{}, err
	}
	id, _ := res.LastInsertId()
	if e.VenueRev != 0 {
		if err := claimVenueCost(ctx, tx, m.Workspace.ID, e.Event, e.VenueRev, 0, id); err != nil {
			return PotEntry{}, err
		}
	}
	if err := writeShares(ctx, tx, id, e.Shares); err != nil {
		return PotEntry{}, err
	}
	if then != nil {
		if err := then(tx, id); err != nil {
			return PotEntry{}, err
		}
	}
	if err := tx.Commit(); err != nil {
		return PotEntry{}, err
	}
	return s.PotEntry(ctx, ws, id)
}

// PotEntry loads one entry with its derived amounts (a lid's view).
func (s *Store) PotEntry(ctx context.Context, ws, id int64) (PotEntry, error) {
	es, err := s.potEntries(ctx, ws)
	if err != nil {
		return PotEntry{}, err
	}
	if _, err := work(es); err != nil {
		return PotEntry{}, err
	}
	for _, e := range es {
		if e.ID == id {
			return e, nil
		}
	}
	return PotEntry{}, ErrNotFound
}

// UpdatePotEntry saves only on the current rev; otherwise ErrStale with the current entry.
func (s *Store) UpdatePotEntry(ctx context.Context, m Member, baseRev int64, e PotEntry) (PotEntry, error) {
	ws := m.Workspace.ID
	cur, err := s.PotEntry(ctx, ws, e.ID)
	if err != nil {
		return PotEntry{}, err
	}
	if cur.Rev != baseRev {
		return cur, ErrStale
	}
	sortShares(e.Shares)
	if err := s.checkPotRefs(ctx, s.DB, ws, e); err != nil {
		return PotEntry{}, err
	}
	if err := s.checkLedger(ctx, ws, e); err != nil {
		return PotEntry{}, err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return PotEntry{}, err
	}
	defer tx.Rollback()
	res, err := tx.ExecContext(ctx, `UPDATE pot_entries SET kind = ?, category = ?, day = ?, event_id = ?, description = ?, amount = ?, holder = ?, to_member = ?,
		split = ?, km = ?, rate = ?, seats = ?, updated_at = ?, rev = rev + 1 WHERE id = ? AND workspace_id = ? AND rev = ?`,
		e.Kind, e.Category, e.Day, nullable(e.Event), e.Description, e.Amount, e.Holder, e.To, e.Split, nullable(e.Km), nullable(e.Rate), nullable(e.Seats),
		now(), e.ID, ws, baseRev)
	if err != nil {
		return PotEntry{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		cur, _ = s.PotEntry(ctx, ws, e.ID)
		return cur, ErrStale
	}
	if err := writeShares(ctx, tx, e.ID, e.Shares); err != nil {
		return PotEntry{}, err
	}
	if err := tx.Commit(); err != nil {
		return PotEntry{}, err
	}
	return s.PotEntry(ctx, ws, e.ID)
}

// DeletePotEntry removes an entry. An accepted shared cost goes back to a proposal.
func (s *Store) DeletePotEntry(ctx context.Context, ws, id int64) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var shared sql.NullInt64
	if err := tx.QueryRowContext(ctx, `SELECT shared_cost_id FROM pot_entries WHERE id = ? AND workspace_id = ?`, id, ws).Scan(&shared); err != nil {
		return ErrNotFound
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM pot_entries WHERE id = ?`, id); err != nil {
		return err
	}
	if shared.Valid {
		if _, err := tx.ExecContext(ctx, `UPDATE shared_cost_bands SET status = 'voorstel', decided_by = '', decided_at = NULL WHERE cost_id = ? AND workspace_id = ?`, shared.Int64, ws); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// euros formats cents the Dutch way: 1234,50.
func euros(c int64) string {
	sign := ""
	if c < 0 {
		sign, c = "-", -c
	}
	return fmt.Sprintf("%s%d,%02d", sign, c/100, c%100)
}

var potKindName = map[string]string{pot.Income: "Inkomst", pot.Cost: "Kosten", pot.Settled: "Verrekend"}

// PotCSV writes a year as CSV (semicolons, decimal commas: what Dutch
// spreadsheets open as-is): one row per entry, a column per account with
// its part. A lid's export.
func (s *Store) PotCSV(ctx context.Context, m Member, year string) (string, error) {
	p, err := s.PotView(ctx, Member{ID: m.ID, Workspace: m.Workspace, Tier: TierLid}, year)
	if err != nil {
		return "", err
	}
	accts := []int64{}
	seen := map[int64]bool{}
	for _, e := range p.Entries {
		for _, sh := range e.Shares {
			if !seen[sh.Member] {
				seen[sh.Member] = true
				accts = append(accts, sh.Member)
			}
		}
	}
	sort.Slice(accts, func(i, j int) bool { return accts[i] < accts[j] })
	cell := func(v string) string {
		if strings.ContainsAny(v, ";\"\n\r") || strings.HasPrefix(v, "=") || strings.HasPrefix(v, "+") || strings.HasPrefix(v, "@") {
			if strings.HasPrefix(v, "=") || strings.HasPrefix(v, "+") || strings.HasPrefix(v, "@") {
				v = "'" + v // no formulas from a description
			}
			return `"` + strings.ReplaceAll(v, `"`, `""`) + `"`
		}
		return v
	}
	var b strings.Builder
	head := []string{"Datum", "Soort", "Categorie", "Omschrijving", "Optreden", "Bedrag", "Wie", "Km", "Verdeling"}
	for _, a := range accts {
		head = append(head, p.Names[a])
	}
	for i, h := range head {
		if i > 0 {
			b.WriteByte(';')
		}
		b.WriteString(cell(h))
	}
	b.WriteString("\r\n")
	for _, e := range p.Entries {
		who := p.Names[e.Holder]
		if e.Kind == pot.Settled {
			who += " -> " + p.Names[e.To]
		}
		km := ""
		if e.Km > 0 {
			km = fmt.Sprintf("%d x %s", e.Km, euros(e.Rate))
		}
		split := map[string]string{"equal": "gelijk", "fixed": "vast bedrag eerst", "custom": "naar verhouding"}[e.Split]
		if e.Kind == pot.Settled {
			split = ""
		} else if e.CoveredBy != 0 {
			split = "van de gage af"
		}
		row := []string{e.Day, potKindName[e.Kind], e.Category, e.Description, e.EventName, euros(e.Amount), who, km, split}
		for _, a := range accts {
			v := ""
			for _, sh := range e.Shares {
				if sh.Member == a {
					v = euros(sh.Amount)
				}
			}
			row = append(row, v)
		}
		for i, c := range row {
			if i > 0 {
				b.WriteByte(';')
			}
			b.WriteString(cell(c))
		}
		b.WriteString("\r\n")
	}
	return b.String(), nil
}

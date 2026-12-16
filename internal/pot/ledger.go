package pot

import "sort"

// Entry kinds.
const (
	Income  = "inkomst"   // a gage (or other income): Holder received it
	Cost    = "kosten"    // Holder paid it
	Settled = "verrekend" // Holder paid To, outside the app (cash, bank)
)

// PotKey is the account key of the band pot itself (members are > 0).
const PotKey int64 = 0

// Entry is one ledger line as the ledger needs it.
type Entry struct {
	ID     int64
	Kind   string
	Event  int64 // a planner event (0 = none)
	Amount int64 // cents, > 0
	Holder int64 // who received (income), paid (cost) or paid out (verrekend); 0 = the pot
	To     int64 // verrekend: who received
	Rule   Rule
	Parts  []Part // income and costs: who shares it
}

// Result is the ledger worked out.
type Result struct {
	// Alloc: per entry, what each account is entitled to (income) or bears
	// (costs, negative). A cost covered by its gig's income has none.
	Alloc map[int64]map[int64]int64
	// Covered: costs taken off the income of the same event first ("minus
	// costs first"), mapped to that income entry.
	Covered map[int64]int64
	// Net: per income entry, what was split (the amount minus its costs).
	Net map[int64]int64
	// Held: the band's money each account holds (received minus paid out).
	Held map[int64]int64
	// Balance: entitlement minus what is held. Positive: the band owes this
	// account; negative: this account still has to pay out. Adds up to 0.
	Balance map[int64]int64
}

// Work computes the ledger. Entries are processed by id; for each planner
// event the first income entry absorbs every cost of that event.
func Work(entries []Entry) (Result, error) {
	es := append([]Entry(nil), entries...)
	sort.Slice(es, func(i, j int) bool { return es[i].ID < es[j].ID })
	r := Result{Alloc: map[int64]map[int64]int64{}, Covered: map[int64]int64{}, Net: map[int64]int64{}, Held: map[int64]int64{}, Balance: map[int64]int64{}}
	gig := map[int64]int64{} // event → its first income entry
	for _, e := range es {
		if e.Kind == Income && e.Event != 0 {
			if _, ok := gig[e.Event]; !ok {
				gig[e.Event] = e.ID
			}
		}
	}
	costs := map[int64]int64{} // income entry → costs it absorbs
	for _, e := range es {
		if e.Kind == Cost && e.Event != 0 {
			if in, ok := gig[e.Event]; ok {
				r.Covered[e.ID] = in
				costs[in] += e.Amount
			}
		}
	}
	for _, e := range es {
		switch e.Kind {
		case Income:
			r.Held[e.Holder] += e.Amount
			net := e.Amount - costs[e.ID]
			r.Net[e.ID] = net
			a, err := Split(e.Rule, net, e.Parts, PotKey)
			if err != nil {
				return r, err
			}
			r.Alloc[e.ID] = a
		case Cost:
			r.Held[e.Holder] -= e.Amount
			if _, ok := r.Covered[e.ID]; ok {
				continue
			}
			a, err := Split(e.Rule, -e.Amount, e.Parts, PotKey)
			if err != nil {
				return r, err
			}
			r.Alloc[e.ID] = a
		case Settled:
			r.Held[e.Holder] -= e.Amount
			r.Held[e.To] += e.Amount
		default:
			return r, ErrSplit
		}
	}
	for _, a := range r.Alloc {
		for k, v := range a {
			r.Balance[k] += v
		}
	}
	for k, v := range r.Held {
		r.Balance[k] -= v
	}
	for k, v := range r.Balance {
		if v == 0 {
			delete(r.Balance, k)
		}
	}
	return r, nil
}

package pot

import "sort"

// One running balance per person per band (DESIGN §10.6, Verrekenen): the
// pot's ledger, the band's own Wie betaalde wat (costs and Betalingen among
// the band's people only) and the transfers its people marked Betaald add up
// to one number per person. Positive: is owed; negative: owes. Akkoord moves
// no money; these are records of what people did outside the app.

// Spent is an expense: Payer paid, each part's member bears its amount.
type Spent struct {
	Payer int64
	Parts map[int64]int64
}

// Moved is money that changed hands: From paid To Amount cents.
type Moved struct {
	From, To int64
	Amount   int64
}

// Running adds expenses and moved money to a ledger's balances. The result
// adds up to the same total as ledger (0 for a whole band) and has no zero
// entries.
func Running(ledger map[int64]int64, spent []Spent, moved []Moved) map[int64]int64 {
	out := map[int64]int64{}
	for k, v := range ledger {
		out[k] += v
	}
	for _, s := range spent {
		for m, a := range s.Parts {
			out[s.Payer] += a
			out[m] -= a
		}
	}
	for _, m := range moved {
		out[m.From] += m.Amount
		out[m.To] -= m.Amount
	}
	for k, v := range out {
		if v == 0 {
			delete(out, k)
		}
	}
	return out
}

// exactLimit: up to this many people with a balance, Fewest searches the
// exact minimum (2^n subsets); beyond it the greedy Settle.
const exactLimit = 14

// Fewest suggests the fewest transfers that bring every balance to zero.
// The minimum is n − g, where g is the largest number of groups of people
// whose balances add up to zero: each group settles among itself in one
// transfer fewer than it has people. Up to exactLimit people it finds those
// groups exactly, beyond that it falls back to Settle (at most n−1). Within
// a group the largest debt pays the largest credit, ties by key, so the
// result is deterministic. Balances that do not add up to zero leave the
// rest standing (as Settle).
func Fewest(net map[int64]int64) []Transfer {
	keys := []int64{}
	var total int64
	for k, v := range net {
		if v != 0 {
			keys = append(keys, k)
			total += v
		}
	}
	if len(keys) == 0 {
		return []Transfer{}
	}
	if len(keys) > exactLimit || total != 0 {
		return Settle(net)
	}
	sort.Slice(keys, func(i, j int) bool { return keys[i] < keys[j] })
	n := len(keys)
	full := 1<<n - 1
	sum := make([]int64, full+1)
	for mask := 1; mask <= full; mask++ {
		low := mask & -mask
		i := 0
		for 1<<i != low {
			i++
		}
		sum[mask] = sum[mask^low] + net[keys[i]]
	}
	// best[mask]: the most zero-sum groups the people in mask fall into,
	// taking them in some order and closing a group whenever the running
	// sum is zero.
	best := make([]int, full+1)
	for mask := 1; mask <= full; mask++ {
		b := 0
		for i := 0; i < n; i++ {
			if mask&(1<<i) != 0 && best[mask^(1<<i)] > b {
				b = best[mask^(1<<i)]
			}
		}
		if sum[mask] == 0 {
			b++
		}
		best[mask] = b
	}
	// Walk back: peel people off in an order that keeps best, and cut a
	// group each time the remaining set sums to zero.
	out := []Transfer{}
	group := map[int64]int64{}
	mask := full
	for mask != 0 {
		want := best[mask]
		if sum[mask] == 0 {
			want--
		}
		for i := 0; i < n; i++ {
			bit := 1 << i
			if mask&bit != 0 && best[mask^bit] == want {
				if sum[mask] == 0 && len(group) > 0 {
					out = append(out, Settle(group)...)
					group = map[int64]int64{}
				}
				group[keys[i]] = net[keys[i]]
				mask ^= bit
				break
			}
		}
	}
	out = append(out, Settle(group)...)
	return out
}

// FewestFromPot is Fewest when the pot (PotKey) can pay out no more than it
// holds (kas): the pot's debt beyond its kas is not suggested and runs on,
// owed by the pot to the people it would have paid. The rest settles in the
// fewest transfers as before.
func FewestFromPot(net map[int64]int64, kas int64) []Transfer {
	owes := -net[PotKey]
	if owes <= 0 || kas >= owes {
		return Fewest(net)
	}
	if kas < 0 {
		kas = 0
	}
	// A stand-in debtor for what the pot cannot pay: the transfers it would
	// make are left out.
	const shortfall int64 = -1 << 62
	in := map[int64]int64{}
	for k, v := range net {
		in[k] = v
	}
	in[PotKey] = -kas
	in[shortfall] = -(owes - kas)
	out := []Transfer{}
	for _, t := range Fewest(in) {
		if t.From != shortfall {
			out = append(out, t)
		}
	}
	return out
}

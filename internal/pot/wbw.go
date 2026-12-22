package pot

import "sort"

// Wie betaalde wat (DESIGN §10.7): an expense paid by one person for a set
// of people, by weights (in halves: 0, ½, 1, 2, 3) or by exact amounts, and
// the fewest payments that settle a set of balances.

// MaxHalves is the largest weight in halves (3).
const MaxHalves = 6

// ByWeights splits total by weights in halves, parts in the order given
// (callers sort by member id): every part its floor, the cents left to the
// largest fractions, ties to the earlier part (Weighted).
func ByWeights(total int64, halves []int64) ([]int64, error) {
	for _, h := range halves {
		if h < 0 || h > MaxHalves {
			return nil, ErrSplit
		}
	}
	if total <= 0 {
		return nil, ErrSplit
	}
	return Weighted(total, halves)
}

// Exact checks exact amounts: none negative, adding up to total.
func Exact(total int64, amounts []int64) error {
	if len(amounts) == 0 || total <= 0 {
		return ErrSplit
	}
	var sum int64
	for _, a := range amounts {
		if a < 0 {
			return ErrSplit
		}
		sum += a
	}
	if sum != total {
		return ErrSplit
	}
	return nil
}

// Transfer is one suggested payment: From pays To Amount cents.
type Transfer struct {
	From   int64 `json:"from"`
	To     int64 `json:"to"`
	Amount int64 `json:"amount"`
}

// Settle suggests the fewest payments that bring every balance to zero
// (positive: is owed; negative: owes; they must add up to zero, else the
// rest stays). Greedy: the largest debt pays the largest credit, ties by
// key, so the result is deterministic. At most n−1 payments.
func Settle(net map[int64]int64) []Transfer {
	type acc struct{ k, v int64 }
	var cr, db []acc
	for k, v := range net {
		if v > 0 {
			cr = append(cr, acc{k, v})
		} else if v < 0 {
			db = append(db, acc{k, -v})
		}
	}
	order := func(a []acc) {
		sort.Slice(a, func(i, j int) bool {
			if a[i].v != a[j].v {
				return a[i].v > a[j].v
			}
			return a[i].k < a[j].k
		})
	}
	out := []Transfer{}
	for len(cr) > 0 && len(db) > 0 {
		order(cr)
		order(db)
		amt := min(cr[0].v, db[0].v)
		out = append(out, Transfer{From: db[0].k, To: cr[0].k, Amount: amt})
		cr[0].v -= amt
		db[0].v -= amt
		if cr[0].v == 0 {
			cr = cr[1:]
		}
		if db[0].v == 0 {
			db = db[1:]
		}
	}
	return out
}

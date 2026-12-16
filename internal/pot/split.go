// Package pot is the band pot's money logic (DESIGN §10.6): pure functions
// on euro cents, no I/O. A ledger only: Akkoord never moves money.
//
// Every split is exact: the parts always add up to the total. Remainder
// cents go one each to the first parts in the order given, so the result is
// deterministic; callers pass participants in a stable order (member id
// ascending, the pot first; band id ascending between bands).
package pot

import "errors"

// ErrSplit: the split cannot be made (no parts, a negative weight or fee,
// or weights that add up to zero).
var ErrSplit = errors.New("bad split")

// abs returns |v| and the sign to put back.
func abs(v int64) (int64, int64) {
	if v < 0 {
		return -v, -1
	}
	return v, 1
}

// Equal splits total into n parts that differ by at most one cent; the
// first total%n parts get the extra cent. A negative total (a loss) splits
// the same way, every part negative.
func Equal(total int64, n int) ([]int64, error) {
	if n <= 0 {
		return nil, ErrSplit
	}
	a, sign := abs(total)
	base, rest := a/int64(n), a%int64(n)
	out := make([]int64, n)
	for i := range out {
		out[i] = base
		if int64(i) < rest {
			out[i]++
		}
		out[i] *= sign
	}
	return out, nil
}

// Weighted splits total in proportion to weights (largest remainder: every
// part gets its floor, the cents left go to the largest fractions, ties to
// the earlier part). A zero weight gets nothing.
func Weighted(total int64, weights []int64) ([]int64, error) {
	if len(weights) == 0 {
		return nil, ErrSplit
	}
	var sum int64
	for _, w := range weights {
		if w < 0 {
			return nil, ErrSplit
		}
		sum += w
	}
	if sum == 0 {
		return nil, ErrSplit
	}
	a, sign := abs(total)
	out := make([]int64, len(weights))
	frac := make([]int64, len(weights))
	var given int64
	for i, w := range weights {
		out[i] = a * w / sum
		frac[i] = a * w % sum
		given += out[i]
	}
	for left := a - given; left > 0; left-- {
		best := -1
		for i := range weights {
			if weights[i] > 0 && (best < 0 || frac[i] > frac[best]) {
				best = i
			}
		}
		out[best]++
		frac[best] = -1 // one extra cent per part at most
	}
	for i := range out {
		out[i] *= sign
	}
	return out, nil
}

// Fixed pays the fixed fees first (fee >= 0; NoFee marks a part without
// one), then splits what is left equally among the parts without a fee. The
// rest may be negative: a gig that paid less than its fixed fees is a loss
// for the others. When every part has a fee, the rest is returned for the
// caller to book elsewhere (the pot).
func Fixed(total int64, fees []int64) (parts []int64, rest int64, err error) {
	if len(fees) == 0 {
		return nil, 0, ErrSplit
	}
	parts = make([]int64, len(fees))
	open := []int{}
	rest = total
	for i, f := range fees {
		switch {
		case f == NoFee:
			open = append(open, i)
		case f < 0:
			return nil, 0, ErrSplit
		default:
			parts[i] = f
			rest -= f
		}
	}
	if len(open) == 0 {
		return parts, rest, nil
	}
	eq, _ := Equal(rest, len(open))
	for k, i := range open {
		parts[i] = eq[k]
	}
	return parts, 0, nil
}

// NoFee marks a part without a fixed fee in Fixed.
const NoFee int64 = -1

// Km is a driving allowance: km × rate (cents per km).
func Km(km, rate int64) (int64, error) {
	if km < 0 || rate < 0 || km > 100000 || rate > 10000 {
		return 0, ErrSplit
	}
	return km * rate, nil
}

// Rule names a split rule.
type Rule string

const (
	RuleEqual  Rule = "equal"  // equal parts
	RuleFixed  Rule = "fixed"  // fixed fees first, the rest equal
	RuleCustom Rule = "custom" // in proportion to weights
)

// Part is one participant in a split: an account key (a member id; 0 = the
// pot; a band id between bands), a weight (custom) and a fee (fixed; NoFee
// for none).
type Part struct {
	Key    int64
	Weight int64
	Fee    int64
}

// Split applies a rule to parts in the order given. The returned map holds
// every key's amount; with RuleFixed and only fixed parts, the rest goes to
// restKey (the pot).
func Split(rule Rule, total int64, parts []Part, restKey int64) (map[int64]int64, error) {
	if len(parts) == 0 {
		return nil, ErrSplit
	}
	out := map[int64]int64{}
	var amounts []int64
	var err error
	switch rule {
	case RuleEqual:
		amounts, err = Equal(total, len(parts))
	case RuleCustom:
		w := make([]int64, len(parts))
		for i, p := range parts {
			w[i] = p.Weight
		}
		amounts, err = Weighted(total, w)
	case RuleFixed:
		f := make([]int64, len(parts))
		for i, p := range parts {
			f[i] = p.Fee
		}
		var rest int64
		amounts, rest, err = Fixed(total, f)
		if rest != 0 {
			out[restKey] += rest
		}
	default:
		return nil, ErrSplit
	}
	if err != nil {
		return nil, err
	}
	for i, p := range parts {
		out[p.Key] += amounts[i]
	}
	return out, nil
}

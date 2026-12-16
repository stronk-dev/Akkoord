package pot

import (
	"reflect"
	"testing"
)

func sum(xs []int64) (s int64) {
	for _, x := range xs {
		s += x
	}
	return
}

func TestEqual(t *testing.T) {
	for _, c := range []struct {
		total int64
		n     int
		want  []int64
	}{
		{30000, 4, []int64{7500, 7500, 7500, 7500}},
		{10000, 3, []int64{3334, 3333, 3333}},     // the first gets the cent
		{10001, 3, []int64{3334, 3334, 3333}},     // two cents: the first two
		{-10000, 3, []int64{-3334, -3333, -3333}}, // a loss splits the same way
		{1, 4, []int64{1, 0, 0, 0}},
		{0, 2, []int64{0, 0}},
	} {
		got, err := Equal(c.total, c.n)
		if err != nil || !reflect.DeepEqual(got, c.want) || sum(got) != c.total {
			t.Errorf("Equal(%d, %d) = %v %v, want %v", c.total, c.n, got, err, c.want)
		}
	}
	if _, err := Equal(100, 0); err == nil {
		t.Error("Equal over nobody must fail")
	}
}

func TestWeighted(t *testing.T) {
	for _, c := range []struct {
		total   int64
		weights []int64
		want    []int64
	}{
		{10000, []int64{2, 1, 1}, []int64{5000, 2500, 2500}},
		{100, []int64{1, 1, 1}, []int64{34, 33, 33}},  // tie: the earliest
		{1000, []int64{1, 2}, []int64{333, 667}},      // the largest fraction gets it
		{1000, []int64{0, 1, 0}, []int64{0, 1000, 0}}, // a zero weight gets nothing
		{-1000, []int64{1, 2}, []int64{-333, -667}},
		{99999, []int64{3, 3, 2, 1}, []int64{33333, 33333, 22222, 11111}},
	} {
		got, err := Weighted(c.total, c.weights)
		if err != nil || !reflect.DeepEqual(got, c.want) || sum(got) != c.total {
			t.Errorf("Weighted(%d, %v) = %v %v, want %v", c.total, c.weights, got, err, c.want)
		}
	}
	for _, w := range [][]int64{nil, {0, 0}, {1, -1}} {
		if _, err := Weighted(100, w); err == nil {
			t.Errorf("Weighted(%v) must fail", w)
		}
	}
}

func TestFixed(t *testing.T) {
	// €300, invaller Bas on a fixed €50: the other three share €250.
	got, rest, err := Fixed(30000, []int64{NoFee, NoFee, 5000, NoFee})
	if err != nil || rest != 0 || !reflect.DeepEqual(got, []int64{8334, 8333, 5000, 8333}) {
		t.Fatalf("Fixed = %v %d %v", got, rest, err)
	}
	// The gig paid less than the fee: the others bear the loss.
	got, _, _ = Fixed(4000, []int64{5000, NoFee, NoFee})
	if !reflect.DeepEqual(got, []int64{5000, -500, -500}) {
		t.Fatalf("Fixed loss = %v", got)
	}
	// Only fees: the rest comes back (for the pot).
	got, rest, _ = Fixed(10000, []int64{3000, 3000})
	if rest != 4000 || sum(got)+rest != 10000 {
		t.Fatalf("Fixed rest = %v %d", got, rest)
	}
	if _, _, err := Fixed(100, []int64{-5}); err == nil {
		t.Fatal("a negative fee must fail")
	}
}

func TestKm(t *testing.T) {
	if v, err := Km(80, 23); err != nil || v != 1840 {
		t.Fatalf("Km(80, 23) = %d %v", v, err)
	}
	if _, err := Km(-1, 23); err == nil {
		t.Fatal("negative km must fail")
	}
}

func TestSplitKeysAndRest(t *testing.T) {
	m, err := Split(RuleFixed, 10000, []Part{{Key: 7, Fee: 6000}}, PotKey)
	if err != nil || m[7] != 6000 || m[PotKey] != 4000 {
		t.Fatalf("Split fixed rest = %v %v", m, err)
	}
	m, _ = Split(RuleEqual, 100, []Part{{Key: PotKey}, {Key: 3}, {Key: 9}}, PotKey)
	if m[PotKey] != 34 || m[3] != 33 || m[9] != 33 {
		t.Fatalf("Split equal with the pot = %v", m)
	}
	if _, err := Split("odd", 1, []Part{{Key: 1}}, 0); err == nil {
		t.Fatal("unknown rule must fail")
	}
}

// The scenario of docs/social/06 Q1: after a café gig €300 comes in cash
// (Sanne has it), a room cost of €40 (Jan paid), Sanne drove 80 km at
// €0.21; four played. Then Sanne pays Jan out.
func TestLedgerGig(t *testing.T) {
	const sanne, jan, eva, bas = 1, 2, 3, 4
	four := []Part{{Key: sanne}, {Key: jan}, {Key: eva}, {Key: bas}}
	km, _ := Km(80, 21)
	es := []Entry{
		{ID: 1, Kind: Income, Event: 9, Amount: 30000, Holder: sanne, Rule: RuleEqual, Parts: four},
		{ID: 2, Kind: Cost, Event: 9, Amount: 4000, Holder: jan, Rule: RuleEqual, Parts: four},
		{ID: 3, Kind: Cost, Event: 9, Amount: km, Holder: sanne, Rule: RuleEqual, Parts: four},
		{ID: 4, Kind: Cost, Amount: 1000, Holder: PotKey, Rule: RuleEqual, Parts: []Part{{Key: eva}, {Key: bas}}}, // strings, not a gig
	}
	r, err := Work(es)
	if err != nil {
		t.Fatal(err)
	}
	if r.Net[1] != 30000-4000-1680 || r.Covered[2] != 1 || r.Covered[3] != 1 || r.Alloc[2] != nil {
		t.Fatalf("net/covered = %v %v", r.Net, r.Covered)
	}
	// 243.20 / 4 = 60.80 each.
	want := map[int64]int64{sanne: 6080 + 1680 - 30000, jan: 6080 + 4000, eva: 6080 - 500, bas: 6080 - 500, PotKey: 1000}
	if !reflect.DeepEqual(r.Balance, want) {
		t.Fatalf("balance = %v, want %v", r.Balance, want)
	}
	var total int64
	for _, v := range r.Balance {
		total += v
	}
	if total != 0 {
		t.Fatalf("balances add up to %d", total)
	}
	// Verrekend: Sanne pays Jan his €100.80; Jan is square.
	r, _ = Work(append(es, Entry{ID: 5, Kind: Settled, Amount: 10080, Holder: sanne, To: jan}))
	if _, ok := r.Balance[jan]; ok || r.Balance[sanne] != 6080+1680-30000+10080 {
		t.Fatalf("after verrekend = %v", r.Balance)
	}
	// A gig that lost money: the players share the loss.
	r, _ = Work([]Entry{
		{ID: 1, Kind: Income, Event: 3, Amount: 5000, Holder: sanne, Rule: RuleEqual, Parts: []Part{{Key: sanne}, {Key: jan}}},
		{ID: 2, Kind: Cost, Event: 3, Amount: 8001, Holder: jan, Rule: RuleEqual, Parts: []Part{{Key: jan}}},
	})
	if r.Net[1] != -3001 || r.Alloc[1][sanne] != -1501 || r.Alloc[1][jan] != -1500 {
		t.Fatalf("loss = %v %v", r.Net, r.Alloc)
	}
}

package pot

import (
	"reflect"
	"testing"
)

func TestByWeights(t *testing.T) {
	for _, c := range []struct {
		total  int64
		halves []int64
		want   []int64
	}{
		// Pizza € 48 for four, weights 2, 2, 1, 1 (in halves 4, 4, 2, 2).
		{4800, []int64{4, 4, 2, 2}, []int64{1600, 1600, 800, 800}},
		// Equal by default: € 10 over three, the first gets the extra cent.
		{1000, []int64{2, 2, 2}, []int64{334, 333, 333}},
		// Largest fraction first: 100 × 3/7 = 42.86, 100 × 2/7 = 28.57 (twice).
		{100, []int64{6, 4, 4}, []int64{43, 29, 28}},
		// ½ and a zero: the zero pays nothing.
		{999, []int64{1, 2, 0}, []int64{333, 666, 0}},
	} {
		got, err := ByWeights(c.total, c.halves)
		if err != nil || !reflect.DeepEqual(got, c.want) {
			t.Fatalf("ByWeights(%d, %v) = %v, %v; want %v", c.total, c.halves, got, err, c.want)
		}
		var sum int64
		for _, v := range got {
			sum += v
		}
		if sum != c.total {
			t.Fatalf("parts of %d add up to %d", c.total, sum)
		}
	}
	for _, bad := range [][]int64{{0, 0}, {7}, {-1, 2}, {}} {
		if _, err := ByWeights(100, bad); err == nil {
			t.Fatalf("ByWeights(100, %v) should fail", bad)
		}
	}
	if _, err := ByWeights(0, []int64{2}); err == nil {
		t.Fatal("a zero total should fail")
	}
}

func TestExact(t *testing.T) {
	if err := Exact(4800, []int64{2000, 1500, 1300, 0}); err != nil {
		t.Fatal(err)
	}
	for _, bad := range [][]int64{{2000, 1500}, {5000, -200}, {}} {
		if Exact(4800, bad) == nil {
			t.Fatalf("Exact(4800, %v) should fail", bad)
		}
	}
}

func TestSettle(t *testing.T) {
	// Sanne is owed 40, Jan 10; Eva owes 30, Bas 20: two payments to Sanne
	// would leave Jan; fewest is three.
	got := Settle(map[int64]int64{1: 4000, 2: 1000, 3: -3000, 4: -2000})
	want := []Transfer{{3, 1, 3000}, {4, 1, 1000}, {4, 2, 1000}}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("Settle = %v, want %v", got, want)
	}
	// A chain collapses: A owes B 10, B owes C 10 → A pays C.
	if got := Settle(map[int64]int64{1: -1000, 2: 0, 3: 1000}); !reflect.DeepEqual(got, []Transfer{{1, 3, 1000}}) {
		t.Fatalf("chain = %v", got)
	}
	// Ties go by key: deterministic.
	if got := Settle(map[int64]int64{5: 500, 2: 500, 9: -1000}); !reflect.DeepEqual(got, []Transfer{{9, 2, 500}, {9, 5, 500}}) {
		t.Fatalf("ties = %v", got)
	}
	if got := Settle(map[int64]int64{}); len(got) != 0 {
		t.Fatalf("empty = %v", got)
	}
}

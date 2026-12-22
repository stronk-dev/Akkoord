package pot

import (
	"math/rand"
	"testing"
)

func apply(net map[int64]int64, ts []Transfer) map[int64]int64 {
	out := map[int64]int64{}
	for k, v := range net {
		out[k] = v
	}
	for _, t := range ts {
		out[t.From] += t.Amount
		out[t.To] -= t.Amount
	}
	return out
}

func square(t *testing.T, net map[int64]int64, ts []Transfer) {
	t.Helper()
	for k, v := range apply(net, ts) {
		if v != 0 {
			t.Fatalf("after %v, %d still has %d", ts, k, v)
		}
	}
	for _, x := range ts {
		if x.Amount <= 0 || x.From == x.To {
			t.Fatalf("bad transfer %+v", x)
		}
	}
}

// The gig: the pot's ledger says Noor holds the gage, the band's own Wie
// betaalde wat says Bram paid the room, and Sanne already paid Bram back.
func TestRunningAddsTheBooks(t *testing.T) {
	ledger := map[int64]int64{1: -9000, 2: 3000, 3: 3000, 4: 3000} // Noor holds € 90 of the gage
	spent := []Spent{{Payer: 2, Parts: map[int64]int64{1: 1000, 2: 1000, 3: 1000, 4: 1000}}}
	moved := []Moved{{From: 3, To: 2, Amount: 1000}}
	got := Running(ledger, spent, moved)
	// Noor −9000 − 1000 (her part of the room); Bram 3000 + 3000 (paid for
	// three others) − 1000 (Sanne paid him back); Sanne 3000 − 1000 + 1000;
	// Eva 3000 − 1000.
	want := map[int64]int64{1: -10000, 2: 5000, 3: 3000, 4: 2000}
	var total int64
	for k, v := range want {
		if got[k] != v {
			t.Errorf("%d: %d, want %d", k, got[k], v)
		}
		total += got[k]
	}
	if total != 0 || len(got) != len(want) {
		t.Errorf("total %d, got %v", total, got)
	}
	if _, ok := Running(map[int64]int64{1: 500, 2: -500}, nil, []Moved{{From: 2, To: 1, Amount: 500}})[1]; ok {
		t.Error("a square balance stays in the result")
	}
}

func TestFewestFindsZeroSumGroups(t *testing.T) {
	// {1,2} settle between themselves and {3,4,5} among themselves.
	net := map[int64]int64{1: 2000, 2: -2000, 3: 2500, 4: -1000, 5: -1500}
	ts := Fewest(net)
	square(t, net, ts)
	if len(ts) != 3 {
		t.Errorf("want 3 transfers, got %v", ts)
	}
	net = map[int64]int64{1: 1000, 2: -1000, 3: 500, 4: -500, 5: 700, 6: -700}
	if ts := Fewest(net); len(ts) != 3 {
		t.Errorf("three pairs: want 3 transfers, got %v", ts)
	} else {
		square(t, net, ts)
	}
	// Greedy would pay the largest debt (−1600) to the largest credit (1500)
	// first and need 4; the exact search finds {1,4} {2,3,5}: 3.
	net = map[int64]int64{1: 1500, 2: 1000, 3: -1600, 4: -1500, 5: 600}
	if g, f := Settle(net), Fewest(net); len(f) > len(g) || len(f) != 3 {
		t.Errorf("fewest %v (%d) vs greedy %v (%d)", f, len(f), g, len(g))
	} else {
		square(t, net, f)
	}
	if ts := Fewest(map[int64]int64{}); len(ts) != 0 {
		t.Errorf("nothing to settle: %v", ts)
	}
	// The pot (key 0) is a party like anyone.
	net = map[int64]int64{0: -3000, 7: 3000}
	if ts := Fewest(net); len(ts) != 1 || ts[0] != (Transfer{From: 0, To: 7, Amount: 3000}) {
		t.Errorf("the pot pays out: %v", ts)
	}
}

func TestFewestRandomNeverWorseThanGreedy(t *testing.T) {
	r := rand.New(rand.NewSource(7))
	for round := 0; round < 300; round++ {
		n := 2 + r.Intn(9)
		net := map[int64]int64{}
		var total int64
		for i := 1; i < n; i++ {
			v := int64(r.Intn(8)-4) * 500
			net[int64(i)] = v
			total += v
		}
		net[int64(n)] = -total
		f, g := Fewest(net), Settle(net)
		square(t, net, f)
		if len(f) > len(g) {
			t.Fatalf("%v: fewest %d > greedy %d", net, len(f), len(g))
		}
		if a, b := Fewest(net), f; len(a) != len(b) {
			t.Fatalf("not deterministic: %v vs %v", a, b)
		} else {
			for i := range a {
				if a[i] != b[i] {
					t.Fatalf("not deterministic: %v vs %v", a, b)
				}
			}
		}
	}
}

func TestFewestFallsBackBeyondTheLimit(t *testing.T) {
	net := map[int64]int64{}
	for i := int64(1); i <= 20; i++ {
		net[i] = 100
		net[100+i] = -100
	}
	ts := Fewest(net)
	square(t, net, ts)
	if len(ts) > 39 {
		t.Errorf("at most n−1: %d", len(ts))
	}
}

// The pot bore a € 28 cost Vera paid, but holds nothing: Sanne, who holds
// the gage, pays the others; what the pot owes Vera runs on.
func TestFewestFromPotPaysOnlyWhatItHolds(t *testing.T) {
	net := map[int64]int64{PotKey: -2800, 1: -29200, 2: 8000, 3: 8000, 4: 8000, 5: 8000}
	ts := FewestFromPot(net, 0)
	var toVera int64
	for _, x := range ts {
		if x.From == PotKey {
			t.Fatalf("the empty pot pays: %v", ts)
		}
		if x.To == 5 {
			toVera += x.Amount
		}
	}
	after := apply(net, ts)
	if after[1] != 0 || after[2] != 0 || after[PotKey] != -2800 || after[5]+after[2]+after[3]+after[4] != 2800 || len(ts) != 4 {
		t.Fatalf("after %v: %v", ts, after)
	}
	// With € 10 in kas the pot pays € 10 of it.
	ts = FewestFromPot(net, 1000)
	var fromPot int64
	for _, x := range ts {
		if x.From == PotKey {
			fromPot += x.Amount
		}
	}
	if fromPot != 1000 {
		t.Fatalf("pot pays %d: %v", fromPot, ts)
	}
	// Enough in kas: as Fewest.
	if a, b := FewestFromPot(net, 5000), Fewest(net); len(a) != len(b) {
		t.Fatalf("%v vs %v", a, b)
	}
}

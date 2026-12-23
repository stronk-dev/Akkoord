package server

import (
	"context"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// seatGear gives seat own its own guitar with a reserved loan to other, and
// makes own the keeper of the band's PA; other has a pending request to
// borrow it. Returns the item ids (guitar, pa) and loan ids (guitar loan,
// pa loan).
func seatGear(t *testing.T, st *store.Store, ws, own, other int64) (items, loans [2]int64) {
	t.Helper()
	for i, it := range []struct {
		name string
		band int
	}{{"Gibson ES-335", 0}, {"PA-set", 1}} {
		if err := st.DB.QueryRow(`INSERT INTO gear_items(workspace_id,name,band_owned,keeper) VALUES (?,?,?,?) RETURNING id`, ws, it.name, it.band, own).Scan(&items[i]); err != nil {
			t.Fatal(err)
		}
	}
	for i, l := range []struct {
		item  int64
		state string
	}{{items[0], "reserved"}, {items[1], "asked"}} {
		if err := st.DB.QueryRow(`INSERT INTO gear_loans(item_id,borrower,first_day,last_day,state,changed_at) VALUES (?,?,?,?,?,1) RETURNING id`,
			l.item, other, "2027-01-10", "2027-01-12", l.state).Scan(&loans[i]); err != nil {
			t.Fatal(err)
		}
	}
	return items, loans
}

type gearState struct {
	keeper   int64
	archived int
}

func gearOf(t *testing.T, st *store.Store, item int64) gearState {
	t.Helper()
	var g gearState
	var k *int64
	if err := st.DB.QueryRow(`SELECT keeper, archived FROM gear_items WHERE id = ?`, item).Scan(&k, &g.archived); err != nil {
		t.Fatal(err)
	}
	if k != nil {
		g.keeper = *k
	}
	return g
}

func loanState(t *testing.T, st *store.Store, loan int64) string {
	t.Helper()
	var s string
	if err := st.DB.QueryRow(`SELECT state FROM gear_loans WHERE id = ?`, loan).Scan(&s); err != nil {
		t.Fatal(err)
	}
	return s
}

// wantGearKept: the seat still keeps both items, nothing archived, both
// loans open as they were.
func wantGearKept(t *testing.T, st *store.Store, when string, seat int64, items, loans [2]int64) {
	t.Helper()
	for _, it := range items {
		if g := gearOf(t, st, it); g.keeper != seat || g.archived != 0 {
			t.Fatalf("%s: item %d = keeper %d archived %d, want kept by seat %d", when, it, g.keeper, g.archived, seat)
		}
	}
	if a, b := loanState(t, st, loans[0]), loanState(t, st, loans[1]); a != "reserved" || b != "asked" {
		t.Fatalf("%s: loans = %s, %s, want reserved, asked", when, a, b)
	}
}

// TestSeatClaimKeepsGear: a person who claims their imported seat finds
// their own gear, the band gear they keep and the loans around both,
// exactly as the seat held them (S42). The four-eyes wait and a refusal
// give the seat back with its gear too; leaving still hands it back.
func TestSeatClaimKeepsGear(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, seats := importedBand(t, st, [2]string{"Ruben", "lid"}, [2]string{"Jules", "lid"}, [2]string{"Sara", "lid"}, [2]string{"Noor", "lid"})
	claim := func(c *client, tok string) {
		t.Helper()
		if code := c.do("POST", "/api/join", map[string]any{"token": tok, "age16": true}, nil); code != 200 {
			t.Fatalf("claim = %d", code)
		}
	}

	// The operator's claim: Ruben's gear stays in Ruben's hands.
	rItems, rLoans := seatGear(t, st, ws, seats[0], seats[3])
	tok, _ := st.CreateSeatClaim(ctx, ws, 0, seats[0], time.Hour)
	ruben := newClient(t, ts.URL)
	claim(ruben, tok)
	wantGearKept(t, st, "operator claim", seats[0], rItems, rLoans)

	// A lid's code, then the lids refuse: the seat goes back with its gear
	// for the right person's claim.
	jItems, jLoans := seatGear(t, st, ws, seats[1], seats[3])
	var c struct{ Token string }
	ruben.do("POST", "/api/members/"+itoa(seats[1])+"/seat-claim", nil, &c)
	jules := newClient(t, ts.URL)
	claim(jules, c.Token)
	wantGearKept(t, st, "lid's claim", seats[1], jItems, jLoans)
	if code := ruben.do("POST", "/api/personal-joins/"+itoa(seats[1])+"/refuse", nil, nil); code != 204 {
		t.Fatalf("refuse = %d", code)
	}
	if seatAccount(t, st, seats[1]) != 0 {
		t.Fatal("refused seat still bound")
	}
	wantGearKept(t, st, "refused claim", seats[1], jItems, jLoans)
	// The right person claims it after all.
	ruben.do("POST", "/api/members/"+itoa(seats[1])+"/seat-claim", nil, &c)
	jules = newClient(t, ts.URL)
	claim(jules, c.Token)
	wantGearKept(t, st, "claim after refusal", seats[1], jItems, jLoans)

	// Een tweede lid keurt goed: Sara's seat waits (tier wacht) and keeps
	// its gear while it waits, after a rejection and after an approval.
	st.DB.Exec(`UPDATE workspaces SET second_lid = 1 WHERE id = ?`, ws)
	sItems, sLoans := seatGear(t, st, ws, seats[2], seats[3])
	ruben.do("POST", "/api/members/"+itoa(seats[2])+"/seat-claim", nil, &c)
	sara := newClient(t, ts.URL)
	claim(sara, c.Token)
	if me := meOf(t, sara); me.Tier != "wacht" {
		t.Fatalf("Sara = %+v, want wacht", me)
	}
	wantGearKept(t, st, "waiting claim", seats[2], sItems, sLoans)
	var reqs []store.TierRequest
	jules.do("GET", "/api/approvals", nil, &reqs)
	if len(reqs) != 1 {
		t.Fatalf("Jules's requests = %+v", reqs)
	}
	if code := jules.do("POST", "/api/approvals/"+itoa(reqs[0].ID), map[string]any{"approve": false}, nil); code != 200 && code != 204 {
		t.Fatalf("reject = %d", code)
	}
	wantGearKept(t, st, "rejected claim", seats[2], sItems, sLoans)
	ruben.do("POST", "/api/members/"+itoa(seats[2])+"/seat-claim", nil, &c)
	sara = newClient(t, ts.URL)
	claim(sara, c.Token)
	jules.do("GET", "/api/approvals", nil, &reqs)
	if len(reqs) != 1 {
		t.Fatalf("Jules's requests = %+v", reqs)
	}
	if code := jules.do("POST", "/api/approvals/"+itoa(reqs[0].ID), map[string]any{"approve": true}, nil); code != 200 && code != 204 {
		t.Fatalf("approve = %d", code)
	}
	if me := meOf(t, sara); me.Tier != "lid" {
		t.Fatalf("Sara = %+v, want lid after approval", me)
	}
	wantGearKept(t, st, "approved claim", seats[2], sItems, sLoans)

	// The same person on another account (band reclaim, account merge)
	// keeps the member row and with it the gear.
	other, err := st.DB.Exec(`INSERT INTO accounts(age16_at) VALUES (1)`)
	if err != nil {
		t.Fatal(err)
	}
	acct2, _ := other.LastInsertId()
	if _, err := st.DB.Exec(`UPDATE members SET account_id = ? WHERE id = ?`, acct2, seats[0]); err != nil {
		t.Fatal(err)
	}
	wantGearKept(t, st, "account moved", seats[0], rItems, rLoans)

	// Leaving still hands gear back as before (0086): a lid who becomes
	// aanhang, and a removed lid. Own gear is archived, band gear stays
	// in the inventory without a keeper, open requests are cancelled.
	wantLeft := func(when string, items, loans [2]int64) {
		t.Helper()
		if g := gearOf(t, st, items[0]); g.keeper != 0 || g.archived != 1 {
			t.Fatalf("%s: own item = %+v, want archived without keeper", when, g)
		}
		if g := gearOf(t, st, items[1]); g.keeper != 0 || g.archived != 0 {
			t.Fatalf("%s: band item = %+v, want in the inventory without keeper", when, g)
		}
		if a, b := loanState(t, st, loans[0]), loanState(t, st, loans[1]); a != "cancelled" || b != "asked" {
			t.Fatalf("%s: loans = %s, %s, want cancelled (own item), asked (band item)", when, a, b)
		}
	}
	if _, err := st.DB.Exec(`UPDATE members SET tier = 'aanhang' WHERE id = ?`, seats[1]); err != nil {
		t.Fatal(err)
	}
	wantLeft("tier change", jItems, jLoans)
	if _, err := st.DB.Exec(`UPDATE members SET removed_at = unixepoch() WHERE id = ?`, seats[2]); err != nil {
		t.Fatal(err)
	}
	wantLeft("removal", sItems, sLoans)
	// An account detached from a lid who never claimed a seat still
	// counts as leaving.
	var acct3, joined int64
	if err := st.DB.QueryRow(`INSERT INTO accounts(age16_at) VALUES (1) RETURNING id`).Scan(&acct3); err != nil {
		t.Fatal(err)
	}
	if err := st.DB.QueryRow(`INSERT INTO members(workspace_id, display_name, tier, account_id) VALUES (?, 'Kim', 'lid', ?) RETURNING id`, ws, acct3).Scan(&joined); err != nil {
		t.Fatal(err)
	}
	kItems, kLoans := seatGear(t, st, ws, joined, seats[3])
	if _, err := st.DB.Exec(`UPDATE members SET account_id = NULL WHERE id = ?`, joined); err != nil {
		t.Fatal(err)
	}
	wantLeft("account detached", kItems, kLoans)
}

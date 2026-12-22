package server

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Wie betaalde wat (wbw.go, store/wbw.go): the split math over HTTP, cross-
// band jam participants, balances across events, Betalingen, the red flag
// with the fewest-payments suggestion, visibility, blocks, edits and the log.

type wbwEventPage struct {
	Me         int64                `json:"me"`
	Label      string               `json:"label"`
	Candidates []store.WbwPerson    `json:"candidates"`
	Expenses   []store.WbwExpense   `json:"expenses"`
	PotCosts   []store.EventPotCost `json:"pot_costs"`
	PotBand    string               `json:"pot_band"`
}

type wbwOverviewPage struct {
	Overview store.WbwView `json:"overview"`
}

func wbwBal(t *testing.T, c *client) (store.WbwView, map[int64]int64) {
	t.Helper()
	var p wbwOverviewPage
	want(t, c.do("GET", "/api/wbw", nil, &p), 200)
	out := map[int64]int64{}
	for _, b := range p.Overview.People {
		out[b.Member] = b.Balance
	}
	return p.Overview, out
}

func parts(kv ...int64) []map[string]any {
	out := []map[string]any{}
	for i := 0; i < len(kv); i += 2 {
		out = append(out, map[string]any{"member": kv[i], "weight": kv[i+1], "amount": kv[i+1]})
	}
	return out
}

func TestWieBetaaldeWat(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "De Wolven")
	koper, _ := st.CreateWorkspace(ctx, "Koperkapel")
	lars := joined(t, ts, st, wolven, "Lars")   // host lid
	joris := joined(t, ts, st, wolven, "Joris") // host aanhang, comes as publiek
	anna := joined(t, ts, st, wolven, "Anna")   // host aanhang, not coming
	sanne := joined(t, ts, st, koper, "Sanne")  // plays at the jam
	kees := joined(t, ts, st, koper, "Kees")    // plays at the jam
	piet := joined(t, ts, st, koper, "Piet")    // Koperkapel, not at the jam
	st.DB.Exec(`UPDATE members SET tier = 'aanhang' WHERE display_name IN ('Joris', 'Anna')`)
	st.DB.Exec(`UPDATE accounts SET probation_off = unixepoch()`)
	L, J, S, K, P := meID(lars), meID(joris), meID(sanne), meID(kees), meID(piet)

	today := time.Now().Format("2006-01-02")
	var ev store.Event
	want(t, lars.do("POST", "/api/planner/events", map[string]any{"day": today, "part": "avond", "kind": "optreden", "place": "Café", "state": "bevestigd"}, &ev), 201)
	want(t, lars.do("PUT", "/api/scene/events/"+itoa(ev.ID), map[string]any{"visibility": "hub", "kind": "jam", "region": "Utrecht",
		"instruments": map[string]int{"gitaar": 0, "bas": 0}}, nil), 200)
	for _, c := range []*client{sanne, kees} {
		want(t, c.do("PUT", "/api/scene/events/"+itoa(ev.ID)+"/rsvp", map[string]any{"category": "meespelen", "instrument": "gitaar", "rules": true}, nil), 200)
	}
	want(t, joris.do("PUT", "/api/scene/events/"+itoa(ev.ID)+"/rsvp", map[string]any{"category": "publiek"}, nil), 200)
	evURL := "/api/wbw/events/" + itoa(ev.ID)

	// ---- who was there: the host's lids and everyone going, across bands ----
	var pg wbwEventPage
	want(t, sanne.do("GET", evURL, nil, fresh(&pg)), 200)
	got := []int64{}
	for _, c := range pg.Candidates {
		got = append(got, c.Member)
	}
	if pg.Me != S || len(got) != 4 || !strings.Contains(pg.Label, "Open jam · De Wolven") {
		t.Fatalf("event page: %+v", pg)
	}
	for _, id := range []int64{L, J, S, K} {
		if !strings.Contains(","+itoaAll(got)+",", ","+itoa(id)+",") {
			t.Fatalf("candidates %v miss %d", got, id)
		}
	}
	// Not there: Piet (no answer), Anna (aanhang, not coming) → 404.
	want(t, piet.do("GET", evURL, nil, nil), 404)
	want(t, anna.do("GET", evURL, nil, nil), 404)

	// ---- pizza: € 48 paid by Sanne, weights 2, 2, 1, 1 (halves 4, 4, 2, 2) ----
	pizza := map[string]any{"description": "Pizza na de jam", "amount": 4800, "mode": "weights", "payer": S, "parts": parts(S, 4, K, 4, L, 2, J, 2)}
	var x store.WbwExpense
	want(t, sanne.do("POST", evURL+"/expenses", pizza, &x), 201)
	var notices []store.BandNotice
	want(t, kees.do("GET", "/api/notices", nil, &notices), 200)
	foundExpense := false
	for _, n := range notices {
		if n.Kind == "scene-wbw" && n.Expense == x.ID {
			foundExpense = alertOf(n).Path == "/ik/wiebetaaldwat?uitgave="+itoa(x.ID)
		}
	}
	if !foundExpense {
		t.Fatal("missing expense link for participant")
	}
	amt := map[int64]int64{}
	for _, p := range x.Parts {
		amt[p.Member] = p.Amount
	}
	if amt[S] != 1600 || amt[K] != 1600 || amt[L] != 800 || amt[J] != 800 || x.Mine != 3200 || !x.CanEdit {
		t.Fatalf("pizza = %+v", x)
	}
	// Remainder cents: € 10 over three equal parts, the first (lowest member id) gets the cent.
	var ten store.WbwExpense
	want(t, lars.do("POST", evURL+"/expenses", map[string]any{"description": "Bitterballen", "amount": 1000, "payer": L, "parts": parts(L, 2, J, 2, S, 2)}, &ten), 201)
	var sum int64
	for _, p := range ten.Parts {
		sum += p.Amount
	}
	if sum != 1000 || ten.Parts[0].Amount != 334 {
		t.Fatalf("bitterballen = %+v", ten.Parts)
	}
	want(t, lars.do("DELETE", "/api/wbw/expenses/"+itoa(ten.ID), nil, nil), 200)
	// Exact amounts must add up; nobody from outside the event; the saver must be in it.
	want(t, sanne.do("POST", evURL+"/expenses", map[string]any{"description": "Drank", "amount": 3000, "mode": "exact", "payer": S, "parts": parts(S, 1000, K, 1500)}, nil), 400)
	want(t, sanne.do("POST", evURL+"/expenses", map[string]any{"description": "Drank", "amount": 3000, "payer": S, "parts": parts(S, 2, P, 2)}, nil), 403)
	want(t, sanne.do("POST", evURL+"/expenses", map[string]any{"description": "Drank", "amount": 3000, "payer": L, "parts": parts(L, 2, J, 2)}, nil), 403)
	want(t, piet.do("POST", evURL+"/expenses", pizza, nil), 404)

	// Bell notices for the people in it, not for Sanne herself.
	var n int
	st.DB.QueryRow(`SELECT count(*) FROM scene_notices n JOIN members m ON m.account_id = n.account_id WHERE n.kind = 'wbw' AND n.what = 'expense' AND m.id = ?`, K).Scan(&n)
	var ns int
	st.DB.QueryRow(`SELECT count(*) FROM scene_notices n JOIN members m ON m.account_id = n.account_id WHERE n.kind = 'wbw' AND m.id = ?`, S).Scan(&ns)
	if n != 1 || ns != 1 { // Sanne: one, for Lars's bitterballen
		t.Fatalf("notices: Kees %d, Sanne %d", n, ns)
	}

	// ---- visibility: only the payer and participants ----
	var drinks store.WbwExpense
	want(t, lars.do("POST", evURL+"/expenses", map[string]any{"description": "Fris", "amount": 1000, "payer": L, "parts": parts(L, 2, J, 2)}, &drinks), 201)
	want(t, sanne.do("GET", evURL, nil, fresh(&pg)), 200)
	for _, e := range pg.Expenses {
		if e.ID == drinks.ID {
			t.Fatal("Sanne sees an expense she is not in")
		}
	}
	var _, kb = wbwBal(t, kees)
	if kb[S] != -1600 || len(kb) != 1 {
		t.Fatalf("Kees's balances = %v", kb)
	}
	want(t, kees.do("PUT", "/api/wbw/expenses/"+itoa(drinks.ID), map[string]any{"description": "x", "amount": 100, "payer": L, "parts": parts(L, 2), "rev": drinks.Rev}, nil), 404)

	// ---- across events: Kees pays € 45 at a Koperkapel rehearsal, exact.
	// Between Koperkapel's own people it counts in Koperkapel's running
	// balance (Verrekenen), not between Sanne and Kees here. ----
	var reh store.Event
	want(t, kees.do("POST", "/api/planner/events", map[string]any{"day": today, "part": "middag", "kind": "repetitie", "place": "Hok"}, &reh), 201)
	var ex store.WbwExpense
	want(t, kees.do("POST", "/api/wbw/events/"+itoa(reh.ID)+"/expenses", map[string]any{"description": "Zaalhuur", "amount": 4500, "mode": "exact", "payer": K,
		"parts": parts(S, 2500, K, 2000)}, &ex), 201)
	if ex.Mine != 2500 || !strings.Contains(ex.EventLabel, "Repetitie · Koperkapel") {
		t.Fatalf("rehearsal expense = %+v", ex)
	}
	want(t, lars.do("GET", "/api/wbw/events/"+itoa(reh.ID), nil, nil), 404) // another band's rehearsal
	ov, sb := wbwBal(t, sanne)
	if sb[K] != 1600 || sb[L] != 800 || sb[J] != 800 || ov.Total != 1600-2500+1600 ||
		len(ov.Bands) != 1 || ov.Bands[0].Name != "Koperkapel" || ov.Bands[0].Balance != -2500 {
		t.Fatalf("Sanne's balances = %v total %d bands %+v", sb, ov.Total, ov.Bands)
	}
	for _, e := range ov.Expenses {
		if (e.ID == ex.ID) != (e.InBand == "Koperkapel") {
			t.Fatalf("in band: %+v", e)
		}
	}
	// A Betaling between Kees and Sanne, who share the jam's pizza (a cost
	// outside Koperkapel), settles that here and leaves the band's stand.
	var kp store.WbwPayment
	want(t, kees.do("POST", "/api/wbw/payments", map[string]any{"other": S, "i_pay": true, "amount": 1600}, &kp), 201)
	if kov, kb := wbwBal(t, kees); kb[S] != 0 || len(kov.Bands) != 1 || kov.Bands[0].Balance != 2500 {
		t.Fatalf("Kees after paying for the pizza: %v %+v", kb, kov.Bands)
	}
	want(t, kees.do("DELETE", "/api/wbw/payments/"+itoa(kp.ID), nil, nil), 200)

	// ---- edits: payer or creator only, on the current rev, logged ----
	pizza["rev"] = x.Rev
	pizza["amount"] = 6000
	want(t, kees.do("PUT", "/api/wbw/expenses/"+itoa(x.ID), pizza, nil), 403)
	var x2 store.WbwExpense
	want(t, sanne.do("PUT", "/api/wbw/expenses/"+itoa(x.ID), pizza, &x2), 200)
	want(t, sanne.do("PUT", "/api/wbw/expenses/"+itoa(x.ID), pizza, nil), 409)
	want(t, kees.do("GET", evURL, nil, fresh(&pg)), 200)
	if len(pg.Expenses) != 1 || pg.Expenses[0].UpdatedBy != "Sanne · Koperkapel" || pg.Expenses[0].Mine != -2000 || len(pg.Expenses[0].Log) != 2 {
		t.Fatalf("Kees sees the edit: %+v", pg.Expenses)
	}
	pizza["rev"], pizza["amount"] = x2.Rev, 4800
	want(t, sanne.do("PUT", "/api/wbw/expenses/"+itoa(x.ID), pizza, &x2), 200)

	// ---- a Betaling: Joris (debtor) pays Sanne € 8; Sanne confirms ----
	var pay store.WbwPayment
	want(t, joris.do("POST", "/api/wbw/payments", map[string]any{"other": S, "i_pay": true, "amount": 800}, &pay), 201)
	want(t, joris.do("POST", "/api/wbw/payments/"+itoa(pay.ID), map[string]any{"ok": true}, nil), 403) // not his to confirm
	want(t, piet.do("POST", "/api/wbw/payments/"+itoa(pay.ID), map[string]any{"ok": true}, nil), 404)
	_, sb = wbwBal(t, sanne)
	if _, ok := sb[J]; ok {
		t.Fatalf("after the Betaling Joris should be square: %v", sb)
	}
	var conf store.WbwPayment
	want(t, sanne.do("POST", "/api/wbw/payments/"+itoa(pay.ID), map[string]any{"ok": true}, &conf), 200)
	if conf.State != "klopt" {
		t.Fatalf("confirm = %+v", conf)
	}
	// Klopt niet: Lars says he paid € 8, Sanne disagrees → it doesn't count.
	var pay2 store.WbwPayment
	want(t, lars.do("POST", "/api/wbw/payments", map[string]any{"other": S, "i_pay": true, "amount": 800}, &pay2), 201)
	want(t, sanne.do("POST", "/api/wbw/payments/"+itoa(pay2.ID), map[string]any{"ok": false}, nil), 200)
	_, sb = wbwBal(t, sanne)
	if sb[L] != 800 {
		t.Fatalf("a disputed Betaling must not count: %v", sb)
	}
	// Only someone you have a history with.
	want(t, piet.do("POST", "/api/wbw/payments", map[string]any{"other": S, "i_pay": true, "amount": 100}, nil), 404)

	// ---- the red flag: Lars's band flags from € 2 ----
	want(t, lars.do("PUT", "/api/wbw/threshold", map[string]any{"cents": 200}, nil), 200)
	want(t, joris.do("PUT", "/api/wbw/threshold", map[string]any{"cents": 200}, nil), 403)
	// Lars owes Sanne 800 and is owed 500 by Joris (Fris): −300 in total.
	lov, lb := wbwBal(t, lars)
	if lb[S] != -800 || lb[J] != 500 || lov.Total != -300 || !lov.Red {
		t.Fatalf("Lars: %v total %d red %v", lb, lov.Total, lov.Red)
	}
	var mine, theirs bool
	for _, sg := range lov.Suggestions {
		if sg.FromMe && sg.Other.Member == S && sg.Amount == 300 {
			mine = true
		}
		if !sg.FromMe && sg.Other.Member == J && sg.Amount == 500 {
			theirs = true
		}
	}
	if !mine || !theirs {
		t.Fatalf("suggestions = %+v", lov.Suggestions)
	}

	// ---- blocks: Kees blocks Joris ----
	var before store.WbwExpense
	want(t, kees.do("POST", evURL+"/expenses", map[string]any{"description": "Snaren", "amount": 600, "payer": K, "parts": parts(K, 2, J, 2)}, &before), 201)
	// (Ik → Privacy only blocks members Kees can point at (KnowsMember): the block row as it would be.)
	var kacct int64
	st.DB.QueryRow(`SELECT account_id FROM members WHERE id = ?`, K).Scan(&kacct)
	var jacct int64
	st.DB.QueryRow(`SELECT account_id FROM members WHERE id = ?`, J).Scan(&jacct)
	if _, err := st.DB.Exec(`INSERT INTO person_blocks(account_id, blocked_member, blocked_account, created_at) VALUES (?, ?, ?, unixepoch())`, kacct, J, jacct); err != nil {
		t.Fatal(err)
	}
	want(t, kees.do("GET", evURL, nil, fresh(&pg)), 200)
	for _, c := range pg.Candidates {
		if c.Member == J {
			t.Fatal("a blocked person is a candidate")
		}
	}
	want(t, kees.do("POST", evURL+"/expenses", map[string]any{"description": "Bier", "amount": 600, "payer": K, "parts": parts(K, 2, J, 2)}, nil), 403)
	want(t, sanne.do("POST", evURL+"/expenses", map[string]any{"description": "Bier", "amount": 600, "payer": K, "parts": parts(S, 2, J, 2)}, nil), 403)
	want(t, joris.do("GET", evURL, nil, fresh(&pg)), 200)
	for _, e := range pg.Expenses {
		if e.ID == before.ID {
			t.Fatal("Joris still sees the expense of someone who blocked him")
		}
	}
	want(t, joris.do("POST", "/api/wbw/payments", map[string]any{"other": K, "i_pay": true, "amount": 300}, nil), 404)

	// ---- removal: out of the balances, struck for the people in it ----
	want(t, sanne.do("DELETE", "/api/wbw/expenses/"+itoa(x.ID), nil, nil), 200)
	kov, kb := wbwBal(t, kees)
	if _, ok := kb[S]; ok || len(kov.Bands) != 1 || kov.Bands[0].Balance != 2500 {
		t.Fatalf("after removing the pizza Kees has only the rehearsal, in Koperkapel: %v %+v", kb, kov.Bands)
	}
	want(t, kees.do("GET", evURL, nil, fresh(&pg)), 200)
	found := false
	for _, e := range pg.Expenses {
		if e.ID == x.ID && e.DeletedBy == "Sanne · Koperkapel" && e.Deleted && !e.CanEdit {
			found = true
		}
	}
	if !found {
		t.Fatalf("the removed pizza should stay, struck: %+v", pg.Expenses)
	}

	// ---- naar de pot: a band cost in De Wolven's pot ----
	if pg2 := (wbwEventPage{}); lars.do("GET", evURL, nil, &pg2) != 200 || pg2.PotBand != "De Wolven" {
		t.Fatalf("pot band = %+v", pg2)
	}
	var potRes map[string]int64
	want(t, lars.do("POST", evURL+"/expenses", map[string]any{"description": "Zaalhuur jam", "amount": 5000, "payer": L, "pot": true}, &potRes), 201)
	var p store.Pot
	want(t, lars.do("GET", "/api/pot?year="+today[:4], nil, &p), 200)
	if len(p.Entries) != 1 || p.Entries[0].Amount != 5000 || p.Entries[0].Event != ev.ID {
		t.Fatalf("pot = %+v", p.Entries)
	}
	want(t, lars.do("GET", evURL, nil, fresh(&pg)), 200)
	if len(pg.PotCosts) != 1 || pg.PotCosts[0].ID != potRes["pot"] || pg.PotCosts[0].Description != "Zaalhuur jam" || pg.PotCosts[0].Amount != 5000 || pg.PotCosts[0].Payer != "Lars" {
		t.Fatalf("the gig should reference the paid cost: %+v", pg.PotCosts)
	}
	for _, e := range pg.Expenses {
		if e.Description == "Zaalhuur jam" {
			t.Fatal("the ledger cost became a shared advance")
		}
	}
	for _, c := range []*client{sanne, joris} {
		want(t, c.do("GET", evURL, nil, fresh(&pg)), 200)
		if len(pg.PotCosts) > 0 {
			t.Fatal("the host's pot leaked to a visiting musician or audience member")
		}
	}
	want(t, lars.do("DELETE", "/api/pot/entries/"+itoa(potRes["pot"]), nil, nil), 204)
	want(t, lars.do("GET", evURL, nil, fresh(&pg)), 200)
	if len(pg.PotCosts) > 0 {
		t.Fatal("a deleted ledger cost remained visible at the gig")
	}
	want(t, joris.do("POST", evURL+"/expenses", map[string]any{"description": "x", "amount": 100, "payer": J, "pot": true}, nil), 403) // aanhang: no pot
	ownersComplete(t, st)
}

func itoaAll(ids []int64) string {
	s := make([]string, len(ids))
	for i, id := range ids {
		s[i] = itoa(id)
	}
	return strings.Join(s, ",")
}

// fresh empties a page before decoding into it (JSON merges into old slices).
func fresh(p *wbwEventPage) *wbwEventPage { *p = wbwEventPage{}; return p }

// A cost at no event, from Ik → Wie betaalde wat: a lid or invaller of the band
// they act in, for its lids and invallers; the day up to today; aanhang not;
// it counts in the balances, can be edited by the payer and lists the band's
// recent evenings for putting it on one after all.
func TestWbwNoEvent(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "De Wolven")
	koper, _ := st.CreateWorkspace(ctx, "Koperkapel")
	jules := joined(t, ts, st, wolven, "Jules")
	noor := joined(t, ts, st, wolven, "Noor")
	joris := joined(t, ts, st, wolven, "Joris")
	piet := joined(t, ts, st, koper, "Piet")
	st.DB.Exec(`UPDATE members SET tier = 'aanhang' WHERE display_name = 'Joris'`)
	st.DB.Exec(`UPDATE accounts SET probation_off = unixepoch()`)
	J, N, P := meID(jules), meID(noor), meID(piet)

	today := time.Now().Format("2006-01-02")
	var ev store.Event
	want(t, jules.do("POST", "/api/planner/events", map[string]any{"day": today, "part": "avond", "kind": "repetitie", "place": "Oefenhok", "state": "bevestigd"}, &ev), 201)

	var pg struct {
		wbwEventPage
		Events []struct {
			ID    int64  `json:"id"`
			Label string `json:"label"`
		} `json:"events"`
	}
	want(t, jules.do("GET", "/api/wbw/free", nil, &pg), 200)
	if pg.Me != J || len(pg.Candidates) != 2 || pg.PotBand != "De Wolven" || len(pg.Events) != 1 || pg.Events[0].ID != ev.ID {
		t.Fatalf("free page = %+v", pg)
	}
	want(t, joris.do("GET", "/api/wbw/free", nil, nil), 403) // aanhang: only at an event they went to
	want(t, joris.do("POST", "/api/wbw/expenses", map[string]any{"description": "Taxi", "amount": 2000, "payer": meID(joris), "parts": parts(meID(joris), 2)}, nil), 403)

	body := map[string]any{"description": "Snaren en een taxi", "amount": 3000, "payer": J, "mode": "weights", "parts": parts(J, 2, N, 2)}
	body["day"] = "2999-01-01"
	want(t, jules.do("POST", "/api/wbw/expenses", body, nil), 400) // not in the future
	delete(body, "day")
	body["parts"] = parts(J, 2, P, 2)
	want(t, jules.do("POST", "/api/wbw/expenses", body, nil), 403) // Piet is not in the band
	body["parts"] = parts(J, 2, N, 2)
	var x store.WbwExpense
	want(t, jules.do("POST", "/api/wbw/expenses", body, &x), 201)
	if x.Event != 0 || x.Day != today || !strings.HasSuffix(x.EventLabel, "· De Wolven") || x.Mine != 1500 {
		t.Fatalf("expense = %+v", x)
	}
	// The band's own cost: in De Wolven's running balance, not between people.
	if ov, bal := wbwBal(t, noor); len(bal) != 0 || len(ov.Bands) != 1 || ov.Bands[0].Balance != -1500 || ov.Total != -1500 {
		t.Fatalf("noor's balance with jules = %v, bands %+v", bal, ov.Bands)
	}
	body["amount"], body["rev"] = 4000, x.Rev
	want(t, jules.do("PUT", "/api/wbw/expenses/"+itoa(x.ID), body, &x), 200)
	if x.Mine != 2000 {
		t.Fatalf("edited = %+v", x)
	}
	// A band cost to the pot, also at no event.
	want(t, jules.do("POST", "/api/wbw/expenses", map[string]any{"description": "Kabels", "amount": 1200, "payer": J, "pot": true}, nil), 201)
}

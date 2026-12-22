package server

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/pot"
	"github.com/stronk-dev/akkoord/internal/store"
)

// Verrekenen (DESIGN §10.6): after a gig and an outing, one running balance
// per person per band over the pot (the gage with an invaller's fee, the
// room Bram advanced) and the band's own Wie betaalde wat (Sanne's pizza);
// the fewest transfers; only the receiver marks Betaald; an invaller sees
// only her own; a stale suggestion is refused; aanhang sees nothing.
func TestVerrekenen(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Wolven")
	nc, bc, sc := joined(t, ts, st, ws, "Noor"), joined(t, ts, st, ws, "Bram"), joined(t, ts, st, ws, "Sanne")
	vc, jc := joined(t, ts, st, ws, "Vera"), joined(t, ts, st, ws, "Joost")
	st.DB.Exec(`UPDATE members SET tier = 'invaller' WHERE display_name = 'Vera'`)
	st.DB.Exec(`UPDATE members SET tier = 'aanhang' WHERE display_name = 'Joost'`)
	noor, bram, sanne, vera := meID(nc), meID(bc), meID(sc), meID(vc)
	year := time.Now().Format("2006")
	day := year + "-01-10"

	var ev store.Event
	want(t, nc.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "optreden", "place": "Café De Ster"}, &ev), 201)
	// € 300 gage, Noor has it; Vera's fixed fee € 60 first, the rest equal.
	fee := int64(6000)
	want(t, nc.do("POST", "/api/pot/entries", map[string]any{"kind": "inkomst", "category": "gage", "day": day, "event": ev.ID, "amount": 30000, "holder": noor, "split": "fixed",
		"shares": []map[string]any{{"member": noor}, {"member": bram}, {"member": sanne}, {"member": vera, "fee": fee}}}, nil), 201)
	// Bram advanced the room, € 30: off the gage first.
	want(t, nc.do("POST", "/api/pot/entries", map[string]any{"kind": "kosten", "category": "oefenruimte", "day": day, "event": ev.ID, "amount": 3000, "holder": bram,
		"shares": potShares(noor, bram, sanne)}, nil), 201)
	// The outing: Sanne paid € 36 pizza for Noor, Bram and herself (Ik → Wie betaalde wat, no evening).
	want(t, sc.do("POST", "/api/wbw/expenses", map[string]any{"description": "Pizza", "amount": 3600, "payer": sanne, "mode": "weights", "parts": parts(noor, 2, bram, 2, sanne, 2)}, nil), 201)

	// Bram paid Sanne € 5 towards the pizza (a Betaling between two band
	// people with no cost outside the band): it counts in the band.
	want(t, bc.do("POST", "/api/wbw/payments", map[string]any{"other": sanne, "i_pay": true, "amount": 500}, nil), 201)
	var p store.Pot
	want(t, nc.do("GET", "/api/pot?year="+year, nil, &p), 200)
	if b := balances(p); b[sanne] != 9400-500 || b[bram] != 8800+500 {
		t.Fatalf("the band's own Betaling = %v", b)
	}
	st.DB.Exec(`DELETE FROM wbw_payments`)
	want(t, nc.do("GET", "/api/pot?year="+year, nil, freshPot(&p)), 200)
	b := balances(p)
	// Gage net 27000: Vera 6000, then 7000 each. Noor holds 30000.
	// Noor 7000 − 30000 − 1200 = −24200; Bram 7000 + 3000 − 1200 = 8800;
	// Sanne 7000 + 2400 = 9400; Vera 6000.
	if b[noor] != -24200 || b[bram] != 8800 || b[sanne] != 9400 || b[vera] != 6000 || len(b) != 4 {
		t.Fatalf("running balances = %v", b)
	}
	for _, x := range p.Balances {
		if x.Member == sanne && x.Wbw != 2400 || x.Member == noor && x.Wbw != -1200 {
			t.Fatalf("wbw parts = %+v", p.Balances)
		}
	}
	sug := p.Money.Suggestion
	if len(sug) != 3 || len(p.Money.Open) != 0 {
		t.Fatalf("suggestion = %+v", p.Money)
	}
	for _, x := range sug {
		if x.From != noor {
			t.Fatalf("Noor holds the money and pays everyone: %+v", sug)
		}
	}

	// Vera, invaller: only her own balance and nothing of the suggestion.
	var vp store.Pot
	want(t, vc.do("GET", "/api/pot?year="+year, nil, &vp), 200)
	if len(vp.Balances) != 1 || vp.Balances[0].Balance != 6000 || len(vp.Money.Suggestion) != 0 || !vp.Limited {
		t.Fatalf("Vera's view = %+v", vp)
	}
	want(t, vc.do("POST", "/api/pot/verrekenen", map[string]any{"transfers": sug}, nil), 403)
	want(t, jc.do("GET", "/api/pot?year="+year, nil, nil), 403)

	// A suggestion that is not what the balances say: nothing is sent.
	bad := append([]pot.Transfer{}, sug...)
	bad[0].Amount++
	want(t, nc.do("POST", "/api/pot/verrekenen", map[string]any{"transfers": bad}, nil), 409)
	var open []store.Settlement
	want(t, nc.do("POST", "/api/pot/verrekenen", map[string]any{"transfers": sug}, &open), 201)
	if len(open) != 3 {
		t.Fatalf("open = %+v", open)
	}
	var n int
	st.DB.QueryRow(`SELECT count(*) FROM scene_notices s JOIN members m ON m.account_id = s.account_id WHERE s.kind = 'wbw' AND s.what = 'verrekenen' AND m.id = ?`, vera).Scan(&n)
	if n != 1 {
		t.Fatalf("Vera: %d notices", n)
	}
	// Push and mail carry their own fixed line in the recipient's language,
	// open the band's Pot and never the amount (the bell shows it).
	settleAlert(t, vc, "verrekenen", "De Wolven verrekent: er staat een overboeking met jou klaar")
	setNoticeLanguage(t, nc, "en")
	// Open transfers do not move a balance yet.
	want(t, nc.do("GET", "/api/pot?year="+year, nil, freshPot(&p)), 200)
	if balances(p)[vera] != 6000 || len(p.Money.Open) != 3 || p.Money.Stale {
		t.Fatalf("after sending = %+v", p.Money)
	}
	var toVera store.Settlement
	for _, x := range open {
		if x.To == vera {
			toVera = x
		}
	}
	want(t, vc.do("GET", "/api/pot?year="+year, nil, freshPot(&vp)), 200)
	if len(vp.Money.Open) != 1 || vp.Money.Open[0].ID != toVera.ID || !vp.Money.Open[0].CanPay || vp.Money.Open[0].FromName != "Noor" || vp.Money.Open[0].Amount != 6000 {
		t.Fatalf("Vera sees her transfer = %+v", vp.Money)
	}

	// Only the receiver marks it Betaald: not Noor who pays, not another lid.
	want(t, nc.do("POST", "/api/pot/settlements/"+itoa(toVera.ID)+"/paid", nil, nil), 404)
	want(t, bc.do("POST", "/api/pot/settlements/"+itoa(toVera.ID)+"/paid", nil, nil), 404)
	want(t, jc.do("POST", "/api/pot/settlements/"+itoa(toVera.ID)+"/paid", nil, nil), 403)
	var paid store.Settlement
	want(t, vc.do("POST", "/api/pot/settlements/"+itoa(toVera.ID)+"/paid", nil, &paid), 200)
	if paid.State != "betaald" || paid.PaidBy != "Vera" {
		t.Fatalf("paid = %+v", paid)
	}
	want(t, vc.do("POST", "/api/pot/settlements/"+itoa(toVera.ID)+"/paid", nil, nil), 404) // once
	want(t, vc.do("GET", "/api/pot?year="+year, nil, freshPot(&vp)), 200)
	if len(vp.Balances) != 0 || len(vp.Money.Paid) != 1 {
		t.Fatalf("Vera after Betaald = %+v", vp)
	}
	st.DB.QueryRow(`SELECT count(*) FROM scene_notices s JOIN members m ON m.account_id = s.account_id WHERE s.kind = 'wbw' AND s.what = 'betaald' AND m.id = ?`, noor).Scan(&n)
	if n != 1 {
		t.Fatalf("Noor: %d betaald notices", n)
	}
	settleAlert(t, nc, "betaald", "De Wolven marked your transfer Paid")

	// Something new after sending: the rest is stale until a lid verrekent again.
	want(t, bc.do("POST", "/api/wbw/expenses", map[string]any{"description": "Snaren", "amount": 1000, "payer": bram, "mode": "weights", "parts": parts(bram, 2, sanne, 2)}, nil), 201)
	want(t, nc.do("GET", "/api/pot?year="+year, nil, freshPot(&p)), 200)
	if !p.Money.Stale || len(p.Money.Open) != 2 {
		t.Fatalf("stale = %+v", p.Money)
	}
	// Withdraw one, then verrekenen again replaces the rest.
	want(t, vc.do("DELETE", "/api/pot/settlements/"+itoa(p.Money.Open[0].ID), nil, nil), 403)
	want(t, nc.do("DELETE", "/api/pot/settlements/"+itoa(p.Money.Open[0].ID), nil, nil), 204)
	want(t, nc.do("DELETE", "/api/pot/settlements/"+itoa(toVera.ID), nil, nil), 404) // a paid one stays
	want(t, nc.do("GET", "/api/pot?year="+year, nil, freshPot(&p)), 200)
	want(t, nc.do("POST", "/api/pot/verrekenen", map[string]any{"transfers": p.Money.Suggestion}, &open), 201)
	for _, x := range open {
		c := map[int64]*client{noor: nc, bram: bc, sanne: sc}[x.To]
		want(t, c.do("POST", "/api/pot/settlements/"+itoa(x.ID)+"/paid", nil, nil), 200)
	}
	want(t, nc.do("GET", "/api/pot?year="+year, nil, freshPot(&p)), 200)
	if len(p.Balances) != 0 || len(p.Money.Suggestion) != 0 || len(p.Money.Open) != 0 || p.Money.Stale {
		t.Fatalf("everyone square = %+v %+v", p.Balances, p.Money)
	}
	// In Ik → Wie betaalde wat the band's own pizza counts in De Wolven, square now.
	ov, people := wbwBal(t, sc)
	if len(people) != 0 || len(ov.Bands) != 0 || ov.Total != 0 {
		t.Fatalf("Sanne's overview = %+v", ov)
	}
}

// The pot is a party: money the pot holds goes out, and a lid marks a
// transfer to the pot Betaald.
func TestVerrekenenThePot(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "De Wolven")
	nc, bc := joined(t, ts, st, ws, "Noor"), joined(t, ts, st, ws, "Bram")
	noor, bram := meID(nc), meID(bc)
	year := time.Now().Format("2006")
	// Bram holds a € 50 gage, half for the pot, half for Noor.
	want(t, nc.do("POST", "/api/pot/entries", map[string]any{"kind": "inkomst", "category": "gage", "day": year + "-01-02", "amount": 5000, "holder": bram,
		"shares": potShares(0, noor)}, nil), 201)
	var p store.Pot
	want(t, nc.do("GET", "/api/pot?year="+year, nil, &p), 200)
	if len(p.Money.Suggestion) != 2 {
		t.Fatalf("suggestion = %+v", p.Money.Suggestion)
	}
	var open []store.Settlement
	want(t, nc.do("POST", "/api/pot/verrekenen", map[string]any{"transfers": p.Money.Suggestion}, &open), 201)
	for _, x := range open {
		if x.To == 0 {
			want(t, bc.do("POST", "/api/pot/settlements/"+itoa(x.ID)+"/paid", nil, nil), 200) // any lid for the pot
		} else {
			want(t, nc.do("POST", "/api/pot/settlements/"+itoa(x.ID)+"/paid", nil, nil), 200)
		}
	}
	want(t, nc.do("GET", "/api/pot?year="+year, nil, freshPot(&p)), 200)
	if len(p.Balances) != 0 || p.Kas != 2500 {
		t.Fatalf("after = %+v kas %d", p.Balances, p.Kas)
	}
	// Noor buys strings for € 40, borne by the pot: it pays her its € 25 and
	// owes the rest until it has money. Nothing suggests the empty pot pays.
	want(t, nc.do("POST", "/api/pot/entries", map[string]any{"kind": "kosten", "category": "gear", "day": year + "-01-03", "amount": 4000, "holder": noor,
		"shares": potShares(0)}, nil), 201)
	want(t, nc.do("GET", "/api/pot?year="+year, nil, freshPot(&p)), 200)
	if len(p.Money.Suggestion) != 1 || p.Money.Suggestion[0] != (pot.Transfer{From: 0, To: noor, Amount: 2500}) {
		t.Fatalf("the pot pays what it holds: %+v", p.Money.Suggestion)
	}
	want(t, nc.do("POST", "/api/pot/verrekenen", map[string]any{"transfers": p.Money.Suggestion}, &open), 201)
	want(t, nc.do("POST", "/api/pot/settlements/"+itoa(open[0].ID)+"/paid", nil, nil), 200)
	want(t, nc.do("GET", "/api/pot?year="+year, nil, freshPot(&p)), 200)
	if b := balances(p); b[noor] != 1500 || b[0] != -1500 || p.Kas != 0 || len(p.Money.Suggestion) != 0 || p.Money.Stale {
		t.Fatalf("the rest runs on: %v kas %d %+v", b, p.Kas, p.Money)
	}
}

// settleAlert: c's bell has the Verrekenen notice what, with its push and
// mail line body, the band's slug and a path to that band's Pot.
func settleAlert(t *testing.T, c *client, what, body string) {
	t.Helper()
	var ns []alertNotice
	want(t, c.do("GET", "/api/notices", nil, &ns), 200)
	for _, n := range ns {
		if n.Kind != "scene-wbw" || n.What != what {
			continue
		}
		if n.HomeSlug != "de-wolven" || n.Alert == nil || n.Alert.Kind != "wbw" || n.Alert.Body != body || n.Alert.Path != "/b/de-wolven/band/geld" || strings.Contains(n.Alert.Body+n.Alert.Title, "€") {
			t.Fatalf("%s notice = %+v alert %+v", what, n.BandNotice, n.Alert)
		}
		return
	}
	t.Fatalf("no %s notice in %+v", what, ns)
}

func freshPot(p *store.Pot) *store.Pot { *p = store.Pot{}; return p }

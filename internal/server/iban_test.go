package server

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// An optional own account number (E53, DESIGN §10.6): mod-97 checked; shown
// only to whoever owes that person, next to that transfer (the payer of an
// open Verrekenen transfer, and a person who owes them in Wie betaalde wat);
// never to the receiver's other band mates, an invaller who is not paying,
// another band, the member list, a band export or another person's export.
func TestOwnIBANOnlyForTheDebtor(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Wolven")
	koper, _ := st.CreateWorkspace(ctx, "Koperkapel")
	nc, bc, vc, sc := joined(t, ts, st, ws, "Noor"), joined(t, ts, st, ws, "Bram"), joined(t, ts, st, ws, "Vera"), joined(t, ts, st, ws, "Sanne")
	kc := joined(t, ts, st, koper, "Kees")
	st.DB.Exec(`UPDATE members SET tier = 'invaller' WHERE display_name = 'Vera'`)
	noor, bram, vera, sanne, kees := meID(nc), meID(bc), meID(vc), meID(sc), meID(kc)
	acct := func(m int64) (a int64) {
		st.DB.QueryRow(`SELECT account_id FROM members WHERE id = ?`, m).Scan(&a)
		return
	}
	const veraIBAN, bramIBAN, keesIBAN = "NL91 ABNA 0417 1643 00", "BE68 5390 0754 7034", "DE89 3704 0044 0532 0130 00"
	secrets := []string{"NL91ABNA0417164300", veraIBAN, "BE68539007547034", bramIBAN, "DE89370400440532013000", keesIBAN}
	leaks := func(who string, body []byte, allowed ...string) {
		t.Helper()
		s := string(body)
	next:
		for _, x := range secrets {
			for _, a := range allowed {
				if strings.ReplaceAll(x, " ", "") == strings.ReplaceAll(a, " ", "") {
					continue next
				}
			}
			if strings.Contains(s, x) {
				t.Fatalf("%s sees %s: %s", who, x, s)
			}
		}
	}

	// ---- setting it: mod 97, grouped, removable ----
	var mine store.MyIBAN
	want(t, vc.do("GET", "/api/me/rekening", nil, &mine), 200)
	if mine.IBAN != "" {
		t.Fatalf("empty = %+v", mine)
	}
	want(t, vc.do("PUT", "/api/me/rekening", map[string]any{"iban": "NL91 ABNA 0417 1643 01"}, nil), 400)
	want(t, vc.do("PUT", "/api/me/rekening", map[string]any{"iban": "nl91abna0417164300", "name": "  V.  de Vries "}, &mine), 200)
	if mine.IBAN != veraIBAN || mine.Name != "V. de Vries" || mine.At == 0 {
		t.Fatalf("set = %+v", mine)
	}
	want(t, bc.do("PUT", "/api/me/rekening", map[string]any{"iban": bramIBAN}, nil), 200)
	want(t, kc.do("PUT", "/api/me/rekening", map[string]any{"iban": keesIBAN, "name": "K. Smit"}, nil), 200)

	// ---- Verrekenen: Noor holds the € 300 gage; Vera's fee € 60, the rest equal ----
	year := time.Now().Format("2006")
	day := year + "-01-10"
	var ev store.Event
	want(t, nc.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "optreden", "place": "Café De Ster"}, &ev), 201)
	want(t, nc.do("POST", "/api/pot/entries", map[string]any{"kind": "inkomst", "category": "gage", "day": day, "event": ev.ID, "amount": 30000, "holder": noor, "split": "fixed",
		"shares": []map[string]any{{"member": noor}, {"member": bram}, {"member": sanne}, {"member": vera, "fee": 6000}}}, nil), 201)
	var p store.Pot
	want(t, nc.do("GET", "/api/pot?year="+year, nil, &p), 200)
	if len(p.Money.Suggestion) != 3 {
		t.Fatalf("suggestion = %+v", p.Money)
	}
	_, body, _ := nc.raw("GET", "/api/pot?year="+year, nil, nil)
	leaks("Noor before Verrekenen", body) // a suggestion is no debt yet
	want(t, nc.do("POST", "/api/pot/verrekenen", map[string]any{"transfers": p.Money.Suggestion}, nil), 201)

	// Noor pays: she sees Vera's and Bram's numbers on their transfers, and
	// that Sanne has none.
	want(t, nc.do("GET", "/api/pot?year="+year, nil, freshPot(&p)), 200)
	got := map[int64]store.Settlement{}
	for _, x := range p.Money.Open {
		got[x.To] = x
	}
	if x := got[vera]; x.PayTo == nil || x.PayTo.IBAN != veraIBAN || x.PayTo.Name != "V. de Vries" || x.NoIBAN {
		t.Fatalf("Noor → Vera = %+v", x)
	}
	if x := got[bram]; x.PayTo == nil || x.PayTo.IBAN != bramIBAN || x.PayTo.Name != "" {
		t.Fatalf("Noor → Bram = %+v", x)
	}
	if x := got[sanne]; x.PayTo != nil || !x.NoIBAN {
		t.Fatalf("Noor → Sanne = %+v", x)
	}
	if p.Money.AskIBAN {
		t.Fatal("Noor is owed nothing")
	}
	// Bram, a lid who receives: never Vera's number; Sanne, owed and without
	// one, is asked; Vera, invaller: none of the others'.
	_, body, _ = bc.raw("GET", "/api/pot?year="+year, nil, nil)
	leaks("Bram", body)
	var sp store.Pot
	want(t, sc.do("GET", "/api/pot?year="+year, nil, &sp), 200)
	_, body, _ = sc.raw("GET", "/api/pot?year="+year, nil, nil)
	leaks("Sanne", body)
	if !sp.Money.AskIBAN {
		t.Fatalf("Sanne is owed and has no number: %+v", sp.Money)
	}
	_, body, _ = vc.raw("GET", "/api/pot?year="+year, nil, nil)
	leaks("Vera", body)
	_, body, _ = kc.raw("GET", "/api/pot?year="+year, nil, nil)
	leaks("Kees in another band", body)
	_, body, _ = nc.raw("GET", "/api/members", nil, nil)
	leaks("the member list", body)
	_, body, _ = nc.raw("GET", "/api/me", nil, nil)
	leaks("Noor's /api/me", body)

	// Once Vera marks it Betaald, nobody owes her: her number goes.
	want(t, vc.do("POST", "/api/pot/settlements/"+itoa(got[vera].ID)+"/paid", nil, nil), 200)
	_, body, _ = nc.raw("GET", "/api/pot?year="+year, nil, nil)
	leaks("Noor after Betaald", body, bramIBAN)

	// ---- Wie betaalde wat across bands: Kees paid € 20 for Noor and himself ----
	now := time.Now().UnixMilli()
	res, err := st.DB.Exec(`INSERT INTO wbw_expenses (event_label, day, description, amount, payer, created_by, created_at, updated_at)
		VALUES ('Jam', ?, 'Pizza', 2000, ?, ?, ?, ?)`, time.Now().Format("2006-01-02"), kees, kees, now, now)
	if err != nil {
		t.Fatal(err)
	}
	xid, _ := res.LastInsertId()
	st.DB.Exec(`INSERT INTO wbw_parts (expense_id, member_id, weight, amount) VALUES (?, ?, 2, 1000), (?, ?, 2, 1000)`, xid, noor, xid, kees)
	ov, bal := wbwBal(t, nc)
	if bal[kees] != -1000 {
		t.Fatalf("Noor owes Kees: %v", bal)
	}
	for _, b := range ov.People {
		if b.Member == kees && (b.PayTo == nil || b.PayTo.IBAN != keesIBAN || b.PayTo.Name != "K. Smit") {
			t.Fatalf("Noor's line to Kees = %+v", b)
		}
	}
	_, body, _ = kc.raw("GET", "/api/wbw", nil, nil)
	leaks("Kees, who is owed", body)
	_, body, _ = bc.raw("GET", "/api/wbw", nil, nil)
	leaks("Bram, not in it", body)
	want(t, kc.do("PUT", "/api/me/rekening", map[string]any{"iban": ""}, nil), 200)
	if ov, _ := wbwBal(t, kc); !ov.AskIBAN {
		t.Fatalf("Kees is owed and has no number now: %+v", ov)
	}
	if ov, _ := wbwBal(t, nc); len(ov.People) != 1 || ov.People[0].PayTo != nil || !ov.People[0].NoIBAN {
		t.Fatalf("Noor after Kees removed it = %+v", ov.People)
	}

	// ---- exports (the zips): one's own only ----
	zipText := func(c *client, path string) []byte {
		t.Helper()
		code, body, _ := c.raw("GET", path, nil, nil)
		if code != 200 {
			t.Fatalf("%s = %d", path, code)
		}
		var all []byte
		for _, f := range unzip(t, body) {
			all = append(all, f...)
		}
		return all
	}
	for _, c := range []*client{nc, sc, kc} {
		leaks("another person's export", zipText(c, "/api/account/export"))
	}
	mineZip := zipText(bc, "/api/account/export")
	leaks("Bram's export", mineZip, bramIBAN)
	var acctDoc struct {
		Rekeningnummer map[string]any `json:"rekeningnummer"`
	}
	code, body, _ := bc.raw("GET", "/api/account/export", nil, nil)
	if code == 200 {
		json.Unmarshal(unzip(t, body)["account.json"], &acctDoc)
	}
	if acctDoc.Rekeningnummer["iban"] != "BE68539007547034" {
		t.Fatalf("Bram's own number in his account.json: %+v", acctDoc)
	}
	leaks("the band export", zipText(nc, "/api/band/export"))
	bx, err := st.BandData(ctx, ws)
	if err != nil {
		t.Fatal(err)
	}
	j, _ := json.Marshal(bx.Docs)
	leaks("the band export docs", j)

	// ---- deleting the account removes it ----
	if _, err := st.DeleteAccount(ctx, acct(vera), "Vera", store.DeleteOpts{}); err != nil {
		t.Fatal(err)
	}
	var left int
	st.DB.QueryRow(`SELECT count(*) FROM accounts WHERE coalesce(iban, '') != '' OR iban_name != ''`).Scan(&left)
	if left != 1 { // Bram's
		t.Fatalf("%d numbers left", left)
	}
}

// An open Pot follows the receiver's number live (E53 follow-up): when the
// receiver adds, changes or removes it, a "pot changed" event goes to the
// payers of their open transfers (every lid when the pot pays) and to the
// receiver, and to nobody else: not a lid who is not paying, an invaller
// who is not paying, or another band. The event carries no number; each page
// reads its Pot again through PotPayTo.
func TestOwnIBANRefreshesAnOpenPot(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Wolven")
	koper, _ := st.CreateWorkspace(ctx, "Koperkapel")
	nc, bc, vc, sc := joined(t, ts, st, ws, "Noor"), joined(t, ts, st, ws, "Bram"), joined(t, ts, st, ws, "Vera"), joined(t, ts, st, ws, "Sanne")
	kc := joined(t, ts, st, koper, "Kees")
	st.DB.Exec(`UPDATE members SET tier = 'invaller' WHERE display_name = 'Vera'`)
	noor, vera, sanne := meID(nc), meID(vc), meID(sc)
	now := time.Now().UnixMilli()
	// Open: Noor pays Sanne, the pot pays Sanne, Noor pays Vera's fee.
	for _, x := range [][2]int64{{noor, sanne}, {0, sanne}, {noor, vera}} {
		if _, err := st.DB.Exec(`INSERT INTO settlements (workspace_id, from_member, to_member, amount, created_by, created_at) VALUES (?, ?, ?, 500, ?, ?)`, ws, x[0], x[1], noor, now); err != nil {
			t.Fatal(err)
		}
	}
	names := []string{"Noor", "Bram", "Vera", "Sanne", "Kees"}
	chs := map[string]<-chan liveEvent{}
	for i, c := range []*client{nc, bc, vc, sc, kc} {
		ch, done := stream(t, c, "page"+names[i])
		defer done()
		chs[names[i]] = ch
	}
	time.Sleep(100 * time.Millisecond)
	potEv := func(ch <-chan liveEvent, wait time.Duration) bool {
		end := time.After(wait)
		for {
			select {
			case ev, ok := <-ch:
				if !ok {
					return false
				}
				if ev.Type == "changed" && ev.Topic == "pot" {
					if strings.Contains(mustJSON(ev), "NL91") || strings.Contains(mustJSON(ev), "BE68") {
						t.Fatalf("the event carries a number: %+v", ev)
					}
					return true
				}
			case <-end:
				return false
			}
		}
	}
	expect := func(what string, yes ...string) {
		t.Helper()
		in := map[string]bool{}
		for _, n := range yes {
			in[n] = true
			if !potEv(chs[n], time.Second) {
				t.Fatalf("%s: %s's open Pot is not told", what, n)
			}
		}
		for _, n := range names {
			if !in[n] && potEv(chs[n], 300*time.Millisecond) {
				t.Fatalf("%s: %s is told, but owes nothing to them", what, n)
			}
		}
	}

	// Sanne adds hers: Noor pays her, the pot pays her (every lid: Bram),
	// Sanne's own Pot drops the ask; Vera (invaller) and Kees are not told.
	want(t, sc.do("PUT", "/api/me/rekening", map[string]any{"iban": "NL91 ABNA 0417 1643 00"}, nil), 200)
	expect("Sanne adds", "Noor", "Bram", "Sanne")
	// Vera changes hers (adds, then changes): only Noor, who pays her, and Vera.
	want(t, vc.do("PUT", "/api/me/rekening", map[string]any{"iban": "BE68 5390 0754 7034"}, nil), 200)
	expect("Vera adds", "Noor", "Vera")
	want(t, vc.do("PUT", "/api/me/rekening", map[string]any{"iban": "BE68 5390 0754 7034", "name": "V. de Vries"}, nil), 200)
	expect("Vera changes the name", "Noor", "Vera")
	// Removing it is a change too.
	want(t, sc.do("PUT", "/api/me/rekening", map[string]any{"iban": ""}, nil), 200)
	expect("Sanne removes", "Noor", "Bram", "Sanne")
	// Bram is owed nothing: only his own pages.
	want(t, bc.do("PUT", "/api/me/rekening", map[string]any{"iban": "NL91 ABNA 0417 1643 00"}, nil), 200)
	expect("Bram adds", "Bram")
	// A refused number changes nothing and tells nobody.
	want(t, vc.do("PUT", "/api/me/rekening", map[string]any{"iban": "NL91 ABNA 0417 1643 01"}, nil), 400)
	expect("a refused number")
	// Once Vera's transfer is Betaald, her change reaches only her.
	st.DB.Exec(`UPDATE settlements SET state = 'betaald' WHERE to_member = ?`, vera)
	want(t, vc.do("PUT", "/api/me/rekening", map[string]any{"iban": ""}, nil), 200)
	expect("Vera after Betaald", "Vera")
}

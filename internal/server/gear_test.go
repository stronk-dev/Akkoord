package server

import (
	"bytes"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestGear(t *testing.T) {
	ts, st := setup(t)
	ctx := t.Context()
	ws, _ := st.CreateWorkspace(ctx, "Trio")
	ws2, _ := st.CreateWorkspace(ctx, "Buren")
	a, b, c := joined(t, ts, st, ws, "Anna"), joined(t, ts, st, ws, "Pim"), joined(t, ts, st, ws, "Rik")
	x := joined(t, ts, st, ws2, "Noor")
	const path = "/api/gear"
	want(t, a.do("GET", "/band/spullen", nil, nil), 200)
	board := func(p *client) store.GearBoard {
		t.Helper()
		var b store.GearBoard
		want(t, p.do("GET", path, nil, &b), 200)
		return b
	}
	change := func(p *client, q store.GearChange, status int) {
		t.Helper()
		want(t, p.do("POST", path, q, nil), status)
	}
	change(a, store.GearChange{Action: "add", Name: " "}, 400)
	change(a, store.GearChange{Action: "add", Name: "  Bass amp  "}, 200)
	today := board(b).Today
	day, _ := time.Parse(time.DateOnly, today)
	tomorrow := day.AddDate(0, 0, 1).Format(time.DateOnly)
	item := func() store.GearItem { t.Helper(); return board(c).Items[0] }
	g := item()
	if g.Name != "Bass amp" || g.Keeper != meID(a) || g.Base == 0 || len(board(x).Items) > 0 {
		t.Fatal(g)
	}
	q := func(action string, loan int64) store.GearChange {
		g := item()
		return store.GearChange{Action: action, Item: g.ID, Loan: loan, Base: g.Base, From: today, Until: today}
	}
	change(x, q("ask", 0), 404)
	change(a, q("ask", 0), 403)
	ask := q("ask", 0)
	ask.Until = "9999-02-31"
	change(b, ask, 400)
	ask.Until = tomorrow
	change(b, ask, 200)
	change(c, ask, 409)
	change(b, q("ask", 0), 409)
	ask = q("ask", 0)
	ask.From, ask.Until = tomorrow, tomorrow
	change(c, ask, 200)
	loans := item().Loans
	if len(loans) != 2 {
		t.Fatal(loans)
	}
	first, second := loans[0].ID, loans[1].ID
	change(b, q("reserve", first), 403)
	change(a, q("archive", 0), 403)
	// Same revision, two real concurrent approvals. Their inclusive date
	// ranges share one day. The losing request must not be handed over.
	left, right := q("reserve", first), q("reserve", second)
	codes := make(chan int, 2)
	for _, cmd := range []store.GearChange{left, right} {
		go func() { codes <- a.do("POST", path, cmd, nil) }()
	}
	u, v := <-codes, <-codes
	if !(u == 200 && v == 409 || u == 409 && v == 200) {
		t.Fatalf("race %d %d", u, v)
	}
	loans = item().Loans
	if loans[0].State == "declined" {
		if loans[1].State != "reserved" {
			t.Fatal(loans)
		}
		change(a, q("handover", second), 403)
		change(c, q("cancel", second), 200)
		change(b, q("ask", 0), 200)
		for _, l := range item().Loans {
			if l.State == "asked" {
				first = l.ID
			}
		}
		change(a, q("reserve", first), 200)
	} else if loans[0].State != "reserved" || loans[1].State != "declined" {
		t.Fatal(loans)
	}
	change(a, q("handover", first), 200)
	change(b, q("return", first), 403)
	change(a, q("cancel", first), 403)
	// Move the planned return into yesterday without changing the server clock.
	if _, err := st.DB.Exec("UPDATE gear_loans SET first_day='2001-01-01',last_day='2001-01-02' WHERE id=?", first); err != nil {
		t.Fatal(err)
	}
	if !item().Loans[0].Overdue {
		t.Fatal("missing overdue flag")
	}
	change(c, q("ask", 0), 200)
	var next int64
	for _, l := range item().Loans {
		if l.State == "asked" {
			next = l.ID
		}
	}
	change(a, q("reserve", next), 200)
	change(a, q("handover", next), 403)
	if err := st.RemoveMember(ctx, ws, meID(a)); err != nil {
		t.Fatal(err)
	}
	if g = item(); !g.Retired || len(g.Loans) != 1 || g.Loans[0].State != "out" {
		t.Fatal(g)
	}
	change(b, q("return", first), 403)
	change(c, q("return", first), 200)
	if len(board(c).Items) != 0 {
		t.Fatal("personal gear of departed member still offered")
	}
	change(b, store.GearChange{Action: "add", Name: "PA", Band: true}, 200)
	change(b, q("ask", 0), 200)
	id := item().Loans[0].ID
	change(b, q("reserve", id), 403)
	change(c, q("reserve", id), 200)
	change(c, q("handover", id), 200)
	if _, err := st.DB.Exec("UPDATE members SET tier='invaller' WHERE id=?", meID(b)); err != nil {
		t.Fatal(err)
	}
	want(t, b.do("GET", path, nil, nil), 403)
	change(b, q("return", id), 403)
	if item().Keeper != 0 {
		t.Fatal("unavailable custodian")
	}
	change(c, q("claim", 0), 200)
	ret := q("return", id)
	change(c, ret, 200)
	change(c, ret, 409)
	if l := item().Loans[0]; l.State != "returned" || l.By != "Rik" {
		t.Fatal(l)
	}
	change(c, q("archive", 0), 200)
	// Band exports include receipts. A personal download is limited to the
	// member's own items and requests, including when a borrower lost access.
	for _, check := range []struct {
		p          *client
		path, file string
		amp, pa    bool
	}{
		{c, "/api/band/export", "index.json", true, true},
		{x, "/api/band/export", "index.json", false, false},
		{b, "/api/account/export", "spullen.json", false, false},
		{c, "/api/account/export", "spullen.json", true, true},
	} {
		code, body, _ := check.p.raw("GET", check.path, nil, nil)
		want(t, code, 200)
		data := unzip(t, body)[check.file]
		if len(data) == 0 || bytes.Contains(data, []byte("Bass amp")) != check.amp || bytes.Contains(data, []byte(`"PA"`)) != check.pa {
			t.Fatalf("gear export %s", check.path)
		}
	}
	if len(board(c).Items) > 0 {
		t.Fatal("archive")
	}
}

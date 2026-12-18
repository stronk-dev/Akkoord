package server

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Minimum age 16 (U12): every way in that makes an account asks "Ik ben 16
// of ouder" and keeps the time of that declaration with the account.

func accounts(t *testing.T, st *store.Store) int {
	t.Helper()
	var n int
	if err := st.DB.QueryRow(`SELECT count(*) FROM accounts`).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func declaredAt(t *testing.T, st *store.Store, acct int64) int64 {
	t.Helper()
	var at *int64
	if err := st.DB.QueryRow(`SELECT age16_at FROM accounts WHERE id = ?`, acct).Scan(&at); err != nil {
		t.Fatal(err)
	}
	if at == nil {
		return 0
	}
	return *at
}

// An invitation: no new account without the tick; with it, the account
// keeps the date. Joining another band signed in asks nothing new.
func TestJoinNeedsAge16(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	tok, err := st.CreateSetup(ctx, ws, time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	before := accounts(t, st)
	c := newClient(t, ts.URL)
	var out map[string]any
	want(t, c.do("POST", "/api/join", map[string]any{"token": tok, "name": "Anna"}, &out), 400)
	if out["age16"] != true || out["message"] == "" {
		t.Fatalf("refusal = %v", out)
	}
	want(t, c.do("POST", "/api/join", map[string]any{"token": tok, "name": "Anna", "age16": false}, nil), 400)
	if n := accounts(t, st); n != before {
		t.Fatalf("an account was made without the declaration: %d → %d", before, n)
	}
	want(t, c.do("POST", "/api/join", map[string]any{"token": tok, "name": "Anna", "age16": true}, nil), 200)
	acct := accountOf(t, c)
	if at := declaredAt(t, st, acct); at == 0 || at > time.Now().Unix()+5 {
		t.Fatalf("declaration date = %d", at)
	}
	// Signed in, a second band: the account exists, no new tick.
	other, _ := st.CreateWorkspace(ctx, "Kraaien")
	tok2, _ := st.CreateSetup(ctx, other, time.Hour)
	want(t, c.do("POST", "/api/join", map[string]any{"token": tok2, "name": "Anna"}, nil), 200)
	// An invite with approval: refused before the request is even made.
	link, err := st.CreateInvite(ctx, ws, 0, time.Hour, store.TierLid)
	if err != nil {
		t.Fatal(err)
	}
	g := newClient(t, ts.URL)
	want(t, g.do("POST", "/api/join", map[string]any{"token": link.Token, "name": "Gijs"}, nil), 400)
	var n int
	st.DB.QueryRow(`SELECT count(*) FROM join_requests`).Scan(&n)
	if n != 0 {
		t.Fatal("a join request was stored without the declaration")
	}
}

// Band aanvragen: the form needs the tick; the start code makes an account
// with the request's declaration. A request from before the rule asks it
// at the start, and the code keeps working until then.
func TestBandRequestNeedsAge16(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	var out map[string]any
	want(t, newClient(t, ts.URL).do("POST", "/api/band-requests", map[string]any{"name": "Lotte", "band": "De Nieuwe", "note": "bas"}, &out), 400)
	if out["age16"] != true {
		t.Fatalf("refusal = %v", out)
	}
	if _, err := st.AddBandRequest(ctx, store.BandRequest{Name: "Lotte", Band: "De Nieuwe", Note: "bas"}); !errors.Is(err, store.ErrAge16) {
		t.Fatalf("store without the tick: %v", err)
	}
	approve := func(name string) string {
		t.Helper()
		code, err := st.AddBandRequest(ctx, store.BandRequest{Name: name, Band: name + "s", Note: "gitaar", Age16: true})
		if err != nil {
			t.Fatal(err)
		}
		var id int64
		st.DB.QueryRow(`SELECT max(id) FROM band_requests`).Scan(&id)
		if err := st.DecideRequest(ctx, store.CLI, id, true, ""); err != nil {
			t.Fatal(err)
		}
		s, err := st.BandRequestStatus(ctx, code)
		if err != nil || s.Start == "" || !s.Age16 {
			t.Fatalf("status = %+v, %v", s, err)
		}
		return s.Start
	}
	start := approve("Lotte")
	var declared int64
	st.DB.QueryRow(`SELECT age16_at FROM band_requests WHERE name = 'Lotte'`).Scan(&declared)
	c := newClient(t, ts.URL)
	want(t, c.do("POST", "/api/band-requests/start", map[string]any{"code": start}, nil), 200)
	if at := declaredAt(t, st, accountOf(t, c)); at != declared || at == 0 {
		t.Fatalf("account declaration %d, request %d", at, declared)
	}
	// A request made before the rule: no declaration stored.
	start = approve("Bram")
	st.DB.Exec(`UPDATE band_requests SET age16_at = NULL WHERE name = 'Bram'`)
	before := accounts(t, st)
	b := newClient(t, ts.URL)
	want(t, b.do("POST", "/api/band-requests/start", map[string]any{"code": start}, &out), 400)
	if out["age16"] != true || accounts(t, st) != before {
		t.Fatalf("legacy start without the tick: %v", out)
	}
	want(t, b.do("POST", "/api/band-requests/start", map[string]any{"code": start, "age16": true}, nil), 200)
	if declaredAt(t, st, accountOf(t, b)) == 0 {
		t.Fatal("the legacy start kept no declaration")
	}
}

// The personal export still shows an old "jonger dan 16" mark, and the
// date of the declaration.
func TestExportKeepsOldMinorMark(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	m := joined(t, ts, st, ws, "Mia")
	acct := accountOf(t, m)
	st.DB.Exec(`UPDATE members SET minor = 1 WHERE account_id = ?`, acct)
	x, err := st.MyData(ctx, acct)
	if err != nil {
		t.Fatal(err)
	}
	ms, _ := x.Docs["memberships"].([]map[string]any)
	if len(ms) != 1 || ms[0]["marked_under_16"] != int64(1) {
		t.Fatalf("memberships = %v", x.Docs["memberships"])
	}
	a, _ := x.Docs["account"].([]map[string]any)
	if len(a) != 1 || a[0]["declared_16_or_older_at"] == nil {
		t.Fatalf("account = %v", x.Docs["account"])
	}
}

// Beheer removes an account reported as younger than 16, with the same
// removal as Account verwijderen. Only for that category.
func TestAdminRemovesReportedUnder16(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	beheer, _ := st.CreateWorkspace(ctx, "Beheer")
	wolven, _ := st.CreateWorkspace(ctx, "Wolven")
	adm := joined(t, ts, st, beheer, "Admin")
	makeAdmin(t, st, adm)
	a := joined(t, ts, st, wolven, "Anna")
	m := joined(t, ts, st, wolven, "Mia")
	trusted(t, st, a, m)
	mia, miaAcct := meIn(t, m, "").ID, accountOf(t, m)
	var spam, young struct{ ID int64 }
	want(t, a.do("POST", "/api/reports", map[string]any{"kind": "member", "id": mia, "category": "spam"}, &spam), 201)
	want(t, a.do("POST", "/api/reports", map[string]any{"kind": "member", "id": mia, "category": "jonger16"}, &young), 201)
	want(t, adm.do("POST", "/api/admin/reports/"+itoa(spam.ID), map[string]any{"action": "remove"}, nil), 400)
	want(t, m.do("GET", "/api/me", nil, nil), 200)
	want(t, adm.do("POST", "/api/admin/reports/"+itoa(young.ID), map[string]any{"action": "remove", "reason": "jonger dan 16"}, nil), 204)
	want(t, m.do("GET", "/api/me", nil, nil), 401)
	var gone *int64
	st.DB.QueryRow(`SELECT deleted_at FROM accounts WHERE id = ?`, miaAcct).Scan(&gone)
	if gone == nil {
		t.Fatal("the account is not removed")
	}
	log, _ := st.ModLog(ctx, 10)
	if len(log) == 0 || log[0].Action != store.ModRemove {
		t.Fatalf("modlog = %+v", log)
	}
	r, _ := st.ReportByID(ctx, young.ID)
	if r.State != "actioned" {
		t.Fatalf("report = %+v", r)
	}
}

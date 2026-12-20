package server

import (
	"context"
	"io"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// An admin in no band (an operator who plays in no band on the server, or
// whose last band ended): the admin flag alone opens /beheer and every
// /api/admin route, with the same fresh sign-in; band routes keep refusing
// the account, and nobody else gains anything from being in no band.
func TestAdminInNoBand(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	o := joined(t, ts, st, ws, "Olaf")
	x := joined(t, ts, st, ws, "Xander")
	makeAdmin(t, st, o)
	endMembership(t, st, o)
	endMembership(t, st, x) // in no band, no admin

	var me map[string]any
	want(t, o.do("GET", "/api/me", nil, &me), 200)
	if me["tier"] != store.TierNone || me["admin"] != true {
		t.Fatalf("bandless admin me = %v", me)
	}
	page := func(c *client, path string) int {
		res, err := c.c.Get(ts.URL + path)
		if err != nil {
			t.Fatal(err)
		}
		io.Copy(io.Discard, res.Body)
		res.Body.Close()
		return res.StatusCode
	}
	want(t, page(o, "/beheer"), 200)
	want(t, page(x, "/beheer"), 404)

	// Every admin read answers, as for an admin in a band.
	for _, p := range []string{"/api/admin", "/api/admin/bands", "/api/admin/accounts", "/api/admin/requests", "/api/admin/log",
		"/api/admin/reports", "/api/admin/invites", "/api/admin/pleinen", "/api/admin/health", "/api/admin/about",
		"/api/admin/recoveries", "/api/admin/lifecycle", "/api/admin/jobs", "/api/admin/storage", "/api/admin/mail"} {
		if code := o.do("GET", p, nil, nil); code != 200 {
			t.Errorf("bandless admin GET %s = %d, want 200", p, code)
		}
		// In no band and not an admin: still a plain 404.
		if code := x.do("GET", p, nil, nil); code != 404 {
			t.Errorf("bandless non-admin GET %s = %d, want 404", p, code)
		}
	}
	// A change is logged under the account's name.
	want(t, o.do("PUT", "/api/admin/access", map[string]string{"mode": "allowlist"}, nil), 204)
	var log []store.LogEntry
	want(t, o.do("GET", "/api/admin/log", nil, &log), 200)
	if len(log) == 0 || log[0].Action != "access" || log[0].Actor != "Olaf" {
		t.Fatalf("log = %+v", log)
	}
	want(t, o.do("PUT", "/api/admin/access", map[string]string{"mode": "open"}, nil), 204)
	// The overview names the admin's own account (Jij in Mensen).
	var ov map[string]any
	want(t, o.do("GET", "/api/admin", nil, &ov), 200)
	if int64(ov["me"].(float64)) != accountOf(t, o) {
		t.Fatalf("overview me = %v", ov["me"])
	}
	// A founder's band request: the admin in no band decides it.
	if _, err := st.DB.Exec(`INSERT INTO band_requests(status_hash, name, band_name, note, created_at, expires_at) VALUES (randomblob(16), 'Lotte', 'De Nieuwe', 'Ik speel bas.', unixepoch(), unixepoch()+14*86400)`); err != nil {
		t.Fatal(err)
	}
	// Vandaag (the no-band start page) says Beheer waits, as it does in a band.
	var start struct {
		Roles []struct{ Role, Text, Href string }
	}
	want(t, o.do("GET", "/api/me/start", nil, &start), 200)
	if len(start.Roles) != 1 || start.Roles[0].Href != "/beheer" || !strings.HasPrefix(start.Roles[0].Text, "Beheer · 1 bandaanvraag") {
		t.Fatalf("start roles = %+v", start.Roles)
	}
	var q []struct{ ID int64 }
	want(t, o.do("GET", "/api/admin/requests", nil, &q), 200)
	if len(q) != 1 {
		t.Fatalf("requests = %+v", q)
	}
	want(t, o.do("POST", "/api/admin/requests/"+itoa(q[0].ID), map[string]any{"approve": true}, nil), 204)
	// A plein needs a band that runs it: none of the admin's own to fall back on.
	want(t, o.do("POST", "/api/admin/pleinen", map[string]any{"title": "Gear", "kind": "onderwerp", "audience": "muzikanten"}, nil), 400)
	var pl store.Plein
	want(t, o.do("POST", "/api/admin/pleinen", map[string]any{"title": "Gear", "kind": "onderwerp", "audience": "muzikanten", "owner": ws}, &pl), 201)

	// Band routes still refuse the account, admin or not.
	for _, p := range [][2]string{{"GET", "/api/songs"}, {"GET", "/api/members"}, {"GET", "/api/planner?from=2026-01-01&to=2026-01-31"}, {"GET", "/api/setlists"}, {"POST", "/api/songs"}} {
		if code := o.do(p[0], p[1], map[string]string{"title": "x"}, nil); code != 403 {
			t.Errorf("bandless admin %s %s = %d, want 403", p[0], p[1], code)
		}
	}
	want(t, o.do("GET", "/api/b/wolven/songs", nil, nil), 403)

	// The fresh sign-in rule holds as in a band.
	staleAll(t, st)
	var out map[string]any
	want(t, o.do("GET", "/api/admin", nil, &out), 403)
	if out["reauth"] != true {
		t.Fatalf("stale bandless admin: %v", out)
	}
	want(t, o.do("PUT", "/api/account/password", map[string]string{"username": "olaf", "password": "lang-genoeg-1"}, nil), 200)
	want(t, o.do("POST", "/api/account/reauth", map[string]string{"password": "lang-genoeg-1"}, nil), 200)
	want(t, o.do("GET", "/api/admin", nil, nil), 200)

	// Revoked (by another admin): 404 again, in no band as in a band.
	makeAdmin(t, st, a)
	if err := st.SetAdmin(ctx, store.CLI, accountOf(t, o), false); err != nil {
		t.Fatal(err)
	}
	want(t, o.do("GET", "/api/admin", nil, nil), 404)
	want(t, page(o, "/beheer"), 404)
}

// Beheerder worden with a code works in no band too: an operator need not
// play in a band on their own server.
func TestAdminClaimInNoBand(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	joined(t, ts, st, ws, "Anna")
	o := joined(t, ts, st, ws, "Olaf")
	endMembership(t, st, o)
	code, err := st.AdminClaimCode(ctx)
	if err != nil {
		t.Fatal(err)
	}
	var out map[string]bool
	want(t, o.do("POST", "/api/account/admin-claim", map[string]string{"code": code}, &out), 200)
	if !out["admin"] {
		t.Fatalf("claim = %v", out)
	}
	want(t, o.do("GET", "/api/admin/requests", nil, nil), 200)
}

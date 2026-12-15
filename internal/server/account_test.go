package server

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

type phrasePayload struct{ Phrase string }

func preview(t *testing.T, c *client) phrasePayload {
	t.Helper()
	var p phrasePayload
	want(t, c.do("POST", "/api/account/preview", nil, &p), 200)
	if len(strings.Fields(p.Phrase)) != 12 {
		t.Fatal("expected 12 words")
	}
	return p
}

func TestRecovery(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Band")
	a := joined(t, ts, st, ws, "Anna")
	id := meID(a)
	b := joined(t, ts, st, ws, "Bas")
	d := newClient(t, ts.URL)
	guest := newClient(t, ts.URL)
	want(t, guest.do("GET", "/api/account", nil, nil), 401)
	want(t, guest.do("POST", "/api/account/preview", nil, nil), 401)
	var link struct{ Token string }
	want(t, a.do("POST", "/api/devices", nil, &link), 200)
	approveJoin(t, a, d, link.Token, "")
	p := preview(t, a)
	want(t, guest.do("POST", "/api/recover", p, nil), 404)
	want(t, b.do("POST", "/api/account/activate", p, nil), 404)
	want(t, d.do("POST", "/api/account/activate", p, nil), 404)
	want(t, a.do("POST", "/api/account/activate", p, nil), 204)
	draft := preview(t, d)
	next := preview(t, a)
	want(t, a.do("POST", "/api/account/activate", next, nil), 204)
	want(t, d.do("POST", "/api/account/activate", draft, nil), 404)
	want(t, guest.do("POST", "/api/recover", p, nil), 404)
	want(t, a.do("POST", "/api/devices", nil, &link), 200)
	pending, path := requestJoin(t, a, guest, link.Token, "")
	want(t, a.do("POST", path, map[string]bool{"approve": true}, nil), 204)
	abandoned := preview(t, a)
	want(t, guest.do("POST", "/api/recover", abandoned, nil), 404)
	next.Phrase = strings.ToUpper(strings.ReplaceAll(next.Phrase, " ", "-"))
	var m store.Member
	want(t, guest.do("POST", "/api/recover", next, &m), 200)
	if m.ID != id || m.Workspace.ID != ws || meID(guest) != id {
		t.Fatal("identity changed")
	}
	for _, old := range []*client{a, d} {
		want(t, old.do("GET", "/api/me", nil, nil), 401)
		want(t, old.do("POST", "/api/recover", next, nil), 404)
	}
	want(t, a.do("POST", "/api/claim", pending, nil), 404)
	want(t, b.do("GET", "/api/me", nil, nil), 200)
	var account store.Account
	want(t, guest.do("GET", "/api/account", nil, &account), 200)
	if account.Recovery || len(account.Devices) != 1 || !account.Devices[0].Current {
		t.Fatal("invalid recovery state")
	}
}

func TestRecoveryRaceAndRemoval(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Band")
	a := joined(t, ts, st, ws, "Anna")
	id := meID(a)
	p := preview(t, a)
	if _, err := st.DB.Exec("UPDATE sessions SET draft_until=0"); err != nil {
		t.Fatal(err)
	}
	want(t, a.do("POST", "/api/account/activate", p, nil), 404)
	p = preview(t, a)
	want(t, a.do("POST", "/api/account/activate", p, nil), 204)
	want(t, a.do("POST", "/api/logout", nil, nil), 204)
	results := make(chan error, 2)
	for range 2 {
		go func() { _, _, err := st.Recover(ctx, p.Phrase); results <- err }()
	}
	x, y := <-results, <-results
	if !(x == nil && y == store.ErrNotFound || y == nil && x == store.ErrNotFound) {
		t.Fatalf("concurrent recovery: %v %v", x, y)
	}
	b := joined(t, ts, st, ws, "Bas")
	p = preview(t, b)
	want(t, b.do("POST", "/api/account/activate", p, nil), 204)
	if err := st.RemoveMember(ctx, ws, meID(b)); err != nil {
		t.Fatal(err)
	}
	want(t, a.do("POST", "/api/recover", p, nil), 404)
	var count int
	if err := st.DB.QueryRow("SELECT count(*) FROM sessions WHERE account_id=(SELECT account_id FROM members WHERE id=?)", id).Scan(&count); err != nil || count != 1 {
		t.Fatal("expected one session")
	}
}

func TestRevokeDevice(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Band")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	d := newClient(t, ts.URL)
	var link struct{ Token string }
	want(t, a.do("POST", "/api/devices", nil, &link), 200)
	approveJoin(t, a, d, link.Token, "")
	var acct store.Account
	want(t, a.do("GET", "/api/account", nil, &acct), 200)
	if len(acct.Devices) != 2 || !acct.Devices[0].Current || acct.Devices[1].Current {
		t.Fatal("incorrect device list")
	}
	ch, closeStream := stream(t, d, "revoked")
	defer closeStream()
	path := "/api/devices/" + acct.Devices[1].Ref
	want(t, b.do("DELETE", path, nil, nil), 404)
	want(t, d.do("DELETE", path, nil, nil), 404)
	want(t, a.do("DELETE", path, nil, nil), 204)
	end := time.After(2 * time.Second)
	for {
		select {
		case _, ok := <-ch:
			if !ok {
				want(t, d.do("GET", "/api/me", nil, nil), 401)
				want(t, a.do("GET", "/api/me", nil, nil), 200)
				return
			}
		case <-end:
			t.Fatal("stream still connected")
		}
	}
}

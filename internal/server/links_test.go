package server

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"regexp"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/invite"
	"github.com/stronk-dev/akkoord/internal/store"
)

func want(t *testing.T, got, want int) {
	t.Helper()
	if got != want {
		t.Fatalf("got %d, want %d", got, want)
	}
}

func requestJoin(t *testing.T, owner, b *client, tok, name string) (store.Pending, string) {
	t.Helper()
	var pending store.Pending
	want(t, b.do("POST", "/api/join", map[string]any{"token": tok, "name": name, "age16": true}, &pending), 202)
	if pending.Ticket == "" || len(pending.Check) != 4 {
		t.Fatal("missing ticket or check number")
	}
	want(t, b.do("GET", "/api/songs", nil, nil), 401)
	want(t, b.do("POST", "/api/claim", pending, nil), 202)
	var list []store.Request
	want(t, owner.do("GET", "/api/requests", nil, &list), 200)
	for _, r := range list {
		if r.Check == pending.Check && r.Name == name {
			return pending, fmt.Sprintf("/api/requests/%d", r.ID)
		}
	}
	t.Fatal("missing approval")
	return pending, ""
}

// deviceJoin types a device code (as a person would: lower case, a space)
// on b: no approval step, b is signed in at once.
func deviceJoin(t *testing.T, b *client, tok string) {
	t.Helper()
	typed := strings.ToLower(tok[:4] + " " + tok[4:])
	want(t, b.do("POST", "/api/join", map[string]string{"token": typed}, nil), 200)
	want(t, b.do("GET", "/api/me", nil, nil), 200)
}

func approveJoin(t *testing.T, owner, b *client, tok, name string) {
	t.Helper()
	p, path := requestJoin(t, owner, b, tok, name)
	want(t, owner.do("POST", path, map[string]bool{"approve": true}, nil), 204)
	want(t, b.do("POST", "/api/claim", p, nil), 200)
	want(t, b.do("POST", "/api/claim", p, nil), 404)
}

func TestLinkAccess(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Bánd!")
	other, _ := st.CreateWorkspace(ctx, "Other")
	a := joined(t, ts, st, ws, "A")
	mate := joined(t, ts, st, ws, "B")
	outsider := joined(t, ts, st, other, "Z")
	guest := newClient(t, ts.URL)
	var link struct{ Token, Path string }
	want(t, a.do("POST", "/api/invites", nil, &link), 200)
	if !strings.HasPrefix(link.Path, "/i/de-band/") {
		t.Fatal("wrong band slug")
	}
	want(t, guest.do("GET", "/api/invites/"+strings.Replace(link.Token, "de-band/", "other/", 1), nil, nil), 404)
	p, path := requestJoin(t, a, guest, link.Token, "Guest")
	yes := map[string]bool{"approve": true}
	want(t, outsider.do("POST", path, yes, nil), 404)
	want(t, guest.do("POST", path, yes, nil), 401)
	want(t, mate.do("POST", path, map[string]bool{"approve": false}, nil), 204)
	want(t, guest.do("POST", "/api/claim", p, nil), 404)
	p, path = requestJoin(t, a, guest, link.Token, "Guest")
	want(t, mate.do("POST", path, yes, nil), 204)
	var links []store.Link
	want(t, a.do("GET", "/api/links", nil, &links), 200)
	if len(links) != 1 || links[0].Kind != "invite" {
		t.Fatal(links)
	}
	revoke := "/api/links/" + links[0].Ref
	want(t, outsider.do("DELETE", revoke, nil, nil), 404)
	want(t, mate.do("DELETE", revoke, nil, nil), 204)
	want(t, guest.do("POST", "/api/claim", p, nil), 404)
	want(t, guest.do("POST", "/api/join", link, nil), 404)
	want(t, a.do("POST", "/api/devices", nil, &link), 200)
	if !strings.HasPrefix(link.Path, "/d/") {
		t.Fatal(link.Path)
	}
	if ok, _ := regexp.MatchString(`^/d/[`+invite.PairAlphabet+`]{8}$`, link.Path); !ok {
		t.Fatal(link.Path)
	}
	want(t, mate.do("GET", "/api/links", nil, &links), 200)
	if len(links) != 0 {
		t.Fatal("device link visible to another member")
	}
	// The code says nothing about whose it is.
	var info store.InviteInfo
	want(t, guest.do("GET", "/api/invites/"+link.Token, nil, &info), 200)
	if !info.Device || info.Member != "" || info.Workspace.ID != 0 {
		t.Fatalf("device code leaks its owner: %+v", info)
	}
	// Expired: no login.
	if _, err := st.DB.Exec("UPDATE invites SET expires_at=1 WHERE member_id IS NOT NULL"); err != nil {
		t.Fatal(err)
	}
	want(t, guest.do("POST", "/api/join", map[string]string{"token": link.Token}, nil), 404)
	want(t, guest.do("GET", "/api/me", nil, nil), 401)
	// A fresh one works once, typed any way.
	want(t, a.do("POST", "/api/devices", nil, &link), 200)
	deviceJoin(t, guest, link.Token)
	want(t, newClient(t, ts.URL).do("POST", "/api/join", map[string]string{"token": link.Token}, nil), 404)
}

func TestLegacyToken(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Band")
	token, h := store.NewToken()
	if _, err := st.DB.Exec("INSERT INTO invites(token_hash,workspace_id) VALUES(?,?)", h, ws); err != nil {
		t.Fatal(err)
	}
	b := newClient(t, ts.URL)
	want(t, b.do("POST", "/api/join", map[string]any{"token": token, "name": "B", "age16": true}, nil), 200)
}

func TestAttempts(t *testing.T) {
	a := attempts{proxy: netip.MustParseAddr("192.0.2.1")}
	fail := a.limit(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(404) })
	ok := a.limit(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(200) })
	send := func(h http.HandlerFunc, peer, real string) int {
		r := httptest.NewRequest("GET", "/", nil)
		r.RemoteAddr = peer + ":80"
		r.Header.Set("X-Real-IP", real)
		w := httptest.NewRecorder()
		h(w, r)
		return w.Code
	}
	for range perIP + 1 {
		want(t, send(ok, "192.0.2.2", ""), 200)
	}
	for range perIP {
		want(t, send(fail, "192.0.2.2", ""), 404)
	}
	want(t, send(fail, "192.0.2.2", "192.0.2.3"), 429)
	for i := perIP; i < global; i++ {
		want(t, send(fail, "192.0.2.1", fmt.Sprintf("198.51.100.%d", i/perIP)), 404)
	}
	want(t, send(fail, "192.0.2.4", ""), 429)
	a.minute--
	want(t, send(fail, "192.0.2.4", ""), 404)
}

func TestClaimRaceAndCancel(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Band")
	a := joined(t, ts, st, ws, "A")
	guest := newClient(t, ts.URL)
	var link struct{ Token string }
	want(t, a.do("POST", "/api/invites", nil, &link), 200)
	p, path := requestJoin(t, a, guest, link.Token, "G")
	want(t, guest.do("POST", "/api/claim", map[string]any{"ticket": p.Ticket, "cancel": true}, nil), 204)
	want(t, a.do("POST", path, map[string]bool{"approve": true}, nil), 404)
	p, path = requestJoin(t, a, guest, link.Token, "G")
	want(t, a.do("POST", path, map[string]bool{"approve": true}, nil), 204)
	results := make(chan error, 2)
	for range 2 {
		go func() { _, _, err := st.Claim(ctx, p.Ticket, 0); results <- err }()
	}
	e1, e2 := <-results, <-results
	if !((e1 == nil && e2 == store.ErrNotFound) || (e2 == nil && e1 == store.ErrNotFound)) {
		t.Fatalf("concurrent claims: %v, %v", e1, e2)
	}
}

func TestRevokeShare(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Band")
	a := joined(t, ts, st, ws, "A")
	b := newClient(t, ts.URL)
	sh, err := st.CreateSheet(ctx, ws, 0, "Jazz", []byte(`{"chords":[]}`), "")
	if err != nil {
		t.Fatal(err)
	}
	var link struct{ Token, Ref string }
	want(t, a.do("POST", fmt.Sprintf("/api/sheets/%d/share", sh.ID), nil, &link), 200)
	want(t, b.do("GET", "/api/s/"+link.Token, nil, nil), 200)
	want(t, b.do("DELETE", "/api/links/"+link.Ref, nil, nil), 401)
	want(t, a.do("DELETE", "/api/links/"+link.Ref, nil, nil), 204)
	want(t, b.do("GET", "/api/s/"+link.Token, nil, nil), 404)
	want(t, a.do("GET", fmt.Sprintf("/api/sheets/%d", sh.ID), nil, nil), 200)
}

package server

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The trust layer (trust.go, DESIGN §10.5).

type who struct {
	ID      int64 `json:"id"`
	Account int64 `json:"account"`
}

func meIn(t *testing.T, c *client, slug string) who {
	t.Helper()
	var w who
	p := "/api/me"
	if slug != "" {
		p = "/api/b/" + slug + "/me"
	}
	want(t, c.do("GET", p, nil, &w), 200)
	return w
}

func trusted(t *testing.T, st *store.Store, cs ...*client) {
	t.Helper()
	for _, c := range cs {
		if err := st.LiftProbation(context.Background(), store.CLI, accountOf(t, c)); err != nil {
			t.Fatal(err)
		}
	}
}

func listBand(t *testing.T, c *client, slug string) {
	t.Helper()
	want(t, c.do("PUT", "/api/b/"+slug+"/directory/profile", map[string]any{"listed": true, "city": "Utrecht"}, nil), 200)
}

type privacyRes struct {
	Privacy  store.Privacy       `json:"privacy"`
	Blocks   []store.PersonBlock `json:"blocks"`
	Incoming []store.Contact     `json:"incoming"`
	Outgoing []store.Contact     `json:"outgoing"`
}

func privacyOf(t *testing.T, c *client) privacyRes {
	t.Helper()
	var p privacyRes
	want(t, c.do("GET", "/api/me/privacy", nil, &p), 200)
	return p
}

// captureServer: an option that hands the test the server itself.
func captureServer(p **server) Option { return func(s *server) { *p = s } }

// Contact requests: findable people of a listed band, one message ≤ 500,
// accept opens a space between the bands with the request as its first
// message; ignore is silent; 5 a day; one per person per 30 days.
func TestContactRequests(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "Wolven")
	kraaien, _ := st.CreateWorkspace(ctx, "Kraaien")
	a := joined(t, ts, st, wolven, "Anna")
	b := joined(t, ts, st, wolven, "Bas")
	k := joined(t, ts, st, kraaien, "Kees")
	trusted(t, st, a, b, k)
	listBand(t, a, slugOf(t, st, wolven))

	var people []store.ContactPerson
	want(t, k.do("GET", "/api/directory/"+itoa(wolven)+"/people", nil, &people), 200)
	if len(people) != 0 {
		t.Fatalf("nobody opted in yet: %+v", people)
	}
	want(t, a.do("PUT", "/api/me/privacy", map[string]bool{"findable": true}, nil), 200)
	want(t, k.do("GET", "/api/directory/"+itoa(wolven)+"/people", nil, &people), 200)
	anna := meIn(t, a, "").ID
	if len(people) != 1 || people[0].Member != anna || people[0].Name != "Anna" {
		t.Fatalf("people = %+v", people)
	}
	// An unlisted band's people are not there to see.
	want(t, a.do("GET", "/api/directory/"+itoa(kraaien)+"/people", nil, nil), 404)

	want(t, k.do("POST", "/api/contact", map[string]any{"to": anna, "text": strings.Repeat("x", 501)}, nil), 400)
	want(t, k.do("POST", "/api/contact", map[string]any{"to": anna, "text": "  "}, nil), 400)
	var sent store.Contact
	want(t, k.do("POST", "/api/contact", map[string]any{"to": anna, "text": "Hoi Anna, wij zoeken een toetsenist voor een avond."}, &sent), 201)
	if sent.State != "pending" || sent.To != "Anna · Wolven" {
		t.Fatalf("sent = %+v", sent)
	}
	want(t, k.do("POST", "/api/contact", map[string]any{"to": anna, "text": "Nog een keer"}, nil), 409)
	p := privacyOf(t, a)
	if len(p.Incoming) != 1 || p.Incoming[0].From != "Kees · Kraaien" || !strings.Contains(p.Incoming[0].Text, "toetsenist") {
		t.Fatalf("incoming = %+v", p.Incoming)
	}
	if kinds := alertKinds(t, a); len(kinds) == 0 || kinds[0] != "contact_request" {
		t.Fatalf("alerts = %v", kinds)
	}
	// Only the recipient decides.
	want(t, k.do("POST", "/api/contact/"+itoa(sent.ID), map[string]string{"action": "accept"}, nil), 404)
	want(t, b.do("POST", "/api/contact/"+itoa(sent.ID), map[string]string{"action": "accept"}, nil), 404)
	var acc struct{ Space int64 }
	want(t, a.do("POST", "/api/contact/"+itoa(sent.ID), map[string]string{"action": "accept", "mode": "bands"}, &acc), 200)
	if acc.Space == 0 {
		t.Fatal("accept opened no space")
	}
	var sp struct {
		Space store.Space
	}
	want(t, k.do("GET", "/api/spaces/"+itoa(acc.Space), nil, &sp), 200)
	if len(sp.Space.Bands) != 2 {
		t.Fatalf("space bands = %+v", sp.Space.Bands)
	}
	var convs []store.Conv
	want(t, a.do("GET", "/api/convs?space="+itoa(acc.Space), nil, &convs), 200)
	var page struct{ Messages []store.Message }
	want(t, a.do("GET", "/api/convs/"+itoa(convs[0].ID)+"/messages", nil, &page), 200)
	if len(page.Messages) != 1 || !strings.Contains(page.Messages[0].Body, "toetsenist") || page.Messages[0].AuthorName != "Kees" {
		t.Fatalf("first message = %+v", page.Messages)
	}
	if out := privacyOf(t, k).Outgoing; len(out) != 1 || out[0].State != "accepted" || out[0].Space != acc.Space {
		t.Fatalf("outgoing = %+v", out)
	}
	// Now they share a space: no request needed.
	want(t, a.do("PUT", "/api/me/privacy", map[string]bool{"findable": true}, nil), 200)
	want(t, b.do("PUT", "/api/me/privacy", map[string]bool{"findable": true}, nil), 200)
	var out map[string]any
	want(t, k.do("POST", "/api/contact", map[string]any{"to": meIn(t, b, "").ID, "text": "Hoi Bas"}, &out), 409)
	if out["already"] != true {
		t.Fatalf("already = %v", out)
	}

	// Ignore is silent; the per-day limit; contact closed.
	uilen, _ := st.CreateWorkspace(ctx, "Uilen")
	u := joined(t, ts, st, uilen, "Uma")
	trusted(t, st, u)
	want(t, u.do("POST", "/api/contact", map[string]any{"to": anna, "text": "Hoi"}, &sent), 201)
	want(t, a.do("POST", "/api/contact/"+itoa(sent.ID), map[string]string{"action": "ignore"}, nil), 200)
	if o := privacyOf(t, u).Outgoing; len(o) != 1 || o[0].State != "pending" {
		t.Fatalf("ignored should look pending to the sender: %+v", o)
	}
	if len(privacyOf(t, a).Incoming) != 0 {
		t.Fatal("ignored request still listed")
	}
	want(t, a.do("PUT", "/api/me/privacy", map[string]bool{"contact_open": false}, nil), 200)
	want(t, u.do("POST", "/api/contact", map[string]any{"to": meIn(t, b, "").ID, "text": "Hoi Bas"}, nil), 201)
	out = nil
	want(t, u.do("GET", "/api/directory/"+itoa(wolven)+"/people", nil, &people), 200)
	for _, x := range people {
		if x.Member == anna {
			t.Fatal("closed for requests but still listed")
		}
	}
	for i := 0; i < 3; i++ {
		x := joined(t, ts, st, wolven, "Extra"+itoa(int64(i)))
		want(t, u.do("POST", "/api/contact", map[string]any{"to": meIn(t, x, "").ID, "text": "Hoi"}, nil), 201)
	}
	x := joined(t, ts, st, wolven, "Zesde")
	want(t, u.do("POST", "/api/contact", map[string]any{"to": meIn(t, x, "").ID, "text": "Hoi"}, nil), 429)
}

// Person blocks hit the blocked person's whole account (both ways: the
// blocked one cannot reach the blocker from any hat, the blocker cannot
// reach the blocked hat), stay invisible to the blocked one, and never show
// the blocker that two hats are one person.
func TestPersonBlocksBothWays(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "Wolven")
	kraaien, _ := st.CreateWorkspace(ctx, "Kraaien")
	uilen, _ := st.CreateWorkspace(ctx, "Uilen")
	j := joined(t, ts, st, wolven, "Joris")
	k := joined(t, ts, st, kraaien, "Kees")
	want(t, joinWith(t, k, st, uilen, "Kees"), 200) // Kees has a second hat
	trusted(t, st, j, k)
	ks, us := slugOf(t, st, kraaien), slugOf(t, st, uilen)
	kKraaien, kUilen := meIn(t, k, ks).ID, meIn(t, k, us).ID
	listBand(t, j, slugOf(t, st, wolven))
	listBand(t, k, ks)
	listBand(t, k, us)
	joris := meIn(t, j, "").ID

	// A space between Wolven and Kraaien (Kees asks, Joris accepts); Kees writes.
	var c store.Contact
	want(t, k.do("POST", "/api/b/"+ks+"/contact", map[string]any{"to": joris, "text": "Samen spelen?"}, &c), 201)
	var acc struct{ Space int64 }
	want(t, j.do("POST", "/api/contact/"+itoa(c.ID), map[string]string{"action": "accept", "mode": "bands"}, &acc), 200)
	var convs []store.Conv
	want(t, j.do("GET", "/api/convs?space="+itoa(acc.Space), nil, &convs), 200)
	code, msg := postIn(t, k, ks, convs[0].ID, map[string]any{"text": "Ik heb een vraag"})
	want(t, code, 201)

	// Joris blocks "Kees · Kraaien".
	var b store.PersonBlock
	want(t, j.do("POST", "/api/person-blocks", map[string]int64{"member": kKraaien}, &b), 201)
	if b.Name != "Kees · Kraaien" {
		t.Fatalf("block = %+v", b)
	}
	// Blocking a member you could not have met: 404 (no probing of ids).
	lonely, _ := st.CreateWorkspace(ctx, "Kluizenaars")
	l := joined(t, ts, st, lonely, "Lex")
	want(t, j.do("POST", "/api/person-blocks", map[string]int64{"member": meIn(t, l, "").ID}, nil), 404)
	// Blocking yourself: 400.
	want(t, k.do("POST", "/api/b/"+ks+"/person-blocks", map[string]int64{"member": kUilen}, nil), 400)

	// Joris no longer sees what that member writes (a stub).
	var page struct{ Messages []store.Message }
	want(t, j.do("GET", "/api/convs/"+itoa(convs[0].ID)+"/messages", nil, &page), 200)
	for _, m := range page.Messages {
		if m.ID == msg.ID && (!m.Blocked || m.Body != "") {
			t.Fatalf("blocked author's message = %+v", m)
		}
	}
	// Kees sees his own words as before: nothing tells him.
	page.Messages = nil
	want(t, k.do("GET", "/api/b/"+ks+"/convs/"+itoa(convs[0].ID)+"/messages", nil, &page), 200)
	for _, m := range page.Messages {
		if m.Blocked || m.Body == "" {
			t.Fatalf("the blocked one sees a change: %+v", m)
		}
	}

	// Kraaien leave the space again (else they are simply in touch).
	want(t, k.do("POST", "/api/b/"+ks+"/spaces/"+itoa(acc.Space)+"/leave", nil, nil), 204)

	// The blocked one, from the other hat: the request looks sent, never arrives.
	jorisOther, _ := st.CreateWorkspace(ctx, "Joris solo")
	want(t, joinWith(t, j, st, jorisOther, "Joris"), 200)
	listBand(t, j, slugOf(t, st, jorisOther))
	solo := meIn(t, j, slugOf(t, st, jorisOther)).ID
	var c2 store.Contact
	want(t, k.do("POST", "/api/b/"+us+"/contact", map[string]any{"to": solo, "text": "Hoi weer"}, &c2), 201)
	if c2.State != "pending" {
		t.Fatalf("sender sees %q", c2.State)
	}
	if in := privacyOf(t, j).Incoming; len(in) != 0 {
		t.Fatalf("blocked person's request arrived: %+v", in)
	}
	if o := privacyOf(t, k).Outgoing; len(o) == 0 || o[0].State != "pending" {
		t.Fatalf("outgoing = %+v", o)
	}
	// The blocker cannot reach the hat he blocked …
	want(t, j.do("PUT", "/api/me/privacy", map[string]bool{"findable": true}, nil), 200)
	want(t, k.do("PUT", "/api/me/privacy", map[string]bool{"findable": true}, nil), 200)
	var out map[string]any
	want(t, j.do("POST", "/api/b/"+slugOf(t, st, jorisOther)+"/contact", map[string]any{"to": kKraaien, "text": "Toch even"}, &out), 409)
	if out["blocked"] != true {
		t.Fatalf("blocker → blocked hat: %v", out)
	}
	// … but the other hat looks like anyone else: nothing links the two.
	var people []store.ContactPerson
	want(t, j.do("GET", "/api/b/"+slugOf(t, st, jorisOther)+"/directory/"+itoa(uilen)+"/people", nil, &people), 200)
	if len(people) != 1 || people[0].Member != kUilen || people[0].State != "" {
		t.Fatalf("Uilen people for the blocker = %+v", people)
	}
	want(t, j.do("GET", "/api/b/"+slugOf(t, st, jorisOther)+"/directory/"+itoa(kraaien)+"/people", nil, &people), 200)
	if len(people) != 1 || people[0].State != "blocked" {
		t.Fatalf("Kraaien people for the blocker = %+v", people)
	}
	var bl []store.PersonBlock
	want(t, j.do("GET", "/api/person-blocks", nil, &bl), 200)
	if len(bl) != 1 || bl[0].Member != kKraaien || strings.Contains(bl[0].Name, "Uilen") {
		t.Fatalf("block list = %+v", bl)
	}
	// Unblock: requests arrive again.
	want(t, j.do("DELETE", "/api/person-blocks/"+itoa(kKraaien), nil, nil), 204)
	want(t, k.do("POST", "/api/b/"+us+"/contact", map[string]any{"to": joris, "text": "Nu wel?"}, nil), 201)
	if in := privacyOf(t, j).Incoming; len(in) != 1 || in[0].From != "Kees · Uilen" {
		t.Fatalf("after unblocking = %+v", in)
	}
}

// mayReach itself: probation, freeze, blocks, minors, closed contact.
func TestMayReach(t *testing.T) {
	var srv *server
	opt, skip := skipClock()
	ts, st := setupWith(t, opt, captureServer(&srv))
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "Wolven")
	kraaien, _ := st.CreateWorkspace(ctx, "Kraaien")
	a := joined(t, ts, st, wolven, "Anna")
	m := joined(t, ts, st, wolven, "Mia")
	k := joined(t, ts, st, kraaien, "Kees")
	A, M, K := accountOf(t, a), accountOf(t, m), accountOf(t, k)
	is := func(err, target error, what string) {
		t.Helper()
		if !errors.Is(err, target) || (target == nil && err != nil) {
			t.Fatalf("%s: %v, want %v", what, err, target)
		}
	}
	if err := srv.mayReach(ctx, A, K, "wave"); err == nil {
		t.Fatal("unknown action allowed")
	}
	// Probation: links, contact, channels and jam signups; posting and rsvp go.
	for _, act := range []string{"link", "contact", "channel-create", "jam-signup"} {
		is(srv.mayReach(ctx, K, 0, act), errProbation, "probation "+act)
	}
	is(srv.mayReach(ctx, K, 0, "post"), nil, "probation post")
	is(srv.mayReach(ctx, K, A, "rsvp"), nil, "probation rsvp")
	skip(15 * 24 * time.Hour) // over after 14 days
	is(srv.mayReach(ctx, K, A, "contact"), nil, "after probation")
	// Freeze: nothing social.
	srv.st.DB.Exec(`UPDATE accounts SET frozen_until = ? WHERE id = ?`, time.Now().Add(30*24*time.Hour).Unix(), K)
	is(srv.mayReach(ctx, K, 0, "post"), errFrozen, "frozen post")
	srv.st.DB.Exec(`UPDATE accounts SET frozen_until = NULL WHERE id = ?`, K)
	// A block: the blocked one cannot reach the blocker; the other way is
	// left to the caller (it knows the member).
	listBand(t, k, slugOf(t, st, kraaien))
	want(t, a.do("POST", "/api/person-blocks", map[string]int64{"member": meIn(t, k, "").ID}, nil), 201)
	is(srv.mayReach(ctx, K, A, "contact"), errBlocked, "blocked → blocker")
	is(srv.mayReach(ctx, K, A, "post"), errBlocked, "blocked → blocker post")
	is(srv.mayReach(ctx, A, K, "contact"), nil, "blocker → blocked account")
	// Minors: no contact either way, no DMs outside a shared band.
	want(t, a.do("PUT", "/api/members/"+itoa(meIn(t, m, "").ID)+"/minor", map[string]bool{"on": true}, nil), 200)
	is(srv.mayReach(ctx, K, M, "contact"), errMinor, "contact → minor")
	is(srv.mayReach(ctx, M, K, "contact"), errMinor, "minor → contact")
	is(srv.mayReach(ctx, K, M, "post"), errMinor, "DM → minor outside a band")
	is(srv.mayReach(ctx, A, M, "post"), nil, "DM → minor in a shared band")
	// Contact closed.
	want(t, k.do("PUT", "/api/me/privacy", map[string]bool{"contact_open": false}, nil), 200)
	is(srv.mayReach(ctx, A, K, "contact"), errBlocked, "closed")
	// Messages are neutral.
	if reachMessage(errMinor) != reachMessage(errBlocked) {
		t.Fatal("a minor must read like any refusal")
	}
}

// Probation over HTTP: no contact requests, no link in a space; the admin
// lifts it; admins are never on probation.
func TestProbation(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "Wolven")
	kraaien, _ := st.CreateWorkspace(ctx, "Kraaien")
	a := joined(t, ts, st, wolven, "Anna")
	k := joined(t, ts, st, kraaien, "Kees")
	makeAdmin(t, st, a)
	listBand(t, a, slugOf(t, st, wolven))
	want(t, a.do("PUT", "/api/me/privacy", map[string]bool{"findable": true}, nil), 200)
	anna := meIn(t, a, "").ID
	var out map[string]any
	want(t, k.do("POST", "/api/contact", map[string]any{"to": anna, "text": "Hoi"}, &out), 403)
	if out["reach"] != "probation" || !strings.Contains(out["message"].(string), "proeftijd") {
		t.Fatalf("probation contact = %v", out)
	}
	if p := privacyOf(t, k).Privacy; p.ProbationUntil == 0 {
		t.Fatal("Ik → Privacy shows no probation")
	}
	// A space (made by the admin, who is not on probation, inviting Kraaien).
	var sp store.Space
	want(t, a.do("POST", "/api/spaces", map[string]string{"name": "Samen"}, &sp), 201)
	var inv struct{ Token string }
	want(t, a.do("POST", "/api/spaces/"+itoa(sp.ID)+"/invites", nil, &inv), 201)
	want(t, k.do("POST", "/api/space-invites/"+inv.Token, nil, nil), 200)
	var convs []store.Conv
	want(t, k.do("GET", "/api/convs?space="+itoa(sp.ID), nil, &convs), 200)
	ks := slugOf(t, st, kraaien)
	code, _ := postIn(t, k, ks, convs[0].ID, map[string]any{"text": "Volg ons op https://example.com/wij"})
	want(t, code, 403)
	code, _ = postIn(t, k, ks, convs[0].ID, map[string]any{"text": "kijk op www.voorbeeld.nl"})
	want(t, code, 403)
	code, _ = postIn(t, k, ks, convs[0].ID, map[string]any{"text": "Hoi allemaal"})
	want(t, code, 201)
	// The admin's own link goes.
	code, _ = postIn(t, a, slugOf(t, st, wolven), convs[0].ID, map[string]any{"text": "Zie https://example.com/plan"})
	want(t, code, 201)
	// In the band's own channels links were never limited.
	var own []store.Conv
	want(t, k.do("GET", "/api/convs", nil, &own), 200)
	code, _ = postIn(t, k, ks, own[0].ID, map[string]any{"text": "https://example.com/intern"})
	want(t, code, 201)
	// The admin lifts it (logged); then links and requests work.
	K := accountOf(t, k)
	want(t, a.do("PUT", "/api/admin/accounts/"+itoa(K)+"/trust", map[string]bool{"lift_probation": true}, nil), 204)
	code, _ = postIn(t, k, ks, convs[0].ID, map[string]any{"text": "Volg ons op https://example.com/wij"})
	want(t, code, 201)
	var log []store.ModEntry
	want(t, a.do("GET", "/api/admin/modlog", nil, &log), 200)
	if len(log) == 0 || log[0].Action != "lift_probation" {
		t.Fatalf("modlog = %+v", log)
	}
}

// "Jonger dan 16": a lid sets it, only lids see it; the member is not
// findable, gets no contact requests (dropped, invisibly) and stays
// reachable inside the band.
func TestMinorMark(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "Wolven")
	kraaien, _ := st.CreateWorkspace(ctx, "Kraaien")
	a := joined(t, ts, st, wolven, "Anna")
	m := joined(t, ts, st, wolven, "Mia")
	k := joined(t, ts, st, kraaien, "Kees")
	trusted(t, st, a, m, k)
	inv := newClient(t, ts.URL)
	if got := inviteAs(t, a, m, inv, "invaller", "Ivo"); got != store.TierInvaller {
		t.Fatalf("Ivo = %q", got)
	}
	listBand(t, a, slugOf(t, st, wolven))
	want(t, m.do("PUT", "/api/me/privacy", map[string]bool{"findable": true}, nil), 200)
	mia := meIn(t, m, "").ID
	want(t, inv.do("PUT", "/api/members/"+itoa(mia)+"/minor", map[string]bool{"on": true}, nil), 403) // an invaller: no
	want(t, a.do("PUT", "/api/members/"+itoa(mia)+"/minor", map[string]bool{"on": true}, nil), 200)
	minorIn := func(c *client) bool {
		var ms []store.Member
		want(t, c.do("GET", "/api/members", nil, &ms), 200)
		for _, x := range ms {
			if x.ID == mia {
				return x.Minor
			}
		}
		return false
	}
	if !minorIn(a) || minorIn(inv) {
		t.Fatal("the mark is for lids only")
	}
	var people []store.ContactPerson
	want(t, k.do("GET", "/api/directory/"+itoa(wolven)+"/people", nil, &people), 200)
	for _, p := range people {
		if p.Member == mia {
			t.Fatal("a minor is findable")
		}
	}
	var c store.Contact
	want(t, k.do("POST", "/api/contact", map[string]any{"to": mia, "text": "Hoi Mia"}, &c), 201)
	if c.State != "pending" {
		t.Fatalf("the sender must not learn: %+v", c)
	}
	if in := privacyOf(t, m).Incoming; len(in) != 0 {
		t.Fatalf("a minor got a request: %+v", in)
	}
	if !privacyOf(t, m).Privacy.Minor {
		t.Fatal("Ik → Privacy does not say the mark is set")
	}
	// The minor sends none either.
	want(t, k.do("PUT", "/api/me/privacy", map[string]bool{"findable": true}, nil), 200)
	listBand(t, k, slugOf(t, st, kraaien))
	var out map[string]any
	want(t, m.do("POST", "/api/contact", map[string]any{"to": meIn(t, k, "").ID, "text": "Hoi"}, &out), 201)
	if in := privacyOf(t, k).Incoming; len(in) != 0 {
		t.Fatalf("a minor's request arrived: %+v", in)
	}
	// Off again.
	want(t, a.do("PUT", "/api/members/"+itoa(mia)+"/minor", map[string]bool{"on": false}, nil), 200)
	if minorIn(a) {
		t.Fatal("mark not cleared")
	}
}

// Reports: the snapshot is what the reporter picked and could read, copied;
// the admin sees it and the reporter's label only; actions send the target a
// statement of reasons that never names the reporter; mod_log records it.
func TestReportSnapshotPrivacy(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "Wolven")
	kraaien, _ := st.CreateWorkspace(ctx, "Kraaien")
	beheer, _ := st.CreateWorkspace(ctx, "Beheer")
	adm := joined(t, ts, st, beheer, "Admin")
	makeAdmin(t, st, adm)
	j := joined(t, ts, st, wolven, "Joris")
	k := joined(t, ts, st, kraaien, "Kees")
	k2 := joined(t, ts, st, kraaien, "Karel")
	trusted(t, st, j, k, k2)
	ks := slugOf(t, st, kraaien)
	listBand(t, j, slugOf(t, st, wolven))
	want(t, j.do("PUT", "/api/me/privacy", map[string]bool{"findable": true}, nil), 200)
	var c store.Contact
	want(t, k.do("POST", "/api/contact", map[string]any{"to": meIn(t, j, "").ID, "text": "Hoi"}, &c), 201)
	var acc struct{ Space int64 }
	want(t, j.do("POST", "/api/contact/"+itoa(c.ID), map[string]string{"action": "accept", "mode": "bands"}, &acc), 200)
	var convs []store.Conv
	want(t, j.do("GET", "/api/convs?space="+itoa(acc.Space), nil, &convs), 200)
	conv := convs[0].ID
	_, m1 := postIn(t, k, ks, conv, map[string]any{"text": "eerste"})
	_, m2 := postIn(t, k, ks, conv, map[string]any{"text": "tweede"})
	_, m3 := postIn(t, k, ks, conv, map[string]any{"text": "koop nu volgers bij mij"})
	// Kraaien's own channel: Joris cannot read it, so cannot report from it.
	var own []store.Conv
	want(t, k.do("GET", "/api/convs", nil, &own), 200)
	_, secret := postIn(t, k, ks, own[0].ID, map[string]any{"text": "geheim van de band"})
	want(t, j.do("POST", "/api/reports", map[string]any{"kind": "message", "id": secret.ID, "category": "spam"}, nil), 404)
	// … nor slip it into a snapshot as context.
	want(t, j.do("POST", "/api/reports", map[string]any{"kind": "message", "id": m3.ID, "category": "spam", "context": []int64{secret.ID}}, nil), 404)
	want(t, j.do("POST", "/api/reports", map[string]any{"kind": "message", "id": m3.ID, "category": "nope"}, nil), 400)
	want(t, k.do("POST", "/api/b/"+ks+"/reports", map[string]any{"kind": "message", "id": m3.ID, "category": "spam"}, nil), 400) // yourself
	var rep struct{ ID int64 }
	want(t, j.do("POST", "/api/reports", map[string]any{"kind": "message", "id": m3.ID, "category": "spam", "note": "Steeds hetzelfde", "context": []int64{m1.ID}}, &rep), 201)
	// Kees edits afterwards: the evidence stays as it was.
	want(t, k.do("PUT", "/api/b/"+ks+"/messages/"+itoa(m3.ID), map[string]string{"text": "niets aan de hand"}, nil), 200)

	var queue []map[string]any
	want(t, adm.do("GET", "/api/admin/reports", nil, &queue), 200)
	if len(queue) != 1 {
		t.Fatalf("queue = %v", queue)
	}
	q := queue[0]
	for _, key := range []string{"target_account", "reporter_account", "TargetAccount", "ReporterAcct"} {
		if _, ok := q[key]; ok {
			t.Fatalf("account id leaked as %s", key)
		}
	}
	snap := q["snapshot"].([]any)
	var texts []string
	for _, x := range snap {
		texts = append(texts, x.(map[string]any)["text"].(string))
	}
	if strings.Join(texts, "|") != "eerste|koop nu volgers bij mij" {
		t.Fatalf("snapshot = %v (m2 %d not picked)", texts, m2.ID)
	}
	if q["reporter"] != "Joris · Wolven" || q["target_label"] != "Kees · Kraaien" || q["category"] != "spam" || q["state"] != "open" {
		t.Fatalf("report = %v", q)
	}

	// Hide: a stub for everyone, a statement of reasons for Kees, mod_log.
	want(t, adm.do("POST", "/api/admin/reports/"+itoa(rep.ID), map[string]any{"action": "hide", "reason": "reclame"}, nil), 204)
	var page struct{ Messages []store.Message }
	want(t, j.do("GET", "/api/convs/"+itoa(conv)+"/messages", nil, &page), 200)
	for _, m := range page.Messages {
		if m.ID == m3.ID && (!m.Hidden || m.Body != "") {
			t.Fatalf("hidden message = %+v", m)
		}
	}
	var alerts []store.Alert
	want(t, k.do("GET", "/api/account/alerts", nil, &alerts), 200)
	if len(alerts) == 0 || alerts[0].Kind != "mod_action" || !strings.Contains(alerts[0].Detail, "verborgen") || !strings.Contains(alerts[0].Detail, "spam") ||
		!strings.Contains(alerts[0].Detail, "Contact met beheer") || strings.Contains(alerts[0].Detail, "Joris") {
		t.Fatalf("statement of reasons = %+v", alerts)
	}
	var log []store.ModEntry
	want(t, adm.do("GET", "/api/admin/modlog", nil, &log), 200)
	if len(log) == 0 || log[0].Action != "hide" || log[0].Report != rep.ID || log[0].Target != "Kees · Kraaien" {
		t.Fatalf("modlog = %+v", log)
	}

	// Freeze: Kees cannot post in the space; his band's own channels still work.
	want(t, j.do("POST", "/api/reports", map[string]any{"kind": "member", "id": meIn(t, k, ks).ID, "category": "intimidatie"}, &rep), 201)
	want(t, adm.do("POST", "/api/admin/reports/"+itoa(rep.ID), map[string]any{"action": "freeze", "days": 7}, nil), 204)
	code, _ := postIn(t, k, ks, conv, map[string]any{"text": "hallo?"})
	want(t, code, 403)
	code, _ = postIn(t, k, ks, own[0].ID, map[string]any{"text": "binnen de band"})
	want(t, code, 201)
	want(t, adm.do("PUT", "/api/admin/accounts/"+itoa(accountOf(t, k))+"/trust", map[string]bool{"unfreeze": true}, nil), 204)
	code, _ = postIn(t, k, ks, conv, map[string]any{"text": "hallo weer"})
	want(t, code, 201)
	// Read-only: the band (existing state).
	want(t, j.do("POST", "/api/reports", map[string]any{"kind": "band", "id": kraaien, "category": "anders"}, &rep), 201)
	want(t, adm.do("POST", "/api/admin/reports/"+itoa(rep.ID), map[string]any{"action": "readonly"}, nil), 204)
	if s := st.BandStatusOf(ctx, kraaien); s.State != store.BandReadonly {
		t.Fatalf("band state = %+v", s)
	}
	// Dismiss: nothing for anyone.
	want(t, j.do("POST", "/api/reports", map[string]any{"kind": "message", "id": m1.ID, "category": "anders"}, &rep), 201)
	before := len(alertKinds(t, k))
	want(t, adm.do("POST", "/api/admin/reports/"+itoa(rep.ID), map[string]any{"action": "dismiss"}, nil), 204)
	if len(alertKinds(t, k)) != before {
		t.Fatal("a dismissal told the person")
	}
	want(t, adm.do("POST", "/api/admin/reports/"+itoa(rep.ID), map[string]any{"action": "wipe"}, nil), 400)
}

// The admin routes of the trust layer are a plain 404 for everyone else.
func TestTrustAdminRoutes404(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	makeAdmin(t, st, a)
	anon := newClient(t, ts.URL)
	for _, rt := range [][2]string{{"GET", "/api/admin/reports"}, {"POST", "/api/admin/reports/1"}, {"GET", "/api/admin/modlog"},
		{"GET", "/api/admin/invites"}, {"POST", "/api/admin/invites/abc"}, {"PUT", "/api/admin/accounts/1/trust"}} {
		for _, c := range []*client{b, anon} {
			if code := c.do(rt[0], rt[1], map[string]any{}, nil); code != 404 {
				t.Fatalf("%s %s = %d, want 404", rt[0], rt[1], code)
			}
		}
	}
	want(t, a.do("GET", "/api/admin/reports", nil, nil), 200)
	// Aanhang may report what they read; waiting members may not.
	x := newClient(t, ts.URL)
	inviteAs(t, a, b, x, "aanhang", "Xandra")
	want(t, x.do("POST", "/api/reports", map[string]any{"kind": "member", "id": meIn(t, a, "").ID, "category": "anders"}, nil), 201)
}

// The invite chain: who invited whom is recorded (admins only); after two
// invitees of one inviter are actioned, the band's new invites wait for an
// admin and the inviter gets a neutral notice.
func TestInviteChainThreshold(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "Wolven")
	beheer, _ := st.CreateWorkspace(ctx, "Beheer")
	adm := joined(t, ts, st, beheer, "Admin")
	makeAdmin(t, st, adm)
	a := joined(t, ts, st, wolven, "Anna")
	b := joined(t, ts, st, wolven, "Bas")
	x, y := newClient(t, ts.URL), newClient(t, ts.URL)
	inviteAs(t, b, a, x, "lid", "Xander")
	inviteAs(t, b, a, y, "lid", "Yara")

	var found []store.AccountInfo
	want(t, adm.do("GET", "/api/admin/accounts?q=xander", nil, &found), 200)
	if len(found) != 1 || found[0].Trust == nil || len(found[0].Trust.InvitedBy) != 1 || found[0].Trust.InvitedBy[0] != "Bas · Wolven" {
		t.Fatalf("chain = %+v", found)
	}
	var ms []map[string]any
	want(t, a.do("GET", "/api/members", nil, &ms), 200)
	for _, m := range ms {
		if _, ok := m["invited_by"]; ok {
			t.Fatal("members see the chain")
		}
	}

	act := func(target *client, action string) {
		t.Helper()
		var rep struct{ ID int64 }
		want(t, a.do("POST", "/api/reports", map[string]any{"kind": "member", "id": meIn(t, target, "").ID, "category": "spam"}, &rep), 201)
		want(t, adm.do("POST", "/api/admin/reports/"+itoa(rep.ID), map[string]any{"action": action, "days": 3}, nil), 204)
	}
	act(x, "freeze")
	var link struct {
		Token string
		Held  bool
	}
	want(t, b.do("POST", "/api/invites", nil, &link), 200)
	if link.Held {
		t.Fatal("review after one actioned invitee")
	}
	act(y, "hide")
	if !st.InviteReview(ctx, wolven) {
		t.Fatal("no invite review after two")
	}
	var alerts []store.Alert
	want(t, b.do("GET", "/api/account/alerts", nil, &alerts), 200)
	if len(alerts) == 0 || alerts[0].Kind != "invite_review" || strings.Contains(alerts[0].Detail, "Xander") || strings.Contains(alerts[0].Detail, "Yara") {
		t.Fatalf("inviter notice = %+v", alerts)
	}
	// The band's next link is held: it does not work until an admin approves.
	want(t, a.do("POST", "/api/invites", nil, &link), 200)
	if !link.Held {
		t.Fatal("not held")
	}
	z := newClient(t, ts.URL)
	want(t, z.do("GET", "/api/invites/"+link.Token, nil, nil), 404)
	var held []store.HeldInvite
	want(t, adm.do("GET", "/api/admin/invites", nil, &held), 200)
	if len(held) != 1 || held[0].Band != "Wolven" || held[0].By != "Anna" {
		t.Fatalf("held = %+v", held)
	}
	var links []store.Link
	want(t, a.do("GET", "/api/links", nil, &links), 200)
	sawHeld := false
	for _, l := range links {
		sawHeld = sawHeld || (l.Ref == held[0].Ref && l.Held)
	}
	if !sawHeld {
		t.Fatalf("the band does not see the held link: %+v", links)
	}
	want(t, adm.do("POST", "/api/admin/invites/"+held[0].Ref, map[string]bool{"approve": true}, nil), 204)
	want(t, z.do("GET", "/api/invites/"+link.Token, nil, nil), 200)
	// The admin lifts the review.
	want(t, adm.do("PUT", "/api/admin/bands/"+itoa(wolven), map[string]bool{"invite_review": false}, nil), 204)
	want(t, a.do("POST", "/api/invites", nil, &link), 200)
	if link.Held {
		t.Fatal("still held after the review was lifted")
	}
}

package server

import (
	"context"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Gesprekken (gesprekken.go, DESIGN §10.10): 1-on-1s across bands.

type pairRes struct {
	Space int64  `json:"space"`
	Conv  int64  `json:"conv"`
	Mode  string `json:"mode"`
	Band  string `json:"band"`
}

func gesprekken(t *testing.T, c *client, slug string) []store.Conv {
	t.Helper()
	p := "/api/gesprekken"
	if slug != "" {
		p = "/api/b/" + slug + "/gesprekken"
	}
	var cs []store.Conv
	want(t, c.do("GET", p, nil, &cs), 200)
	return cs
}

func directCount(t *testing.T, c *client, slug string, conv int64) int {
	t.Helper()
	p := "/api/convs/counts"
	if slug != "" {
		p = "/api/b/" + slug + "/convs/counts"
	}
	var cs store.Counts
	want(t, c.do("GET", p, nil, &cs), 200)
	return cs.Directs[conv]
}

// A contact request accepted as "Alleen wij tweeën": a 1-on-1 only the two
// can read, in every band they are in, with unread, notices, mentions, the
// bell, blocks, "Met onze bands verder", export and deletion.
func TestGesprekPrivacyAndLife(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "Wolven")
	kraaien, _ := st.CreateWorkspace(ctx, "Kraaien")
	uilen, _ := st.CreateWorkspace(ctx, "Uilen")
	a := joined(t, ts, st, wolven, "Anna")
	b := joined(t, ts, st, wolven, "Bas")
	k := joined(t, ts, st, kraaien, "Kees")
	kr := joined(t, ts, st, kraaien, "Karel")
	want(t, joinWith(t, k, st, uilen, "Kees"), 200) // Kees has a second band
	trusted(t, st, a, b, k, kr)
	ws, ks, us := slugOf(t, st, wolven), slugOf(t, st, kraaien), slugOf(t, st, uilen)
	listBand(t, a, ws)
	want(t, a.do("PUT", "/api/me/privacy", map[string]bool{"findable": true}, nil), 200)
	anna, kees := meIn(t, a, "").ID, meIn(t, k, ks).ID

	var sent store.Contact
	want(t, k.do("POST", "/api/b/"+ks+"/contact", map[string]any{"to": anna, "text": "Hoi Anna, zin om eens te jammen?"}, &sent), 201)
	want(t, a.do("POST", "/api/contact/"+itoa(sent.ID), map[string]string{"action": "accept", "mode": "weird"}, nil), 400)
	var p pairRes
	want(t, a.do("POST", "/api/contact/"+itoa(sent.ID), map[string]string{"action": "accept"}, &p), 200) // the default: alleen wij tweeën
	if p.Mode != "pair" || p.Conv == 0 || p.Space != 0 {
		t.Fatalf("accept = %+v", p)
	}
	conv := p.Conv
	// The requester sees which one.
	if o := privacyOf(t, k).Outgoing; len(o) != 1 || o[0].State != "accepted" || o[0].Conv != conv || o[0].Space != 0 {
		t.Fatalf("outgoing = %+v", o)
	}
	// No space was made for either band.
	var n int
	st.DB.QueryRow(`SELECT count(*) FROM space_bands`).Scan(&n)
	if n != 0 {
		t.Fatalf("spaces = %d", n)
	}

	// ---- privacy: no band member reads it ----
	for _, c := range []*client{b, kr} {
		want(t, c.do("GET", "/api/convs/"+itoa(conv), nil, nil), 404)
		want(t, c.do("GET", "/api/convs/"+itoa(conv)+"/messages", nil, nil), 404)
		want(t, c.do("GET", "/api/convs/"+itoa(conv)+"/people", nil, nil), 404)
		want(t, c.do("POST", "/api/convs/"+itoa(conv)+"/messages", map[string]any{"text": "meelezen?"}, nil), 404)
		want(t, c.do("POST", "/api/gesprekken/"+itoa(conv)+"/bands", nil, nil), 404)
		if len(gesprekken(t, c, "")) != 0 {
			t.Fatal("a bandmate lists the 1-on-1")
		}
		if _, body := raw(t, c, "/api/convs?kind=channel"); strings.Contains(body, "jammen") {
			t.Fatal("a bandmate's channel list holds it")
		}
	}
	var msgs struct{ Messages []store.Message }
	if _, body := raw(t, b, "/api/search?q=jammen"); !strings.Contains(body, `"groups":[]`) {
		t.Fatalf("search finds it for a bandmate: %s", body)
	}

	// ---- Anna sees it, with Kees's message unread and a dm notice ----
	gs := gesprekken(t, a, "")
	if len(gs) != 1 || gs[0].Scope != store.ScopeDirect || gs[0].Other != "Kees · Kraaien" || gs[0].Title != "Kees · Kraaien" || gs[0].Unread != 1 || gs[0].Self != anna || gs[0].OtherMember != kees {
		t.Fatalf("anna's gesprekken = %+v", gs)
	}
	if directCount(t, a, "", conv) != 1 {
		t.Fatal("anna's unread dot")
	}
	var ns []store.BandNotice
	want(t, a.do("GET", "/api/notices", nil, &ns), 200)
	if len(ns) == 0 || ns[0].Kind != "dm" || ns[0].Conv != conv {
		t.Fatalf("anna's bell = %+v", ns)
	}
	if al := alertOf(ns[0]); al == nil || al.Kind != "talk" || !strings.Contains(al.Path, "/overleg/"+itoa(conv)) {
		t.Fatalf("alert = %+v", al)
	}

	// ---- Kees: the same conversation in both his bands, speaking as Kees · Kraaien ----
	for _, slug := range []string{ks, us} {
		g := gesprekken(t, k, slug)
		if len(g) != 1 || g[0].ID != conv || g[0].Other != "Anna · Wolven" || g[0].Self != kees {
			t.Fatalf("kees in %s: %+v", slug, g)
		}
	}
	code, m := postIn(t, k, us, conv, map[string]any{"text": "Hier weer, @Anna"})
	if code != 201 || m.Author != kees || m.Band != "" {
		t.Fatalf("post from the other band = %d %+v", code, m)
	}
	// Nothing names Uilen to Anna.
	if _, body := raw(t, a, "/api/convs/"+itoa(conv)); strings.Contains(body, "Uilen") {
		t.Fatalf("Kees's other band leaks: %s", body)
	}
	// Every message of a Gesprek is told (K50); a second one within the
	// burst folds into the unread notice, which now points at it.
	want(t, a.do("GET", "/api/notices", nil, &ns), 200)
	if ns[0].Kind != "dm" || ns[0].Conv != conv || ns[0].ConvTitle != "Kees · Kraaien" || ns[0].Count != 2 || ns[0].Message != m.ID || ns[0].ID != -1 {
		t.Fatalf("folded dm = %+v", ns[0])
	}
	// Kees's own message is not unread for him, in either band.
	if directCount(t, k, ks, conv) != 0 || directCount(t, k, us, conv) != 0 {
		t.Fatal("own message unread")
	}
	// Anna reads it: unread gone, notices read.
	want(t, a.do("GET", "/api/convs/"+itoa(conv)+"?seen=1", nil, nil), 200)
	if directCount(t, a, "", conv) != 0 {
		t.Fatal("still unread after reading")
	}
	code, am := postIn(t, a, ws, conv, map[string]any{"text": "Leuk! Donderdag?"})
	want(t, code, 201)
	if directCount(t, k, ks, conv) != 1 || directCount(t, k, us, conv) != 1 {
		t.Fatal("unread is per person, the same in every band")
	}
	want(t, k.do("POST", "/api/b/"+us+"/convs/"+itoa(conv)+"/seen", nil, nil), 204)
	if directCount(t, k, ks, conv) != 0 {
		t.Fatal("read in one band, read in all")
	}
	// Edit own message from the other band; not someone else's.
	want(t, k.do("PUT", "/api/b/"+us+"/messages/"+itoa(m.ID), map[string]string{"text": "Hier weer (bewerkt)"}, nil), 200)
	want(t, k.do("PUT", "/api/b/"+ks+"/messages/"+itoa(am.ID), map[string]string{"text": "nee"}, nil), 403)
	want(t, k.do("POST", "/api/b/"+us+"/messages/"+itoa(am.ID)+"/reactions", map[string]any{"key": "👍", "on": true}, nil), 200)

	// ---- text only; no renaming, archiving or deleting it ----
	var song struct{ ID int64 }
	want(t, a.do("POST", "/api/songs", map[string]string{"body": "Title: Eigen\n\n[Couplet]\nC\nla la geheim\n"}, &song), 201)
	want(t, a.do("POST", "/api/convs/"+itoa(conv)+"/messages", map[string]any{"text": "kijk", "card": map[string]any{"kind": "song", "id": song.ID}}, nil), 400)
	want(t, a.do("PUT", "/api/convs/"+itoa(conv), map[string]string{"title": "Anders"}, nil), 403)
	want(t, a.do("PUT", "/api/convs/"+itoa(conv)+"/archived", map[string]bool{"archived": true}, nil), 403)
	want(t, a.do("DELETE", "/api/convs/"+itoa(conv), nil, nil), 403)
	want(t, a.do("GET", "/api/convs/"+itoa(conv)+"/messages", nil, &msgs), 200)
	if strings.Contains(raw2(t, a, "/api/convs/"+itoa(conv)+"/messages"), "geheim") {
		t.Fatal("lyrics in a 1-on-1")
	}
	var people []store.Person
	want(t, a.do("GET", "/api/convs/"+itoa(conv)+"/people", nil, &people), 200)
	if len(people) != 2 || people[0].Band != "" || people[1].Band != "" {
		t.Fatalf("people = %+v", people)
	}

	// ---- Melden works on a message in it ----
	want(t, a.do("POST", "/api/reports", map[string]any{"kind": "message", "id": m.ID, "category": "spam"}, nil), 201)
	want(t, b.do("POST", "/api/reports", map[string]any{"kind": "message", "id": m.ID, "category": "spam"}, nil), 404)

	// ---- Met onze bands verder: from Kees's other band, still Kraaien & Wolven ----
	var bp pairRes
	want(t, k.do("POST", "/api/b/"+us+"/gesprekken/"+itoa(conv)+"/bands", nil, &bp), 200)
	if bp.Space == 0 || bp.Mode != "bands" {
		t.Fatalf("bands = %+v", bp)
	}
	bands, _ := st.SpaceBands(ctx, bp.Space)
	if len(bands) != 2 || !(bands[0] == wolven && bands[1] == kraaien || bands[0] == kraaien && bands[1] == wolven) {
		t.Fatalf("space bands = %v (Uilen must not be in it)", bands)
	}
	var again pairRes
	want(t, a.do("POST", "/api/gesprekken/"+itoa(conv)+"/bands", nil, &again), 200)
	if again.Space != bp.Space {
		t.Fatalf("second time: %+v", again)
	}
	// The bands now see the space; Bas reads it, never the 1-on-1.
	var spConvs []store.Conv
	want(t, b.do("GET", "/api/convs?space="+itoa(bp.Space), nil, &spConvs), 200)
	if len(spConvs) == 0 {
		t.Fatal("Bas sees the new space")
	}
	want(t, b.do("GET", "/api/convs/"+itoa(conv), nil, nil), 404)
	g := gesprekken(t, a, "")
	if g[0].BandSpace != bp.Space || !strings.Contains(g[0].LastBody, "gedeelde ruimte") {
		t.Fatalf("after bands: %+v", g[0])
	}

	// ---- export: the conversation is Anna's ----
	_, body, _ := a.raw("GET", "/api/account/export", nil, nil)
	if f := string(unzip(t, body)["gesprekken.json"]); !strings.Contains(f, "Kees · Kraaien") || !strings.Contains(f, "Donderdag") || !strings.Contains(f, "bewerkt") {
		t.Fatalf("anna's gesprekken.json: %s", f)
	}
	_, body, _ = b.raw("GET", "/api/account/export", nil, nil)
	if strings.Contains(string(body), "Donderdag") {
		t.Fatal("Bas's export holds it")
	}

	// ---- blocks: hidden for the blocker, read-only for the blocked ----
	want(t, a.do("POST", "/api/person-blocks", map[string]int64{"member": kees}, nil), 201)
	if len(gesprekken(t, a, "")) != 0 {
		t.Fatal("the blocker still lists it")
	}
	want(t, a.do("GET", "/api/convs/"+itoa(conv), nil, nil), 404)
	if len(gesprekken(t, k, ks)) != 1 {
		t.Fatal("the blocked one keeps it")
	}
	var refused map[string]any
	want(t, k.do("POST", "/api/b/"+ks+"/convs/"+itoa(conv)+"/messages", map[string]any{"text": "hallo?"}, &refused), 403)
	if refused["reach"] != "blocked" {
		t.Fatalf("blocked post = %v", refused)
	}
	want(t, a.do("DELETE", "/api/person-blocks/"+itoa(kees), nil, nil), 204)
	if len(gesprekken(t, a, "")) != 1 {
		t.Fatal("unblocked: back")
	}

	// ---- deletion: Kees's words go, Anna keeps a closed conversation ----
	if _, err := st.DeleteAccount(ctx, accountOf(t, k), "Kees", store.DeleteOpts{OrphanOK: true}); err != nil {
		t.Fatal(err)
	}
	g = gesprekken(t, a, "")
	if len(g) != 1 || !g[0].Gone || g[0].Archived == 0 {
		t.Fatalf("after deletion: %+v", g)
	}
	if strings.Contains(raw2(t, a, "/api/convs/"+itoa(conv)+"/messages"), "weer (bewerkt)") {
		t.Fatal("a deleted account's words stay")
	}
	want(t, a.do("POST", "/api/convs/"+itoa(conv)+"/messages", map[string]any{"text": "Hallo?"}, nil), 409)
}

func raw2(t *testing.T, c *client, path string) string {
	t.Helper()
	_, body := raw(t, c, path)
	return body
}

// The three other callers of openPair with "Alleen wij tweeën": a prikbord
// reaction accepted by a lid, mutual Interesse, and Contact opnemen after a
// jam. (The "Met onze bands" side of each is in its own test.)
func TestGesprekFromPrikbordAndSamen(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "Wolven")
	vlaam, _ := st.CreateWorkspace(ctx, "Vlaam")
	aged(t, st, wolven)
	anna := joined(t, ts, st, wolven, "Anna")
	bas := joined(t, ts, st, wolven, "Bas")
	kees := joined(t, ts, st, vlaam, "Kees")
	vera := joined(t, ts, st, vlaam, "Vera")
	trusted(t, st, anna, bas, kees, vera)

	// A reaction on Wolven's Gezocht, accepted as a 1-on-1 between Anna and Kees.
	var g store.Post
	want(t, anna.do("POST", "/api/prikbord", gezocht("drums"), &g), 201)
	want(t, kees.do("POST", "/api/prikbord/"+itoa(g.ID)+"/react", map[string]string{"text": "Ik drum graag mee."}, nil), 201)
	var page struct{ Reactions []store.PostReaction }
	want(t, anna.do("GET", "/api/prikbord/"+itoa(g.ID), nil, &page), 200)
	var p pairRes
	want(t, anna.do("POST", "/api/prikbord/"+itoa(g.ID)+"/reactions/"+itoa(page.Reactions[0].ID), map[string]string{"action": "accept", "mode": "pair"}, &p), 200)
	if p.Mode != "pair" || p.Conv == 0 || p.Space != 0 {
		t.Fatalf("reaction accept = %+v", p)
	}
	if gs := gesprekken(t, kees, ""); len(gs) != 1 || gs[0].Other != "Anna · Wolven" || !strings.Contains(gs[0].LastBody, "drum") {
		t.Fatalf("kees = %+v", gs)
	}
	want(t, bas.do("GET", "/api/convs/"+itoa(p.Conv), nil, nil), 404)
	want(t, vera.do("GET", "/api/convs/"+itoa(p.Conv), nil, nil), 404)
	want(t, anna.do("GET", "/api/prikbord/"+itoa(g.ID), nil, &page), 200)
	if page.Reactions[0].State != "accepted" || page.Reactions[0].Conv != p.Conv || page.Reactions[0].Space != 0 {
		t.Fatalf("reaction after = %+v", page.Reactions[0])
	}

	// Mutual Interesse, answered as a 1-on-1: the same pair of people reuse theirs.
	cardOn(t, kees, "Kees de Drummer")
	want(t, anna.do("PUT", "/api/band/page", map[string]any{"region": "utrecht", "genres": []string{"folk"}}, nil), 200)
	var k store.Post
	want(t, kees.do("POST", "/api/prikbord", beschikbaar("drums"), &k), 201)
	want(t, anna.do("POST", "/api/prikbord/"+itoa(k.ID)+"/interest", map[string]any{}, nil), 201)
	var kv struct{ Interests []store.Interest }
	want(t, kees.do("GET", "/api/prikbord/"+itoa(k.ID), nil, &kv), 200)
	var q pairRes
	want(t, kees.do("POST", "/api/prikbord/"+itoa(k.ID)+"/interest/"+itoa(kv.Interests[0].ID), map[string]any{"mode": "pair"}, &q), 200)
	if q.Mode != "pair" || q.Conv != p.Conv {
		t.Fatalf("interest answer = %+v (want the same 1-on-1 %d)", q, p.Conv)
	}
	want(t, kees.do("GET", "/api/prikbord/"+itoa(k.ID), nil, &kv), 200)
	if kv.Interests[0].State != "mutual" || kv.Interests[0].Conv != p.Conv {
		t.Fatalf("interest after = %+v", kv.Interests[0])
	}
	var n int
	st.DB.QueryRow(`SELECT count(*) FROM space_bands`).Scan(&n)
	if n != 0 {
		t.Fatalf("no space in pair mode: %d", n)
	}

	// Contact opnemen after a jam, as a 1-on-1.
	j := newSamenJam(t)
	j.day(1)
	samenNotices(j.sanne, "prompt")
	j.tick(j.sanne, "Piet", true)
	j.tick(j.piet, "Sanne", true)
	var sp pairRes
	if code := j.sanne.do("POST", "/api/scene/events/"+itoa(j.ev.ID)+"/samen/"+itoa(j.ids["Piet"])+"/contact", map[string]any{"text": "Zin in een sessie?"}, &sp); code != 200 || sp.Mode != "pair" || sp.Conv == 0 || sp.Space != 0 || sp.Band == "" {
		t.Fatalf("samen contact = %d %+v", code, sp)
	}
	var again pairRes
	j.piet.do("POST", "/api/scene/events/"+itoa(j.ev.ID)+"/samen/"+itoa(j.ids["Sanne"])+"/contact", map[string]any{"text": "Ja!", "mode": "bands"}, &again)
	if again.Conv != sp.Conv || again.Space != 0 {
		t.Fatalf("the second one lands in the same 1-on-1: %+v", again)
	}
	pp, _ := j.page(j.piet)
	for _, x := range pp.Samen.People {
		if x.Name == "Sanne" && x.Conv != sp.Conv {
			t.Fatalf("piet's card = %+v", x)
		}
	}
	want(t, j.kees.do("GET", "/api/convs/"+itoa(sp.Conv), nil, nil), 404) // Sanne's bandmate
	want(t, j.piet.do("GET", "/api/convs/"+itoa(sp.Conv), nil, nil), 200)
}

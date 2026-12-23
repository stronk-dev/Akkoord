package server

import (
	"context"
	"encoding/json"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// One person, several bands (docs/BANDS.md).

type meRes struct {
	ID        int64           `json:"id"`
	Name      string          `json:"name"`
	Workspace store.Workspace `json:"workspace"`
	Account   int64           `json:"account"`
	Bands     []store.MyBand  `json:"bands"`
}

func joinWith(t *testing.T, c *client, st *store.Store, ws int64, name string) int {
	t.Helper()
	tok, err := st.CreateSetup(context.Background(), ws, time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	return c.do("POST", "/api/join", map[string]any{"token": tok, "name": name, "age16": true}, nil)
}

func slugOf(t *testing.T, st *store.Store, ws int64) string {
	t.Helper()
	var s string
	if err := st.DB.QueryRow(`SELECT slug FROM workspaces WHERE id = ?`, ws).Scan(&s); err != nil {
		t.Fatal(err)
	}
	return s
}

func TestJoinRequiresDisplayedAccount(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	w1, _ := st.CreateWorkspace(ctx, "De Wolven")
	w2, _ := st.CreateWorkspace(ctx, "Koperkapel")
	a := joined(t, ts, st, w1, "Anna")
	var before, after meRes
	want(t, a.do("GET", "/api/me", nil, &before), 200)
	tok, err := st.CreateSetup(ctx, w2, time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	req := map[string]any{"token": tok, "name": "Anna", "age16": true, "force": true, "expected_account": before.Account}
	// Sign-out, account switch and sign-in elsewhere all need fresh confirmation.
	want(t, newClient(t, ts.URL).do("POST", "/api/join", req, nil), 409)
	req["expected_account"] = before.Account + 1
	want(t, a.do("POST", "/api/join", req, nil), 409)
	req["expected_account"] = 0
	want(t, a.do("POST", "/api/join", req, nil), 409)
	// The single-use link survived. The existing account needs no new age check.
	req["expected_account"] = before.Account
	delete(req, "age16")
	want(t, a.do("POST", "/api/join", req, nil), 200)
	want(t, a.do("GET", "/api/me", nil, &after), 200)
	if after.Account != before.Account || len(after.Bands) != 2 {
		t.Fatalf("joined as %+v", after)
	}
}

func TestJoinSecondBandSignedIn(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	w1, _ := st.CreateWorkspace(ctx, "De Wolven")
	w2, _ := st.CreateWorkspace(ctx, "Koperkapel")
	w3, _ := st.CreateWorkspace(ctx, "Koperkapel") // same name: its own slug
	s1, s2, s3 := slugOf(t, st, w1), slugOf(t, st, w2), slugOf(t, st, w3)
	if s1 != "de-wolven" || s2 != "koperkapel" || s3 != "koperkapel-2" {
		t.Fatalf("slugs %q %q %q", s1, s2, s3)
	}
	a := joined(t, ts, st, w1, "Anna")
	var before meRes
	a.do("GET", "/api/me", nil, &before)
	if code := joinWith(t, a, st, w2, "Anna K."); code != 200 {
		t.Fatalf("signed-in join = %d", code)
	}
	var me meRes
	a.do("GET", "/api/me", nil, &me) // bare: the band this device used last
	if me.Workspace.ID != w2 || me.Name != "Anna K." || me.Account != before.Account || len(me.Bands) != 2 {
		t.Fatalf("after join: %+v (before %+v)", me, before)
	}
	var one meRes
	if code := a.do("GET", "/api/b/"+s1+"/me", nil, &one); code != 200 || one.Workspace.ID != w1 || one.Name != "Anna" {
		t.Fatalf("band 1 through its prefix: %d %+v", code, one)
	}
	// Still one device for the person, not two.
	var acc store.Account
	a.do("GET", "/api/account", nil, &acc)
	if len(acc.Devices) != 1 {
		t.Fatalf("devices %+v", acc.Devices)
	}
	// Joining a band you are already in says so.
	if code := joinWith(t, a, st, w2, "Anna"); code != 409 {
		t.Fatalf("join twice = %d", code)
	}
	// A band you are not in: 404 (not 401: still signed in).
	if code := a.do("GET", "/api/b/"+s3+"/songs", nil, nil); code != 404 {
		t.Fatalf("other band = %d", code)
	}
	if code := a.do("GET", "/api/b/no-such-band/me", nil, nil); code != 404 {
		t.Fatalf("unknown band = %d", code)
	}
	if code := a.do("GET", "/api/b/Bad_Slug/me", nil, nil); code != 404 {
		t.Fatalf("bad slug = %d", code)
	}
	// Signed out the person's name in another band can clash: the warning stays for strangers.
	g := newClient(t, ts.URL)
	tok, _ := st.CreateSetup(ctx, w2, time.Hour)
	if code := g.do("POST", "/api/join", map[string]any{"token": tok, "name": "anna k.", "age16": true}, nil); code != 409 {
		t.Fatalf("stranger with a taken name = %d", code)
	}
	// Removed from one band: the other one stays, the device stays signed in.
	if err := st.RemoveMember(ctx, w2, me.ID); err != nil {
		t.Fatal(err)
	}
	if code := a.do("GET", "/api/b/"+s2+"/me", nil, nil); code != 404 {
		t.Fatalf("removed band = %d", code)
	}
	var after meRes
	if code := a.do("GET", "/api/me", nil, &after); code != 200 || after.Workspace.ID != w1 || len(after.Bands) != 1 {
		t.Fatalf("after removal: %d %+v", code, after)
	}
}

// Every band-scoped object of band B, asked through band A's prefix by a
// person who is in both, is 404: the prefix picks the member, the member
// scopes every query.
func TestNoCrossBandThroughPrefix(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ctx := context.Background()
	w1, _ := st.CreateWorkspace(ctx, "Een")
	w2, _ := st.CreateWorkspace(ctx, "Twee")
	s1, s2 := slugOf(t, st, w1), slugOf(t, st, w2)
	a := joined(t, ts, st, w1, "Anna")
	if code := joinWith(t, a, st, w2, "Anna"); code != 200 {
		t.Fatal("join")
	}
	b2 := "/api/b/" + s2
	b1 := "/api/b/" + s1
	// Make band 2's objects through band 2's prefix.
	var sd struct{ ID int64 }
	if code := a.do("POST", b2+"/songs", map[string]string{"body": "Title: Twee\n\n[Couplet]\nAm\ngeheime tekst van twee\n"}, &sd); code != 201 {
		t.Fatalf("song in 2 = %d", code)
	}
	var sl struct{ ID int64 }
	a.do("POST", b2+"/setlists", map[string]any{"name": "Set", "items": []any{}}, &sl)
	var sh struct{ ID int64 }
	a.do("POST", b2+"/sheets", map[string]any{"name": "Band", "chords": []any{}, "personal": false}, &sh)
	var ev store.Event
	a.do("POST", b2+"/planner/events", map[string]any{"day": "2027-01-10", "part": "avond", "kind": "repetitie"}, &ev)
	var rec struct{ ID int64 }
	a.do("POST", b2+"/recordings", map[string]any{"name": "R", "day": "2027-01-10", "size": 100}, &rec)
	var conv struct {
		Conv struct{ ID int64 } `json:"conv"`
		ID   int64
	}
	a.do("POST", b2+"/convs", map[string]any{"kind": "topic", "title": "Onderwerp", "text": "hallo"}, &conv)
	cid := conv.Conv.ID
	if cid == 0 {
		cid = conv.ID
	}
	if sd.ID == 0 || sl.ID == 0 || sh.ID == 0 || ev.ID == 0 || rec.ID == 0 || cid == 0 {
		t.Fatalf("setup ids %v %v %v %v %v %v", sd.ID, sl.ID, sh.ID, ev.ID, rec.ID, cid)
	}
	// Each of them is readable through band 2 …
	for _, p := range []string{"/songs/" + itoa(sd.ID), "/setlists/" + itoa(sl.ID), "/sheets/" + itoa(sh.ID), "/recordings/" + itoa(rec.ID), "/convs/" + itoa(cid)} {
		if code := a.do("GET", b2+p, nil, nil); code != 200 {
			t.Fatalf("own band %s = %d", p, code)
		}
	}
	// … and 404 through band 1, for reading and for writing.
	type req struct {
		method, path string
		body         any
	}
	for _, q := range []req{
		{"GET", "/songs/" + itoa(sd.ID), nil},
		{"GET", "/songs/" + itoa(sd.ID) + "/revisions", nil},
		{"PUT", "/songs/" + itoa(sd.ID), map[string]any{"body": "x", "base": 1}},
		{"POST", "/songs/" + itoa(sd.ID) + "/share", map[string]any{}},
		{"POST", "/songs/" + itoa(sd.ID) + "/copy", map[string]any{"to": s1}},
		{"DELETE", "/songs/" + itoa(sd.ID), nil},
		{"GET", "/ink/" + itoa(sd.ID), nil},
		{"GET", "/setlists/" + itoa(sl.ID), nil},
		{"PUT", "/setlists/" + itoa(sl.ID), map[string]any{"name": "x", "items": []any{}, "rev": 1}},
		{"DELETE", "/setlists/" + itoa(sl.ID), nil},
		{"GET", "/sheets/" + itoa(sh.ID), nil},
		{"PUT", "/sheets/" + itoa(sh.ID), map[string]any{"name": "x", "chords": []any{}, "rev": 1}},
		{"POST", "/sheets/" + itoa(sh.ID) + "/share", nil},
		{"PUT", "/planner/events/" + itoa(ev.ID), map[string]any{"day": "2027-01-10", "part": "avond", "kind": "repetitie", "rev": 1}},
		{"DELETE", "/planner/events/" + itoa(ev.ID), nil},
		{"GET", "/recordings/" + itoa(rec.ID), nil},
		{"GET", "/recordings/" + itoa(rec.ID) + "/audio", nil},
		{"GET", "/convs/" + itoa(cid), nil},
		{"GET", "/convs/" + itoa(cid) + "/messages", nil},
		{"POST", "/convs/" + itoa(cid) + "/messages", map[string]any{"text": "hoi"}},
	} {
		code, body, _ := a.raw(q.method, b1+q.path, jsonBody(q.body), map[string]string{"Content-Type": "application/json"})
		if code != 404 || strings.Contains(string(body), "geheime") {
			t.Fatalf("%s %s through band 1 = %d %s", q.method, q.path, code, body)
		}
	}
	// Lists through band 1 do not carry band 2's objects.
	for _, p := range []string{"/songs", "/setlists", "/sheets", "/recordings", "/convs"} {
		_, body, _ := a.raw("GET", b1+p, nil, nil)
		if strings.Contains(string(body), "Twee") || strings.Contains(string(body), "Onderwerp") {
			t.Fatalf("list %s through band 1 shows band 2: %s", p, body)
		}
	}
	// Still there for band 2 (the DELETEs above were refused).
	if code := a.do("GET", b2+"/songs/"+itoa(sd.ID), nil, nil); code != 200 {
		t.Fatalf("band 2 song after foreign delete = %d", code)
	}
	// Old URL resolution answers only for my bands; another band's id is 404.
	var res struct{ Slug string }
	if code := a.do("GET", "/api/bands/resolve?song="+itoa(sd.ID), nil, &res); code != 200 || res.Slug != s2 {
		t.Fatalf("resolve = %d %+v", code, res)
	}
	x := joined(t, ts, st, w1, "Xander") // only in band 1
	if code := x.do("GET", "/api/bands/resolve?song="+itoa(sd.ID), nil, nil); code != 404 {
		t.Fatalf("resolve of a foreign song = %d", code)
	}
	if code := x.do("GET", "/api/bands/resolve?song=999999", nil, nil); code != 404 {
		t.Fatalf("resolve of a missing song = %d", code)
	}
	// The other object routes (UX §4an): a recording and a conversation map
	// to band 2 for Anna, who may see them, and to nothing for Xander.
	for _, q := range []string{"recording=" + itoa(rec.ID), "conv=" + itoa(cid), "setlist=" + itoa(sl.ID), "event=" + itoa(ev.ID)} {
		res.Slug = ""
		if code := a.do("GET", "/api/bands/resolve?"+q, nil, &res); code != 200 || res.Slug != s2 {
			t.Fatalf("resolve %s = %d %+v", q, code, res)
		}
		if code := x.do("GET", "/api/bands/resolve?"+q, nil, nil); code != 404 {
			t.Fatalf("resolve %s for a member of another band = %d", q, code)
		}
	}
	// A recording is private to its uploader until shared: a bandmate who may
	// not see it gets the same 404 as for a missing one, so its existence stays hidden.
	bert := joined(t, ts, st, w2, "Bert")
	if code := bert.do("GET", b2+"/recordings/"+itoa(rec.ID), nil, nil); code == 200 {
		t.Fatal("a bandmate opened an unshared recording")
	}
	for _, q := range []string{"recording=" + itoa(rec.ID), "recording=999999", "conv=999999", "batch=999999", "space=999999", "recording=abc"} {
		if code := bert.do("GET", "/api/bands/resolve?"+q, nil, nil); code != 404 {
			t.Fatalf("resolve %s for a bandmate who may not see it = %d", q, code)
		}
	}
}

func jsonBody(v any) []byte {
	if v == nil {
		return nil
	}
	b, _ := json.Marshal(v)
	return b
}

func TestBandStartRoute(t *testing.T) {
	if bandStartRoute(nil) != "request" {
		t.Fatal("bandless account needs a request")
	}
	bands := []store.MyBand{{Tier: store.TierWacht}}
	if bandStartRoute(bands) != "waiting" {
		t.Fatal("waiting for approval")
	}
	for _, tier := range []string{store.TierLid, store.TierInvaller, store.TierAanhang, store.TierOudLid} {
		if bandStartRoute(append(bands, store.MyBand{Tier: tier})) != "direct" {
			t.Fatal(tier)
		}
	}
}

func TestPersonalAcrossBandsAndNotices(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	w1, _ := st.CreateWorkspace(ctx, "Een")
	w2, _ := st.CreateWorkspace(ctx, "Twee")
	s1, s2 := slugOf(t, st, w1), slugOf(t, st, w2)
	a := joined(t, ts, st, w1, "Anna")
	joinWith(t, a, st, w2, "Anna")
	b := joined(t, ts, st, w2, "Bert")
	// A personal collectie made in band 1 shows in band 2, only for Anna.
	var mine struct {
		ID       int64
		Personal bool
	}
	a.do("POST", "/api/b/"+s1+"/sheets", map[string]any{"name": "Mijn barré", "chords": []any{}, "personal": true}, &mine)
	var list []struct {
		ID       int64
		Name     string
		Personal bool
	}
	a.do("GET", "/api/b/"+s2+"/sheets", nil, &list)
	if len(list) != 1 || list[0].ID != mine.ID || !list[0].Personal {
		t.Fatalf("personal in band 2: %+v", list)
	}
	list = nil
	b.do("GET", "/api/sheets", nil, &list)
	if len(list) != 0 {
		t.Fatalf("Bert sees Anna's personal: %+v", list)
	}
	// Deel met de band (in band 2) puts a copy there; band 1 does not get it.
	var cp struct {
		ID       int64
		Personal bool
	}
	if code := a.do("POST", "/api/b/"+s2+"/sheets/"+itoa(mine.ID)+"/band", nil, &cp); code != 201 || cp.Personal {
		t.Fatalf("copy to band = %d %+v", code, cp)
	}
	list = nil
	b.do("GET", "/api/sheets", nil, &list)
	if len(list) != 1 || list[0].ID != cp.ID {
		t.Fatalf("Bert after copy: %+v", list)
	}
	list = nil
	a.do("GET", "/api/b/"+s1+"/sheets", nil, &list)
	if len(list) != 1 {
		t.Fatalf("band 1 got the band copy: %+v", list)
	}
	// Settings: one document for the person.
	a.do("PUT", "/api/b/"+s1+"/me/settings", map[string]any{"rev": 0, "settings": map[string]any{"lefty": true}}, nil)
	var doc store.Settings
	a.do("GET", "/api/b/"+s2+"/me/settings", nil, &doc)
	if doc.Rev != 1 || !strings.Contains(string(doc.Settings), "lefty") {
		t.Fatalf("settings in band 2: %+v", doc)
	}
	// Instrument per band.
	a.do("PATCH", "/api/b/"+s2+"/me", map[string]any{"instrument": "bass"}, nil)
	var m1, m2 struct{ Instrument string }
	a.do("GET", "/api/b/"+s1+"/me", nil, &m1)
	a.do("GET", "/api/b/"+s2+"/me", nil, &m2)
	if m1.Instrument != "" || m2.Instrument != "bass" {
		t.Fatalf("instrument per band: %+v %+v", m1, m2)
	}
	// Picture: one for all bands.
	png := pngBytes(t)
	code, _, _ := a.raw("PUT", "/api/b/"+s1+"/members/"+itoa(meIDin(a, s1))+"/avatar", png, map[string]string{"Content-Type": "image/png"})
	if code != 200 {
		t.Fatalf("avatar = %d", code)
	}
	var ms []store.Member
	b.do("GET", "/api/members", nil, &ms)
	found := false
	for _, m := range ms {
		if m.DisplayName == "Anna" && m.Avatar != 0 {
			found = true
		}
	}
	if !found {
		t.Fatalf("band 2 does not see Anna's picture: %+v", ms)
	}
	// The bell: Bert mentions Anna in band 2; Anna sees it while in band 1.
	var chans []store.Conv
	b.do("GET", "/api/convs", nil, &chans)
	var alg int64
	for _, c := range chans {
		if c.Title == "Algemeen" {
			alg = c.ID
		}
	}
	post(t, b, alg, map[string]any{"text": "@Anna kom je?"})
	var raw []map[string]any
	a.do("GET", "/api/b/"+s1+"/notices", nil, &raw)
	if len(raw) != 1 || raw[0]["kind"] != "mention" || raw[0]["home_slug"] != s2 {
		t.Fatalf("bell across bands: %+v", raw)
	}
	var counts struct{ Notices int }
	a.do("GET", "/api/b/"+s1+"/convs/counts", nil, &counts)
	if counts.Notices != 1 {
		t.Fatalf("bell count in band 1 = %d", counts.Notices)
	}
	a.do("POST", "/api/b/"+s1+"/notices/seen", map[string]any{}, nil)
	a.do("GET", "/api/b/"+s2+"/convs/counts", nil, &counts)
	if counts.Notices != 0 {
		t.Fatalf("read in band 1, still unread in band 2: %d", counts.Notices)
	}
	// Reading the bell reads the conversation too (Overleg's dots): "Alles
	// gelezen", then one notice by id.
	var ch struct{ Channels map[string]int }
	a.do("GET", "/api/b/"+s2+"/convs/counts", nil, &ch)
	if ch.Channels[itoa(alg)] != 0 {
		t.Fatalf("bell Alles gelezen left the channel unread: %+v", ch)
	}
	post(t, b, alg, map[string]any{"text": "@Anna en nu?"})
	raw = nil
	a.do("GET", "/api/b/"+s1+"/notices", nil, &raw)
	nid := int64(raw[0]["id"].(float64))
	a.do("POST", "/api/b/"+s1+"/notices/seen", map[string]any{"ids": []int64{nid}}, nil)
	ch.Channels = nil
	a.do("GET", "/api/b/"+s2+"/convs/counts", nil, &ch)
	if ch.Channels[itoa(alg)] != 0 {
		t.Fatalf("clicking the notice left the channel unread: %+v", ch)
	}
	// Overleg's own "Alles gelezen": a message without a mention (no notice).
	time.Sleep(3 * time.Millisecond) // read and the new message must not share a millisecond
	post(t, b, alg, map[string]any{"text": "zonder vermelding"})
	ch.Channels = nil
	a.do("GET", "/api/b/"+s2+"/convs/counts", nil, &ch)
	if ch.Channels[itoa(alg)] == 0 {
		t.Fatalf("new message not unread: %+v", ch)
	}
	// A channel message is the channel's dot, not Onderwerpen's (that list has no channels).
	var tc struct{ Topics, Unread int }
	a.do("GET", "/api/b/"+s2+"/convs/counts", nil, &tc)
	if tc.Topics != 0 || tc.Unread == 0 {
		t.Fatalf("an unread channel lights Onderwerpen: %+v", tc)
	}
	if code := a.do("POST", "/api/b/"+s2+"/convs/seen", nil, nil); code != 204 {
		t.Fatalf("convs/seen = %d", code)
	}
	ch.Channels = nil
	a.do("GET", "/api/b/"+s2+"/convs/counts", nil, &ch)
	if ch.Channels[itoa(alg)] != 0 {
		t.Fatalf("Overleg Alles gelezen left it unread: %+v", ch)
	}
	// The combined agenda: events of both bands, only for Anna.
	a.do("POST", "/api/b/"+s1+"/planner/events", map[string]any{"day": "2027-03-14", "part": "avond", "kind": "repetitie"}, nil)
	b.do("POST", "/api/planner/events", map[string]any{"day": "2027-03-14", "part": "avond", "kind": "optreden"}, nil)
	var ag []store.MyEvent
	if code := a.do("GET", "/api/me/agenda?from=2027-03-01&to=2027-03-31", nil, &ag); code != 200 || len(ag) != 2 {
		t.Fatalf("agenda = %d %+v", code, ag)
	}
	ag = nil
	b.do("GET", "/api/me/agenda?from=2027-03-01&to=2027-03-31", nil, &ag)
	if len(ag) != 1 || ag[0].Band != "Twee" {
		t.Fatalf("Bert's agenda shows another band: %+v", ag)
	}
	// Start a band from the menu.
	var route struct {
		Route string `json:"band_start"`
	}
	if code := a.do("GET", "/api/me", nil, &route); code != 200 || route.Route != "direct" {
		t.Fatalf("direct route: %d %#v", code, route)
	}
	var nb struct{ Slug string }
	if code := a.do("POST", "/api/bands", map[string]any{"name": "Nieuwe Band"}, &nb); code != 201 || nb.Slug != "nieuwe-band" {
		t.Fatalf("new band = %d %+v", code, nb)
	}
	var bands []store.MyBand
	a.do("GET", "/api/bands", nil, &bands)
	if len(bands) != 3 {
		t.Fatalf("bands %+v", bands)
	}
}

func meIDin(c *client, slug string) int64 {
	var m meRes
	c.do("GET", "/api/b/"+slug+"/me", nil, &m)
	return m.ID
}

func TestLinkAccounts(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	w1, _ := st.CreateWorkspace(ctx, "Een")
	w2, _ := st.CreateWorkspace(ctx, "Twee")
	s1 := slugOf(t, st, w1)
	// The same person joined both bands from two devices: two accounts.
	a := joined(t, ts, st, w1, "Anna")
	a2 := joined(t, ts, st, w2, "Anna")
	var sh struct{ ID int64 }
	a2.do("POST", "/api/sheets", map[string]any{"name": "Van account 2", "chords": []any{}, "personal": true}, &sh)
	var code struct{ Code string }
	if c := a2.do("POST", "/api/account/link-code", nil, &code); c != 200 || code.Code == "" {
		t.Fatalf("link code = %d", c)
	}
	if c := a.do("POST", "/api/account/link", map[string]any{"code": "wrong"}, nil); c != 404 {
		t.Fatalf("wrong code = %d", c)
	}
	var res struct {
		Bands  []store.MyBand
		Merged int
	}
	if c := a.do("POST", "/api/account/link", map[string]any{"code": code.Code}, &res); c != 200 || len(res.Bands) != 2 || res.Merged != 0 {
		t.Fatalf("link = %d %+v", c, res)
	}
	// Both devices are now the same person; the personal collectie came along.
	var me1, me2 meRes
	a.do("GET", "/api/b/"+s1+"/me", nil, &me1)
	a2.do("GET", "/api/b/"+s1+"/me", nil, &me2)
	if me1.Account == 0 || me1.Account != me2.Account {
		t.Fatalf("not one account: %+v %+v", me1, me2)
	}
	var list []struct{ ID int64 }
	a.do("GET", "/api/b/"+s1+"/sheets", nil, &list)
	if len(list) != 1 || list[0].ID != sh.ID {
		t.Fatalf("personal collectie after link: %+v", list)
	}
	// The code is used up.
	if c := a.do("POST", "/api/account/link", map[string]any{"code": code.Code}, nil); c != 404 {
		t.Fatalf("code reused = %d", c)
	}
	// A duplicate in the same band merges into one member (recovery phrase as proof).
	d := joined(t, ts, st, w1, "Anna (oud)")
	var p struct{ Phrase string }
	d.do("POST", "/api/account/preview", nil, &p)
	d.do("POST", "/api/account/activate", p, nil)
	var r2 struct{ Merged int }
	if c := a.do("POST", "/api/account/link", map[string]any{"phrase": p.Phrase}, &r2); c != 200 || r2.Merged != 1 {
		t.Fatalf("link by phrase = %d %+v", c, r2)
	}
	var ms []store.Member
	a.do("GET", "/api/b/"+s1+"/members", nil, &ms)
	if len(ms) != 1 {
		t.Fatalf("members after merge: %+v", ms)
	}
	// Admin path.
	x := joined(t, ts, st, w2, "Xander")
	y := joined(t, ts, st, w1, "Xander")
	var mx, my meRes
	x.do("GET", "/api/me", nil, &mx)
	y.do("GET", "/api/me", nil, &my)
	if _, err := st.LinkAccounts(ctx, store.CLI, mx.Account, my.Account); err != nil {
		t.Fatal(err)
	}
	var bands []store.MyBand
	y.do("GET", "/api/bands", nil, &bands)
	if len(bands) != 2 {
		t.Fatalf("admin link: %+v", bands)
	}
	if _, err := st.LinkAccounts(ctx, store.CLI, mx.Account, mx.Account); err != store.ErrSelf {
		t.Fatalf("self link: %v", err)
	}
}

func TestSongCopyBetweenBands(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ctx := context.Background()
	w1, _ := st.CreateWorkspace(ctx, "De Wolven")
	w2, _ := st.CreateWorkspace(ctx, "Koperkapel")
	w3, _ := st.CreateWorkspace(ctx, "Derde")
	s1, s2, s3 := slugOf(t, st, w1), slugOf(t, st, w2), slugOf(t, st, w3)
	a := joined(t, ts, st, w1, "Anna")
	joinWith(t, a, st, w2, "Anna")
	b := joined(t, ts, st, w2, "Bert")
	const lyrics = "Title: Wolvenlied\nKey: Am\n\n[Couplet]\nAm       F\nGeheime tekst van de Wolven\n"
	var sd struct{ ID int64 }
	a.do("POST", "/api/b/"+s1+"/songs", map[string]string{"body": lyrics}, &sd)
	a.do("POST", "/api/b/"+s1+"/songs/"+itoa(sd.ID)+"/sheet", map[string]any{"chords": []any{}}, nil)
	// Not into a band I am not in.
	if c := a.do("POST", "/api/b/"+s1+"/songs/"+itoa(sd.ID)+"/copy", map[string]any{"to": s3}, nil); c != 404 {
		t.Fatalf("copy to a foreign band = %d", c)
	}
	var out struct {
		Song struct {
			ID     int64
			Body   string
			Origin string
		}
	}
	if c := a.do("POST", "/api/b/"+s1+"/songs/"+itoa(sd.ID)+"/copy", map[string]any{"to": s2}, &out); c != 201 || out.Song.ID == sd.ID || out.Song.Origin != "De Wolven" {
		t.Fatalf("copy = %d %+v", c, out)
	}
	// Bert (band 2) has it with the text; it is an independent song.
	var got struct {
		Body   string
		Origin string
	}
	if c := b.do("GET", "/api/songs/"+itoa(out.Song.ID), nil, &got); c != 200 || !strings.Contains(got.Body, "Geheime tekst") || got.Origin != "De Wolven" {
		t.Fatalf("Bert's copy = %d %+v", c, got)
	}
	a.do("PUT", "/api/b/"+s1+"/songs/"+itoa(sd.ID), map[string]any{"body": lyrics + "Nieuw\n", "base": 0}, nil)
	var revs []struct{ ID int64 }
	b.do("GET", "/api/songs/"+itoa(out.Song.ID)+"/revisions", nil, &revs)
	if len(revs) != 1 {
		t.Fatalf("copy has its own history: %+v", revs)
	}

	// Through a space: Anna shares a band-1 song; band 2 may copy it only once allowed.
	z := joined(t, ts, st, w3, "Zoë")
	var sp store.Space
	a.do("POST", "/api/b/"+s1+"/spaces", map[string]any{"name": "Samen"}, &sp)
	var inv struct{ Token string }
	a.do("POST", "/api/b/"+s1+"/spaces/"+itoa(sp.ID)+"/invites", nil, &inv)
	if c := z.do("POST", "/api/space-invites/"+inv.Token, nil, nil); c != 200 {
		t.Fatalf("accept = %d", c)
	}
	var chans []store.Conv
	a.do("GET", "/api/b/"+s1+"/convs?space="+itoa(sp.ID), nil, &chans)
	code, _ := postIn(t, a, s1, chans[0].ID, map[string]any{"card": map[string]any{"kind": "song", "id": sd.ID}})
	if code != 201 && code != 200 {
		t.Fatalf("share card = %d", code)
	}
	var spv struct {
		Items []struct {
			ID       int64 `json:"item"`
			Kind     string
			Copyable bool
		} `json:"items"`
	}
	z.do("GET", "/api/spaces/"+itoa(sp.ID), nil, &spv)
	if len(spv.Items) != 1 {
		t.Fatalf("space items %+v", spv)
	}
	item := itoa(spv.Items[0].ID)
	if c, body, _ := z.raw("POST", "/api/spaces/"+itoa(sp.ID)+"/items/"+item+"/copy", nil, nil); c != 403 {
		t.Fatalf("copy before allowed = %d %s", c, body)
	}
	if c := z.do("PUT", "/api/spaces/"+itoa(sp.ID)+"/items/"+item+"/copyable", map[string]any{"copyable": true}, nil); c != 403 {
		t.Fatalf("other band sets copyable = %d", c)
	}
	if c := a.do("PUT", "/api/b/"+s1+"/spaces/"+itoa(sp.ID)+"/items/"+item+"/copyable", map[string]any{"copyable": true}, nil); c != 200 {
		t.Fatalf("set copyable = %d", c)
	}
	// The space view stays scat.
	_, body, _ := z.raw("GET", "/api/spaces/"+itoa(sp.ID)+"/items/"+item, nil, nil)
	if strings.Contains(string(body), "Geheime") || !strings.Contains(string(body), `"copyable":true`) {
		t.Fatalf("space view: %s", body)
	}
	var zc struct {
		Song struct {
			ID     int64
			Body   string
			Origin string
		}
	}
	// Not marked eigen werk (G26 Q1): the copy carries chords and the
	// space's scat, never the words, and both bands are told so.
	if !strings.Contains(string(body), `"with_lyrics":false`) {
		t.Fatalf("space view says what a copy carries: %s", body)
	}
	if c := z.do("POST", "/api/spaces/"+itoa(sp.ID)+"/items/"+item+"/copy", nil, &zc); c != 201 || strings.Contains(zc.Song.Body, "Geheime") || zc.Song.Origin != "De Wolven" {
		t.Fatalf("a cover's space copy carries no words = %d %+v", c, zc)
	}
	var view struct{ Body string }
	z.do("GET", "/api/spaces/"+itoa(sp.ID)+"/items/"+item, nil, &view)
	if zc.Song.Body != view.Body {
		t.Fatalf("a cover's copy is the space's own scat:\n%s\n---\n%s", zc.Song.Body, view.Body)
	}
	// Marked eigen werk: the copy carries the words.
	var cur struct{ Rev int64 }
	a.do("GET", "/api/b/"+s1+"/songs/"+itoa(sd.ID), nil, &cur)
	if c := a.do("PATCH", "/api/b/"+s1+"/songs/"+itoa(sd.ID), map[string]any{"work": "own", "base": cur.Rev}, nil); c != 200 {
		t.Fatalf("mark eigen werk = %d", c)
	}
	if _, body, _ := z.raw("GET", "/api/spaces/"+itoa(sp.ID)+"/items/"+item, nil, nil); !strings.Contains(string(body), `"with_lyrics":true`) || strings.Contains(string(body), "Geheime") {
		t.Fatalf("space view of eigen werk: %s", body)
	}
	if c := z.do("POST", "/api/spaces/"+itoa(sp.ID)+"/items/"+item+"/copy", nil, &zc); c != 201 || !strings.Contains(zc.Song.Body, "Geheime tekst") || zc.Song.Origin != "De Wolven" {
		t.Fatalf("space copy of eigen werk = %d %+v", c, zc)
	}
	// Public links still get scat only (unchanged), and the copy is band 3's.
	if c := a.do("GET", "/api/b/"+s1+"/songs/"+itoa(zc.Song.ID), nil, nil); c != 404 {
		t.Fatalf("band 1 reads band 3's copy = %d", c)
	}
}

func postIn(t *testing.T, c *client, slug string, conv int64, body map[string]any) (int, msgRes) {
	t.Helper()
	var m msgRes
	code := c.do("POST", "/api/b/"+slug+"/convs/"+itoa(conv)+"/messages", body, &m)
	return code, m
}

// Pairing the other way round: the new device shows a code, a signed-in
// device of the person types it; the new device gets all bands (Q6).
func TestPairingByCode(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	w1, _ := st.CreateWorkspace(ctx, "Een")
	w2, _ := st.CreateWorkspace(ctx, "Twee")
	a := joined(t, ts, st, w1, "Anna")
	joinWith(t, a, st, w2, "Anna")
	x := joined(t, ts, st, w1, "Xander")
	tv := newClient(t, ts.URL)
	var p struct{ Code, Ticket, Path string }
	if c := tv.do("POST", "/api/pair", nil, &p); c != 201 || len(p.Code) != 9 || p.Code[4] != '-' || p.Path != "/koppel/"+strings.ReplaceAll(p.Code, "-", "") {
		t.Fatalf("start = %d %+v", c, p)
	}
	want(t, tv.do("POST", "/api/pair/claim", map[string]string{"ticket": p.Ticket}, nil), 202)
	// The code does not redeem; the ticket does not approve.
	want(t, tv.do("POST", "/api/pair/claim", map[string]string{"ticket": p.Code}, nil), 404)
	want(t, a.do("POST", "/api/pair/approve", map[string]string{"code": p.Ticket}, nil), 404)
	want(t, newClient(t, ts.URL).do("POST", "/api/pair/approve", map[string]string{"code": p.Code}, nil), 401)
	// Typed lower case with a space.
	typed := strings.ToLower(strings.ReplaceAll(p.Code, "-", " "))
	var ok struct{ Device string }
	want(t, a.do("POST", "/api/pair/approve", map[string]string{"code": typed}, &ok), 200)
	// Once approved, nobody else can take it over.
	want(t, x.do("POST", "/api/pair/approve", map[string]string{"code": p.Code}, nil), 404)
	var me meRes
	want(t, tv.do("POST", "/api/pair/claim", map[string]string{"ticket": p.Ticket}, &me), 200)
	if me.Name != "Anna" || len(me.Bands) != 2 {
		t.Fatalf("paired device = %+v", me)
	}
	want(t, tv.do("POST", "/api/pair/claim", map[string]string{"ticket": p.Ticket}, nil), 404) // single use
	var acc store.Account
	a.do("GET", "/api/account", nil, &acc)
	if len(acc.Devices) != 2 {
		t.Fatalf("devices %+v", acc.Devices)
	}
	// Expired: neither approve nor claim.
	tv2 := newClient(t, ts.URL)
	tv2.do("POST", "/api/pair", nil, &p)
	st.DB.Exec(`UPDATE pairings SET expires_at = 1`)
	want(t, a.do("POST", "/api/pair/approve", map[string]string{"code": p.Code}, nil), 404)
	want(t, tv2.do("POST", "/api/pair/claim", map[string]string{"ticket": p.Ticket}, nil), 404)
	// Cancel.
	tv2.do("POST", "/api/pair", nil, &p)
	want(t, tv2.do("POST", "/api/pair/claim", map[string]any{"ticket": p.Ticket, "cancel": true}, nil), 204)
	want(t, a.do("POST", "/api/pair/approve", map[string]string{"code": p.Code}, nil), 404)
}

// Guessing codes runs into the per-IP limit (15 failed tries a minute), for
// device codes (join), pairing approvals and pairing starts alike.
func TestPairingCodeLimits(t *testing.T) {
	ts, st := setup(t)
	w1, _ := st.CreateWorkspace(context.Background(), "Een")
	a := joined(t, ts, st, w1, "Anna")
	g := newClient(t, ts.URL)
	last := 0
	for i := range 20 {
		last = g.do("POST", "/api/join", map[string]string{"token": "K7QM-3XP" + string("ABCDEFGHJKMNPQRSTWXYZ"[i])}, nil)
	}
	if last != 429 {
		t.Fatalf("join guesses not limited: %d", last)
	}
	for i := range 20 {
		last = a.do("POST", "/api/pair/approve", map[string]string{"code": "K7QM-3XP" + string("ABCDEFGHJKMNPQRSTWXYZ"[i])}, nil)
	}
	if last != 429 {
		t.Fatalf("approve guesses not limited: %d", last)
	}
	for range 20 {
		last = newClient(t, ts.URL).do("POST", "/api/pair", nil, nil)
	}
	if last != 429 {
		t.Fatalf("pairing starts not limited: %d", last)
	}
}

// A tab of band 1 sends its owner ("ws.member") on account-wide paths while
// the session last used band 2: still the same person. On a band path, and for
// someone else's member, the owner check holds.
func TestOwnerHeaderAcrossBands(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	w1, _ := st.CreateWorkspace(ctx, "Een")
	w2, _ := st.CreateWorkspace(ctx, "Twee")
	s1, s2 := slugOf(t, st, w1), slugOf(t, st, w2)
	a := joined(t, ts, st, w1, "Anna")
	if code := joinWith(t, a, st, w2, "Anna"); code != 200 {
		t.Fatalf("join = %d", code)
	}
	b := joined(t, ts, st, w1, "Bert")
	own1 := func(id int64, ws int64) map[string]string {
		return map[string]string{"X-Akkoord": "1", "X-Akkoord-Owner": strconv.FormatInt(ws, 10) + "." + strconv.FormatInt(id, 10)}
	}
	anna1, anna2, bert := meIDin(a, s1), meIDin(a, s2), meIDin(b, s1)
	if code, _, _ := a.raw("GET", "/api/me/settings", nil, own1(anna1, w1)); code != 200 {
		t.Fatalf("account path, owner from my other band = %d", code)
	}
	if code, _, _ := a.raw("GET", "/api/me/settings", nil, own1(bert, w1)); code != 401 {
		t.Fatalf("account path, someone else's member = %d", code)
	}
	if code, _, _ := a.raw("GET", "/api/b/"+s2+"/songs", nil, own1(anna1, w1)); code != 401 {
		t.Fatalf("band path, owner of the other band = %d", code)
	}
	if code, _, _ := a.raw("GET", "/api/b/"+s2+"/songs", nil, own1(anna2, w2)); code != 200 {
		t.Fatalf("band path, its own owner = %d", code)
	}
}

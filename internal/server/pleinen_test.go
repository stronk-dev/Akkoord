package server

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

type pleinRes struct {
	ID         int64
	Conv       int64
	Title      string
	Audience   string
	State      string
	Slow       int
	Joined     bool
	Unread     bool
	Moderator  bool
	Moderators []store.PleinPerson
	LastAt     int64  `json:"last_at"`
	LastBy     string `json:"last_by"`
	LastBody   string `json:"last_body"`
}

type pleinMsg struct {
	ID           int64
	Author       int64
	AuthorName   string `json:"author_name"`
	Band         string
	Body         string
	AsBand       bool   `json:"as_band"`
	Hidden       bool   `json:"hidden"`
	HiddenReason string `json:"hidden_reason"`
	Card         map[string]any
}

// bandOfClient: a client that speaks in one band (/api/b/{slug}/…).
var bandOfClient = map[*client]string{}

func ap(c *client, path string) string {
	if p := bandOfClient[c]; p != "" {
		return strings.Replace(path, "/api/", p+"/", 1)
	}
	return path
}

// raw: a GET's body as text (for "this must not appear anywhere" checks).
func raw(t *testing.T, c *client, path string) (int, string) {
	t.Helper()
	req, _ := http.NewRequest("GET", c.url+ap(c, path), nil)
	res, err := c.c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return res.StatusCode, string(b)
}

func setTierDB(t *testing.T, st *store.Store, c *client, tier string) {
	t.Helper()
	if _, err := st.DB.Exec(`UPDATE members SET tier = ? WHERE id = ?`, tier, memberID(t, c)); err != nil {
		t.Fatal(err)
	}
}

func listPleinen(t *testing.T, c *client) []pleinRes {
	t.Helper()
	var out struct{ Pleinen []pleinRes }
	want(t, c.do("GET", "/api/pleinen", nil, &out), 200)
	return out.Pleinen
}

func seedPlein(t *testing.T, admin *client, title, kind, region, audience string) pleinRes {
	t.Helper()
	var p pleinRes
	want(t, admin.do("POST", "/api/admin/pleinen", map[string]any{"title": title, "kind": kind, "region": region, "audience": audience}, &p), 201)
	return p
}

func pleinPost(t *testing.T, c *client, conv int64, body map[string]any) (int, pleinMsg, map[string]any) {
	t.Helper()
	req, _ := json.Marshal(body)
	hr, _ := http.NewRequest("POST", c.url+ap(c, "/api/convs/"+itoa(conv)+"/messages"), strings.NewReader(string(req)))
	hr.Header.Set("Content-Type", "application/json")
	hr.Header.Set("X-Akkoord", "1")
	res, err := c.c.Do(hr)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	var m pleinMsg
	var any map[string]any
	json.Unmarshal(b, &m)
	json.Unmarshal(b, &any)
	return res.StatusCode, m, any
}

func pleinMsgs(t *testing.T, c *client, conv int64) []pleinMsg {
	t.Helper()
	var out struct{ Messages []pleinMsg }
	want(t, c.do("GET", ap(c, "/api/convs/"+itoa(conv)), nil, &out), 200)
	return out.Messages
}

// Pleinen: for musicians only (aanhang only with the Muzikantkaart on, wacht nowhere, no plein for everyone),
// speaking as "Naam · Band" or as the band without pictures or other bands,
// scat-only song cards, one promo per band per week, slow mode, a moderator
// hiding a message (the author sees why), proposals, and no counts anywhere.
func TestPleinen(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "De Wolven")
	koper, _ := st.CreateWorkspace(ctx, "Koperkapel")
	geheim, _ := st.CreateWorkspace(ctx, "Geheime Band")
	sanne := joined(t, ts, st, wolven, "Sanne")
	lotte := joined(t, ts, st, wolven, "Lotte") // made aanhang below
	inv := joined(t, ts, st, wolven, "Ivo")     // invaller
	kees := joined(t, ts, st, koper, "Kees")    // admin
	wacht := joined(t, ts, st, koper, "Wim")
	setTierDB(t, st, lotte, store.TierAanhang)
	setTierDB(t, st, inv, store.TierInvaller)
	setTierDB(t, st, wacht, store.TierWacht)
	neverLetIn(t, st, wacht) // a newcomer: no home, so no pleinen either
	makeAdmin(t, st, kees)
	// Sanne is also in Geheime Band (same account): nobody may learn that.
	if code := joinWith(t, sanne, st, geheim, "Sanne G"); code != 200 {
		t.Fatalf("second band join = %d", code)
	}
	sw := "/api/b/" + slugOf(t, st, wolven)
	bandOfClient[sanne] = sw
	t.Cleanup(func() { delete(bandOfClient, sanne) })

	// ---- admin seeds; non-admins cannot ----
	if code := sanne.do("POST", "/api/admin/pleinen", map[string]any{"title": "X", "kind": "onderwerp", "audience": "iedereen"}, nil); code != 404 {
		t.Fatalf("non-admin seeds = %d, want 404", code)
	}
	if code := kees.do("POST", "/api/admin/pleinen", map[string]any{"kind": "regio", "region": "Atlantis"}, nil); code != 400 {
		t.Fatalf("unknown region = %d", code)
	}
	// The forum is for musicians only: no plein for everyone (aanhang too).
	if code := kees.do("POST", "/api/admin/pleinen", map[string]any{"title": "Fans", "kind": "onderwerp", "audience": "iedereen"}, nil); code != 400 {
		t.Fatalf("a plein for everyone = %d, want 400", code)
	}
	utrecht := seedPlein(t, kees, "Utrecht", "onderwerp", "", "")
	gear := seedPlein(t, kees, "Gear", "onderwerp", "", "muzikanten")
	if utrecht.Title != "Utrecht" || utrecht.State != "open" || len(gear.Moderators) != 1 || gear.Moderators[0].Name != "Kees" || gear.Moderators[0].Band != "Koperkapel" {
		t.Fatalf("seeded = %+v %+v", utrecht, gear)
	}

	// ---- audience ----
	if ls := listPleinen(t, lotte); len(ls) != 0 {
		t.Fatalf("aanhang sees %+v, want none (musicians only)", ls)
	}
	for _, conv := range []int64{gear.Conv, utrecht.Conv} {
		if code := lotte.do("GET", "/api/convs/"+itoa(conv), nil, nil); code != 404 {
			t.Fatalf("aanhang reads a plein = %d", code)
		}
		if code, _, _ := pleinPost(t, lotte, conv, map[string]any{"text": "hoi"}); code != 404 {
			t.Fatalf("aanhang writes a plein = %d", code)
		}
	}
	// With her Muzikantkaart on she is a musician: every plein, as "Lotte · De Wolven".
	want(t, lotte.do("PUT", "/api/me/muzikantkaart", map[string]any{"on": true, "name": "Lotte", "instruments": []string{"zang"}, "region": "utrecht"}, nil), 200)
	if ls := listPleinen(t, lotte); len(ls) != 3 {
		t.Fatalf("aanhang with a card sees %+v, want both", ls)
	}
	var lme struct{ Musician bool }
	want(t, lotte.do("GET", "/api/me", nil, &lme), 200)
	if !lme.Musician {
		t.Fatal("aanhang with a card: musician = false in /api/me")
	}
	if code, m, _ := pleinPost(t, lotte, utrecht.Conv, map[string]any{"text": "Wie speelt zaterdag?"}); code != 201 || m.AuthorName != "Lotte" || m.Band != "De Wolven" {
		t.Fatalf("aanhang with a card writes a plein = %d %+v", code, m)
	}
	if code, _, _ := pleinPost(t, lotte, utrecht.Conv, map[string]any{"text": "x", "as_band": true}); code != 403 {
		t.Fatalf("aanhang posts as band = %d", code)
	}
	if code := wacht.do("GET", "/api/pleinen", nil, nil); code != 403 {
		t.Fatalf("wacht lists pleinen = %d", code)
	}
	if code := wacht.do("GET", "/api/convs/"+itoa(utrecht.Conv), nil, nil); code != 403 {
		t.Fatalf("wacht reads a plein = %d", code)
	}
	if len(listPleinen(t, inv)) != 3 {
		t.Fatal("an invaller sees both pleinen")
	}
	// A plein is nobody's to rename, archive or delete through Overleg.
	if code := kees.do("PUT", "/api/convs/"+itoa(gear.Conv), map[string]string{"title": "Gekaapt"}, nil); code != 403 {
		t.Fatalf("rename plein conv = %d", code)
	}
	if code := sanne.do("PUT", "/api/convs/"+itoa(gear.Conv)+"/archived", map[string]bool{"archived": true}, nil); code != 403 {
		t.Fatalf("archive plein conv = %d", code)
	}
	// Not in any band's lists.
	var cs []store.Conv
	sanne.do("GET", "/api/convs", nil, &cs)
	for _, c := range cs {
		if c.Plein != 0 {
			t.Fatalf("a plein in the band's conversations: %+v", c)
		}
	}

	// ---- identity: "Sanne · De Wolven", as band, no pictures, no other band ----
	code, m1, anyM := pleinPost(t, sanne, gear.Conv, map[string]any{"text": "Welke pedalen gebruiken jullie?"})
	if code != 201 || m1.AuthorName != "Sanne" || m1.Band != "De Wolven" {
		t.Fatalf("post = %d %+v", code, m1)
	}
	if _, ok := anyM["avatar"]; ok {
		t.Fatalf("a picture in a plein message: %v", anyM)
	}
	_, mb, _ := pleinPost(t, sanne, gear.Conv, map[string]any{"text": "Wij zoeken een bassist.", "as_band": true})
	if !mb.AsBand || mb.AuthorName != "De Wolven" {
		t.Fatalf("as band = %+v", mb)
	}
	if code, _, _ := pleinPost(t, inv, gear.Conv, map[string]any{"text": "x", "as_band": true}); code != 403 {
		t.Fatalf("invaller posts as band = %d", code)
	}
	// Activity in the list: when, for everyone who sees it; who and the first
	// line only once joined; never a count.
	byID := func(ps []pleinRes, id int64) pleinRes {
		for _, p := range ps {
			if p.ID == id {
				return p
			}
		}
		t.Fatalf("plein %d not listed", id)
		return pleinRes{}
	}
	if g := byID(listPleinen(t, inv), gear.ID); g.LastAt == 0 || g.LastBy != "" || g.LastBody != "" {
		t.Fatalf("not joined: activity only = %+v", g)
	}
	want(t, inv.do("POST", "/api/pleinen/"+itoa(gear.ID)+"/join", map[string]bool{"on": true}, nil), 200)
	if g := byID(listPleinen(t, inv), gear.ID); g.LastAt == 0 || g.LastBy != "De Wolven" || g.LastBody != "Wij zoeken een bassist." {
		t.Fatalf("joined: the last line = %+v", g)
	}
	want(t, inv.do("POST", "/api/pleinen/"+itoa(gear.ID)+"/join", map[string]bool{"on": false}, nil), 200)
	for _, m := range pleinMsgs(t, kees, gear.Conv) {
		if m.ID == mb.ID && (m.Author != 0 || m.AuthorName != "De Wolven") {
			t.Fatalf("as band reveals the member: %+v", m)
		}
	}
	_, body := raw(t, kees, "/api/convs/"+itoa(gear.Conv))
	_, people := raw(t, kees, "/api/convs/"+itoa(gear.Conv)+"/people")
	for _, s := range []string{body, people} {
		if strings.Contains(s, "Geheime") || strings.Contains(s, "Sanne G") || strings.Contains(s, `"avatar"`) || strings.Contains(s, "account") {
			t.Fatalf("plein JSON leaks another band, a picture or the account: %s", s)
		}
	}
	if !strings.Contains(people, `"Sanne"`) || !strings.Contains(people, "De Wolven") || strings.Contains(people, "Ivo") {
		t.Fatalf("people = only who wrote here, as Naam · Band: %s", people)
	}
	// No @iedereen.
	if code, _, _ := pleinPost(t, sanne, gear.Conv, map[string]any{"text": "@iedereen kijk!"}); code != 400 {
		t.Fatalf("@iedereen = %d", code)
	}

	// ---- song cards: scat only ----
	var song struct{ ID int64 }
	want(t, sanne.do("POST", sw+"/songs", map[string]string{"body": "Title: Nachtlied\nKey: Am\n\n[Couplet]\nAm      F\nzilveren maanlicht valt\n"}, &song), 201)
	code, sm, _ := pleinPost(t, sanne, utrecht.Conv, map[string]any{"card": map[string]any{"kind": "song", "id": song.ID}})
	if code != 201 || sm.Card["title"] != "Nachtlied" || sm.Card["view"] == nil {
		t.Fatalf("song card = %d %+v", code, sm.Card)
	}
	view, _ := sm.Card["view"].(string)
	for _, c := range []*client{kees, lotte} {
		_, b1 := raw(t, c, "/api/convs/"+itoa(utrecht.Conv))
		code, b2 := raw(t, c, view)
		if code != 200 || strings.Contains(b1, "maanlicht") || strings.Contains(b2, "maanlicht") || strings.Contains(b2, "zilveren") || !strings.Contains(b2, `"scat"`) {
			t.Fatalf("song card leaks lyrics (%d): %s / %s", code, b1, b2)
		}
	}
	if code, _, _ := pleinPost(t, lotte, utrecht.Conv, map[string]any{"card": map[string]any{"kind": "song", "id": song.ID}}); code != 400 {
		t.Fatalf("aanhang posts a card = %d", code)
	}
	// A recording that is not in the hub: no card.
	if code, _, _ := pleinPost(t, sanne, utrecht.Conv, map[string]any{"card": map[string]any{"kind": "recording", "id": 1}}); code != 400 {
		t.Fatalf("recording not in the hub = %d", code)
	}

	// ---- promo: gigs only, one per band per week per plein ----
	var gig, reh struct{ ID int64 }
	want(t, sanne.do("POST", sw+"/planner/events", map[string]any{"day": "2027-03-13", "part": "avond", "kind": "optreden", "place": "Tivoli", "state": "voorstel"}, &gig), 201)
	want(t, sanne.do("POST", sw+"/planner/events", map[string]any{"day": "2027-03-10", "part": "avond", "kind": "repetitie"}, &reh), 201)
	if code, _, _ := pleinPost(t, sanne, utrecht.Conv, map[string]any{"card": map[string]any{"kind": "event", "id": reh.ID}}); code != 400 {
		t.Fatalf("a rehearsal as card = %d", code)
	}
	// The public agenda's rule (store.PromoGig): a voorstel or optie is no promo.
	gigState := func(state string) {
		t.Helper()
		var ev store.Event
		want(t, sanne.do("GET", sw+"/planner/events/"+itoa(gig.ID), nil, &ev), 200)
		want(t, sanne.do("PUT", sw+"/planner/events/"+itoa(gig.ID)+"/state", map[string]any{"state": state, "rev": ev.Rev}, nil), 200)
	}
	if code, _, _ := pleinPost(t, sanne, utrecht.Conv, map[string]any{"card": map[string]any{"kind": "event", "id": gig.ID}}); code != 400 {
		t.Fatalf("a voorstel as promo = %d", code)
	}
	gigState("optie")
	if code, _, _ := pleinPost(t, sanne, utrecht.Conv, map[string]any{"card": map[string]any{"kind": "event", "id": gig.ID}}); code != 400 {
		t.Fatalf("an optie as promo = %d", code)
	}
	gigState("bevestigd")
	st.DB.Exec(`INSERT INTO band_pages(workspace_id, region, updated_at) VALUES(?, 'utrecht', 0)`, wolven)
	// Only an Openbaar gig (band leader's decision of 20 Dec 2026): a
	// bevestigd gig the band did not make Openbaar is listed in the picker
	// as such and cannot be posted.
	promoOpen := func() (bool, bool) {
		t.Helper()
		var gs []store.PromoGigOption
		want(t, sanne.do("GET", sw+"/pleinen/promogigs", nil, &gs), 200)
		for _, g := range gs {
			if g.ID == gig.ID {
				return true, g.Openbaar
			}
		}
		return false, false
	}
	if listed, open := promoOpen(); !listed || open {
		t.Fatalf("picker: listed %v, openbaar %v", listed, open)
	}
	if code, _, _ := pleinPost(t, sanne, utrecht.Conv, map[string]any{"card": map[string]any{"kind": "event", "id": gig.ID}}); code != 400 {
		t.Fatalf("a gig that is not Openbaar as promo = %d", code)
	}
	want(t, sanne.do("PUT", sw+"/band/page", map[string]any{"region": "utrecht", "public": map[string]any{"on": true, "gigs": true}}, nil), 200)
	setOpenbaar := func(on bool) {
		t.Helper()
		want(t, sanne.do("PUT", sw+"/band/page/gigs/"+itoa(gig.ID), map[string]any{"public": on, "shared": on}, nil), 204)
	}
	setOpenbaar(true)
	if listed, open := promoOpen(); !listed || !open {
		t.Fatalf("picker after Openbaar: listed %v, openbaar %v", listed, open)
	}
	code, gm, _ := pleinPost(t, sanne, utrecht.Conv, map[string]any{"text": "Komen jullie?", "card": map[string]any{"kind": "event", "id": gig.ID}})
	if code != 201 || gm.Card["promo"] != true || gm.Card["place"] != nil || gm.Card["region"] != "Utrecht e.o." || gm.Card["cancelled"] != nil || gm.Card["rsvp"] != nil {
		t.Fatalf("gig card = %d %+v", code, gm.Card)
	}
	// Never the planner place, for another band either.
	if _, b := raw(t, kees, "/api/convs/"+itoa(utrecht.Conv)); strings.Contains(b, "Tivoli") || !strings.Contains(b, "Utrecht e.o.") {
		t.Fatalf("plein shows the planner place: %s", b)
	}
	if code, _, j := pleinPost(t, sanne, utrecht.Conv, map[string]any{"card": map[string]any{"kind": "event", "id": gig.ID}}); code != 429 || j["promo"] != true {
		t.Fatalf("second promo this week = %d %v", code, j)
	}
	if code, _, _ := pleinPost(t, sanne, gear.Conv, map[string]any{"card": map[string]any{"kind": "event", "id": gig.ID}}); code != 201 {
		t.Fatalf("promo in another plein = %d", code)
	}
	st.DB.Exec(`UPDATE messages SET created_at = created_at - 8*86400000 WHERE id = ?`, gm.ID)
	if code, _, _ := pleinPost(t, sanne, utrecht.Conv, map[string]any{"card": map[string]any{"kind": "event", "id": gig.ID}}); code != 201 {
		t.Fatalf("promo a week later = %d", code)
	}
	// Geschrapt: the card says so ("Gaat niet door") and it cannot be posted again.
	gigCard := func() map[string]any {
		t.Helper()
		var conv struct{ Messages []pleinMsg }
		want(t, kees.do("GET", "/api/convs/"+itoa(utrecht.Conv), nil, &conv), 200)
		for _, m := range conv.Messages {
			if m.ID == gm.ID {
				return m.Card
			}
		}
		t.Fatalf("gig message %d not in the plein", gm.ID)
		return nil
	}
	// No longer Openbaar: the card is gone; Openbaar again, it is back.
	setOpenbaar(false)
	if c := gigCard(); c["gone"] != true || c["day"] != nil {
		t.Fatalf("gig card after Openbaar off = %+v", c)
	}
	setOpenbaar(true)
	if c := gigCard(); c["gone"] == true || c["day"] != "2027-03-13" {
		t.Fatalf("gig card after Openbaar again = %+v", c)
	}
	gigState("geschrapt")
	if c := gigCard(); c["cancelled"] != true || c["gone"] == true || c["day"] != "2027-03-13" {
		t.Fatalf("cancelled gig card = %+v", c)
	}
	st.DB.Exec(`UPDATE messages SET created_at = created_at - 8*86400000 WHERE conversation_id = ?`, utrecht.Conv)
	if code, _, _ := pleinPost(t, sanne, utrecht.Conv, map[string]any{"card": map[string]any{"kind": "event", "id": gig.ID}}); code != 400 {
		t.Fatalf("a geschrapt gig as promo = %d", code)
	}
	// Back to a voorstel: no longer the agenda's, so the card is gone.
	gigState("voorstel")
	if c := gigCard(); c["gone"] != true || c["day"] != nil {
		t.Fatalf("gig card after voorstel = %+v", c)
	}

	// ---- slow mode: moderators set it, are exempt ----
	if code := sanne.do("PUT", "/api/pleinen/"+itoa(gear.ID)+"/slow", map[string]int{"secs": 30}, nil); code != 403 {
		t.Fatalf("non-moderator sets slow mode = %d", code)
	}
	if code := kees.do("PUT", "/api/pleinen/"+itoa(gear.ID)+"/slow", map[string]int{"secs": 45}, nil); code != 400 {
		t.Fatalf("slow 45 = %d", code)
	}
	want(t, kees.do("PUT", "/api/pleinen/"+itoa(gear.ID)+"/slow", map[string]int{"secs": 30}, nil), 200)
	if code, _, j := pleinPost(t, sanne, gear.Conv, map[string]any{"text": "nog eentje"}); code != 429 || j["slow"] != 30.0 {
		t.Fatalf("slow mode = %d %v", code, j)
	}
	pleinPost(t, kees, gear.Conv, map[string]any{"text": "moderator 1"})
	if code, _, _ := pleinPost(t, kees, gear.Conv, map[string]any{"text": "moderator 2"}); code != 201 {
		t.Fatalf("moderator in slow mode = %d", code)
	}
	st.DB.Exec(`UPDATE messages SET created_at = created_at - 31000 WHERE conversation_id = ?`, gear.Conv)
	if code, _, _ := pleinPost(t, sanne, gear.Conv, map[string]any{"text": "na 30 seconden"}); code != 201 {
		t.Fatalf("after the wait = %d", code)
	}

	// ---- moderator hides; the author sees why ----
	if code := sanne.do("POST", "/api/pleinen/"+itoa(gear.ID)+"/messages/"+itoa(m1.ID)+"/hide", map[string]any{"reason": "x"}, nil); code != 403 {
		t.Fatalf("non-moderator hides = %d", code)
	}
	if code := kees.do("POST", "/api/pleinen/"+itoa(gear.ID)+"/messages/"+itoa(m1.ID)+"/hide", map[string]any{}, nil); code != 400 {
		t.Fatalf("hide without a reason = %d", code)
	}
	want(t, kees.do("POST", "/api/pleinen/"+itoa(gear.ID)+"/messages/"+itoa(m1.ID)+"/hide", map[string]any{"reason": "Geen reclame hier"}, nil), 204)
	for _, m := range pleinMsgs(t, sanne, gear.Conv) {
		if m.ID == m1.ID && (!m.Hidden || m.HiddenReason != "Geen reclame hier" || m.Body == "") {
			t.Fatalf("author's view of the hidden message = %+v", m)
		}
	}
	for _, m := range pleinMsgs(t, inv, gear.Conv) {
		if m.ID == m1.ID && (!m.Hidden || m.Body != "" || m.HiddenReason != "") {
			t.Fatalf("others' view of the hidden message = %+v", m)
		}
	}
	var log []store.PleinLogEntry
	want(t, kees.do("GET", "/api/pleinen/"+itoa(gear.ID)+"/log", nil, &log), 200)
	if len(log) < 2 || log[0].Action != "verborgen" || log[0].Snapshot != "Welke pedalen gebruiken jullie?" || log[0].Reason != "Geen reclame hier" || log[1].Action != "slow" {
		t.Fatalf("log = %+v", log)
	}
	if code := sanne.do("GET", "/api/pleinen/"+itoa(gear.ID)+"/log", nil, nil); code != 403 {
		t.Fatalf("non-moderator reads the log = %d", code)
	}

	// ---- joining: explicit; the unread dot only when joined ----
	ls := listPleinen(t, inv)
	for _, p := range ls {
		if p.Joined != (p.Title == "Café") || p.Unread {
			t.Fatalf("not joined, no dot: %+v", p)
		}
	}
	var jp pleinRes
	want(t, inv.do("POST", "/api/pleinen/"+itoa(gear.ID)+"/join", map[string]bool{"on": true}, &jp), 200)
	if !jp.Joined || jp.Unread {
		t.Fatalf("just joined = %+v", jp)
	}
	pleinPost(t, kees, gear.Conv, map[string]any{"text": "Welkom!"})
	for _, p := range listPleinen(t, inv) {
		if p.ID == gear.ID && !p.Unread {
			t.Fatal("a new message: a dot for the joined plein")
		}
	}
	want(t, inv.do("POST", "/api/convs/"+itoa(gear.Conv)+"/seen", nil, nil), 204)
	for _, p := range listPleinen(t, inv) {
		if p.ID == gear.ID && p.Unread {
			t.Fatal("read: no dot")
		}
	}

	// ---- proposals: a lid proposes, an admin approves ----
	if code := inv.do("POST", "/api/pleinen/propose", map[string]any{"title": "Drummers", "kind": "instrument", "audience": "muzikanten"}, nil); code != 403 {
		t.Fatalf("invaller proposes = %d", code)
	}
	// A new account (the 14-day probation, trust.go) cannot propose yet.
	if code := sanne.do("POST", sw+"/pleinen/propose", map[string]any{"title": "Drummers", "kind": "instrument", "audience": "muzikanten"}, nil); code != 403 {
		t.Fatalf("propose on probation = %d", code)
	}
	st.DB.Exec(`UPDATE accounts SET probation_off = unixepoch()`)
	var prop pleinRes
	want(t, sanne.do("POST", sw+"/pleinen/propose", map[string]any{"title": "Drummers", "kind": "instrument", "audience": "muzikanten"}, &prop), 201)
	if prop.State != "voorgesteld" {
		t.Fatalf("proposal = %+v", prop)
	}
	for _, p := range listPleinen(t, kees) {
		if p.ID == prop.ID {
			t.Fatal("a proposal is not listed before approval")
		}
	}
	if code := kees.do("GET", "/api/convs/"+itoa(prop.Conv), nil, nil); code != 404 {
		t.Fatalf("a proposal's conversation = %d", code)
	}
	want(t, kees.do("POST", "/api/admin/pleinen/"+itoa(prop.ID), map[string]any{"approve": true}, nil), 200)
	found := false
	for _, p := range listPleinen(t, kees) {
		if p.ID == prop.ID {
			found = p.State == "open" && len(p.Moderators) == 1 && p.Moderators[0].Name == "Sanne"
		}
	}
	if !found {
		t.Fatal("approved: listed, with the proposer as moderator")
	}

	// ---- no counts in any plein response ----
	countKeys := []string{`"members"`, `"member_count"`, `"views"`, `"followers"`, `"count"`, `"messages":1`, `"messages":2`, `"messages":3`, `"unread":1`, `"unread":2`}
	if err := st.PutPleinPrefs(ctx, accountOf(t, inv), store.PleinPrefs{Quiet: true, From: 23, To: 9, TZ: 60, Digest: true}); err != nil {
		t.Fatal(err)
	}
	for _, p := range []string{"/api/pleinen", "/api/convs/" + itoa(gear.Conv), "/api/convs/" + itoa(utrecht.Conv), "/api/convs/" + itoa(gear.Conv) + "/people", "/api/pleinen/digest"} {
		code, b := raw(t, inv, p)
		if code != 200 {
			t.Fatalf("%s = %d", p, code)
		}
		for _, k := range countKeys {
			if strings.Contains(b, k) {
				t.Fatalf("%s carries a count (%s): %s", p, k, b)
			}
		}
	}
	var dg struct {
		Weekly  string
		Pleinen []store.DigestPlein
	}
	want(t, inv.do("GET", "/api/pleinen/digest", nil, &dg), 200)
	if dg.Weekly != "app" || len(dg.Pleinen) != 1 || dg.Pleinen[0].Title != "Gear" || len(dg.Pleinen[0].Lines) == 0 {
		t.Fatalf("digest = %+v", dg)
	}
}

// Moderators edit the title and description. The proposer alone edits
// a pending proposal, and each change appears in the log.
func TestPleinEdit(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "De Wolven")
	koper, _ := st.CreateWorkspace(ctx, "Koperkapel")
	kees := joined(t, ts, st, koper, "Kees") // admin, Koperkapel
	sanne := joined(t, ts, st, wolven, "Sanne")
	ivo := joined(t, ts, st, wolven, "Ivo") // invaller of the owner band
	piet := joined(t, ts, st, koper, "Piet")
	setTierDB(t, st, ivo, store.TierInvaller)
	makeAdmin(t, st, kees)
	var gear pleinRes
	want(t, kees.do("POST", "/api/admin/pleinen", map[string]any{"title": "Gear", "kind": "onderwerp", "audience": "muzikanten", "owner": wolven}, &gear), 201)
	path := "/api/pleinen/" + itoa(gear.ID)

	type edited struct {
		pleinRes
		About   string
		Manager bool
	}
	var out edited
	want(t, sanne.do("PUT", path, map[string]any{"title": "Gear en pedalen", "about": "Alles over versterkers", "audience": "iedereen"}, &out), 200)
	if out.Title != "Gear en pedalen" || out.About != "Alles over versterkers" || out.Audience != "muzikanten" || !out.Manager {
		t.Fatalf("manager edit = %+v (audience must stay muzikanten)", out)
	}
	if code := sanne.do("PUT", path, map[string]any{"title": "  "}, nil); code != 400 {
		t.Fatalf("empty title = %d", code)
	}
	if code := ivo.do("PUT", path, map[string]any{"title": "Gekaapt"}, nil); code != 403 {
		t.Fatalf("invaller of the owner band = %d, want 403", code)
	}
	if code := piet.do("PUT", path, map[string]any{"title": "Gekaapt"}, nil); code != 403 {
		t.Fatalf("lid of another band = %d, want 403", code)
	}
	if code := piet.do("PUT", "/api/admin/pleinen/"+itoa(gear.ID), map[string]any{"title": "Gekaapt"}, nil); code != 404 {
		t.Fatalf("non-admin on the admin route = %d", code)
	}
	// The conversation carries the new title too.
	var conv struct{ Conv store.Conv }
	want(t, kees.do("GET", "/api/convs/"+itoa(gear.Conv), nil, &conv), 200)
	if conv.Conv.Title != "Gear en pedalen" {
		t.Fatalf("conv title = %q", conv.Conv.Title)
	}

	// An admin: everything (here via the admin route), in the admin log too.
	out = edited{}
	if code := kees.do("PUT", "/api/admin/pleinen/"+itoa(gear.ID), map[string]any{"audience": "iedereen"}, nil); code != 400 {
		t.Fatalf("admin opens a plein to everyone = %d, want 400 (musicians only)", code)
	}
	want(t, kees.do("PUT", "/api/admin/pleinen/"+itoa(gear.ID), map[string]any{"title": "Gear", "about": "", "kind": "genre", "state": "gesloten"}, &out), 200)
	if out.Title != "Gear" || out.About != "" || out.Audience != "muzikanten" || out.State != "gesloten" {
		t.Fatalf("admin edit = %+v", out)
	}
	if code := kees.do("PUT", "/api/admin/pleinen/"+itoa(gear.ID), map[string]any{"kind": "regio", "region": "Atlantis"}, nil); code != 400 {
		t.Fatalf("admin, unknown region = %d", code)
	}
	// An admin may also use the band route for title and about.
	want(t, kees.do("PUT", path, map[string]any{"about": "Weer open voor gesprek"}, &out), 200)

	// The log: who changed what, from and to.
	var log []store.PleinLogEntry
	want(t, sanne.do("GET", path+"/log", nil, &log), 200)
	var lines []string
	for _, e := range log {
		lines = append(lines, e.Actor+": "+e.Action+": "+e.Reason)
	}
	all := strings.Join(lines, "\n")
	for _, w := range []string{"Sanne · De Wolven: bijgewerkt: titel gewijzigd van “Gear” naar “Gear en pedalen”", "omschrijving: “Alles over versterkers”",
		"Kees: bijgewerkt: titel gewijzigd van “Gear en pedalen” naar “Gear”", "omschrijving weggehaald", "gesloten"} {
		if !strings.Contains(all, w) {
			t.Fatalf("log misses %q:\n%s", w, all)
		}
	}
	var adminLog []store.LogEntry
	want(t, kees.do("GET", "/api/admin/log", nil, &adminLog), 200)
	if len(adminLog) == 0 || adminLog[0].Action != "plein-update" {
		t.Fatalf("admin log = %+v", adminLog)
	}

	// A pending proposal is private to the proposer and admins.
	st.DB.Exec(`UPDATE accounts SET probation_off = unixepoch()`)
	var prop pleinRes
	want(t, piet.do("POST", "/api/pleinen/propose", map[string]any{"title": "Drumers", "kind": "instrument", "audience": "muzikanten"}, &prop), 201)
	out = edited{}
	if code := piet.do("PUT", "/api/pleinen/"+itoa(prop.ID), map[string]any{"audience": "iedereen"}, nil); code != 400 {
		t.Fatalf("proposal for everyone = %d, want 400", code)
	}
	want(t, piet.do("PUT", "/api/pleinen/"+itoa(prop.ID), map[string]any{"title": "Drummers", "about": "Stokken en vellen", "kind": "onderwerp"}, &out), 200)
	if out.Title != "Drummers" || out.About != "Stokken en vellen" || out.Audience != "muzikanten" || out.State != "voorgesteld" {
		t.Fatalf("proposal edit = %+v", out)
	}
	if code := sanne.do("PUT", "/api/pleinen/"+itoa(prop.ID), map[string]any{"title": "x"}, nil); code != 404 {
		t.Fatalf("another band edits a proposal = %d, want 404", code)
	}
	want(t, kees.do("POST", "/api/admin/pleinen/"+itoa(prop.ID), map[string]any{"approve": false, "note": "dubbel"}, nil), 200)
	if code := piet.do("PUT", "/api/pleinen/"+itoa(prop.ID), map[string]any{"title": "Toch"}, nil); code != 404 {
		t.Fatalf("edit a rejected proposal = %d, want 404", code)
	}
}

// Quiet hours: a reply in a plein during someone's quiet hours is held and
// delivered once they end.
func TestPleinQuietHours(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	w1, _ := st.CreateWorkspace(ctx, "Een")
	w2, _ := st.CreateWorkspace(ctx, "Twee")
	a := joined(t, ts, st, w1, "Anna")
	b := joined(t, ts, st, w2, "Bas")
	makeAdmin(t, st, a)
	p := seedPlein(t, a, "Algemeen", "onderwerp", "", "muzikanten")
	_, m1, _ := pleinPost(t, b, p.Conv, map[string]any{"text": "Vraagje"})
	// Bas: quiet all day long (from 0 to 23 in his zone covers nearly every hour).
	if err := st.PutPleinPrefs(ctx, accountOf(t, b), store.PleinPrefs{Quiet: true, From: 0, To: 23, TZ: 0}); err != nil {
		t.Fatal(err)
	}
	st.DB.Exec(`UPDATE plein_prefs SET quiet_from = (CAST(strftime('%H','now') AS INTEGER) + 23) % 24, quiet_to = (CAST(strftime('%H','now') AS INTEGER) + 1) % 24`)
	pleinPost(t, a, p.Conv, map[string]any{"text": "Antwoord", "parent": m1.ID})
	var ns []store.Notice
	want(t, b.do("GET", "/api/notices", nil, &ns), 200)
	if len(ns) != 0 {
		t.Fatalf("quiet hours: notices = %+v", ns)
	}
	var held int
	st.DB.QueryRow(`SELECT count(*) FROM plein_held`).Scan(&held)
	if held != 1 {
		t.Fatalf("held = %d", held)
	}
	st.DB.Exec(`UPDATE plein_held SET release_at = 0`)
	want(t, b.do("GET", "/api/notices", nil, &ns), 200)
	if len(ns) != 1 || ns[0].Kind != "reply" {
		t.Fatalf("after quiet hours: notices = %+v", ns)
	}
}

// The Scene is the account's: someone who is aanhang in band A but lid in
// band B is a musician everywhere, also with band A's tab open (pleinen,
// Prikbord and Muzikanten; /api/me musician). Without either a lid seat or
// the card on, band A's tab refuses them.
func TestMusicianAccountWide(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	a, _ := st.CreateWorkspace(ctx, "De Wolven")
	b, _ := st.CreateWorkspace(ctx, "Koperkapel")
	kees := joined(t, ts, st, b, "Kees") // admin, seeds a plein
	makeAdmin(t, st, kees)
	seedPlein(t, kees, "Gear", "onderwerp", "", "")
	femke := joined(t, ts, st, a, "Femke")
	if code := joinWith(t, femke, st, b, "Femke"); code != 200 {
		t.Fatalf("second band join = %d", code)
	}
	sa, sb := "/api/b/"+slugOf(t, st, a), "/api/b/"+slugOf(t, st, b)
	acct := func() int64 {
		var id int64
		st.DB.QueryRow(`SELECT account_id FROM members WHERE workspace_id = ? AND display_name = 'Femke'`, a).Scan(&id)
		return id
	}()
	setTier := func(ws int64, tier string) {
		if _, err := st.DB.Exec(`UPDATE members SET tier = ? WHERE workspace_id = ? AND account_id = ?`, tier, ws, acct); err != nil {
			t.Fatal(err)
		}
	}
	setTier(a, store.TierAanhang) // aanhang in band A, lid in band B
	scene := func(want int) {
		t.Helper()
		for _, p := range []string{"/prikbord", "/muzikanten", "/pleinen"} {
			if code := femke.do("GET", sa+p, nil, nil); code != want {
				t.Fatalf("band A's tab %s = %d, want %d", p, code, want)
			}
		}
	}
	scene(200)
	var out struct{ Pleinen []pleinRes }
	want(t, femke.do("GET", sa+"/pleinen", nil, &out), 200)
	if len(out.Pleinen) != 2 {
		t.Fatalf("pleinen from band A's tab = %+v", out.Pleinen)
	}
	var me struct {
		Tier     string
		Musician bool
	}
	want(t, femke.do("GET", sa+"/me", nil, &me), 200)
	if me.Tier != store.TierAanhang || !me.Musician {
		t.Fatalf("me in band A = %+v, want aanhang and musician", me)
	}
	want(t, femke.do("GET", sb+"/prikbord", nil, nil), 200)
	// Her other membership qualifies her without advertising either band.
	st.DB.Exec(`UPDATE accounts SET probation_off=unixepoch() WHERE id=?`, acct)
	var proposal orphanRes
	want(t, femke.do("POST", sa+"/pleinen/propose", map[string]any{"title": "Toetsen", "kind": "instrument"}, &proposal), 201)
	if len(proposal.Moderators) != 1 || proposal.Moderators[0].Name != "Femke" || proposal.Moderators[0].Band != "" {
		t.Fatalf("personal proposal = %+v", proposal.Moderators)
	}
	// Aanhang in both bands, no card: not a musician anywhere.
	setTier(b, store.TierAanhang)
	if code := femke.do("GET", sa+"/prikbord", nil, nil); code != 403 {
		t.Fatalf("aanhang everywhere, prikbord = %d", code)
	}
	if code := femke.do("GET", sa+"/muzikanten", nil, nil); code != 403 {
		t.Fatalf("aanhang everywhere, muzikanten = %d", code)
	}
	want(t, femke.do("GET", sa+"/pleinen", nil, &out), 200)
	if len(out.Pleinen) != 0 {
		t.Fatalf("aanhang everywhere sees pleinen = %+v", out.Pleinen)
	}
	me.Musician = false // the field is left out when false
	want(t, femke.do("GET", sa+"/me", nil, &me), 200)
	if me.Musician {
		t.Fatal("aanhang everywhere: musician = true")
	}
}

func TestCafeArchiveAndMute(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Saturnus")
	admin := joined(t, ts, st, ws, "Mira")
	reader := joined(t, ts, st, ws, "Sam")
	makeAdmin(t, st, admin)
	c := listPleinen(t, reader)[0]
	if c.Title != "Café" || !c.Joined {
		t.Fatal(c)
	}
	var updated store.Plein
	for _, on := range []bool{false, true} {
		want(t, reader.do("POST", "/api/pleinen/"+itoa(c.ID)+"/join", map[string]bool{"on": on}, &updated), 200)
		if !updated.Joined || updated.Muted == on {
			t.Fatal(updated)
		}
		updated = store.Plein{}
	}
	want(t, admin.do("POST", "/api/admin/pleinen", map[string]string{"title": "Stad", "kind": "regio", "region": "utrecht"}, nil), 400)
	old := seedPlein(t, admin, "Stad", "onderwerp", "", "muzikanten")
	if _, err := st.DB.Exec("UPDATE pleinen SET kind='regio',region='Utrecht' WHERE id=?", old.ID); err != nil {
		t.Fatal(err)
	}
	if code, _, _ := pleinPost(t, reader, old.Conv, map[string]any{"text": "Oude chat"}); code != 201 {
		t.Fatal(code)
	}
	path := "/api/admin/pleinen/" + itoa(old.ID) + "/archive"
	if code := reader.do("POST", path, nil, nil); code < 400 {
		t.Fatal("unprivileged transfer")
	}
	want(t, admin.do("POST", path, nil, nil), 200)
	if len(listPleinen(t, reader)) != 1 {
		t.Fatal("old entry still present")
	}
	var res struct{ Topics []store.Topic }
	want(t, reader.do("GET", "/api/pleinen/"+itoa(c.ID)+"/topics", nil, &res), 200)
	if len(res.Topics) != 3 || !res.Topics[0].Pinned || !res.Topics[1].Pinned || res.Topics[2].ID != old.Conv || !res.Topics[2].Locked || res.Topics[2].Region != "utrecht" {
		t.Fatal(res)
	}
	if code, _, _ := pleinPost(t, reader, old.Conv, map[string]any{"text": "Nieuw"}); code < 400 {
		t.Fatal("archive writable")
	}
	if code := admin.do("POST", path, nil, nil); code < 400 {
		t.Fatal("duplicate transfer")
	}
}

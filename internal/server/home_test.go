package server

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// A home without a band (tiers.go homeRoutes, store/home.go), leaving as
// aanhang or withdrawing a wait (POST /api/band/leave), and Aanhang worden
// from the public band page (fanrequests.go).

// Sanne's only band ends for her (Overdracht: oud-lid). She keeps her
// Muzikantkaart, Gesprekken, the Prikbord as herself and the invallerlijst;
// nothing of the band opens. Aanhang get the same home; someone only
// waiting gets none of it.
func TestHomeWithoutBand(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "Wolven")
	kraaien, _ := st.CreateWorkspace(ctx, "Kraaien")
	a := joined(t, ts, st, wolven, "Anna")
	s := joined(t, ts, st, wolven, "Sanne")
	fan := joined(t, ts, st, wolven, "Fan")
	k := joined(t, ts, st, kraaien, "Kees")
	setTierDB(t, st, fan, store.TierAanhang)
	trusted(t, st, a, s, fan, k)
	ws, ks := slugOf(t, st, wolven), slugOf(t, st, kraaien)
	aged(t, st, kraaien)

	// While she plays: her card names the band, and Kees gets in touch.
	want(t, s.do("PUT", "/api/me/muzikantkaart", map[string]any{"on": true, "name": "Sanne", "instruments": []string{"bas"}, "region": "utrecht", "bands": []int64{wolven}}, nil), 200)
	listBand(t, s, ws)
	want(t, s.do("PUT", "/api/me/privacy", map[string]bool{"findable": true}, nil), 200)
	var sent store.Contact
	want(t, k.do("POST", "/api/b/"+ks+"/contact", map[string]any{"to": meIn(t, s, "").ID, "text": "Hoi Sanne, zin om eens te jammen?"}, &sent), 201)
	var p pairRes
	want(t, s.do("POST", "/api/contact/"+itoa(sent.ID), map[string]string{"action": "accept"}, &p), 200)
	conv := p.Conv
	var chans []store.Conv
	want(t, a.do("GET", "/api/convs?kind=channel", nil, &chans), 200)
	algemeen := chans[0].ID

	// Overdracht: Sanne becomes oud-lid of her only band.
	var d depDoc
	want(t, s.do("POST", "/api/departures", map[string]any{}, &d), 200)
	want(t, a.do("POST", "/api/departures/"+itoa(d.ID)+"/finish", map[string]any{"afscheid": false}, nil), 200)
	if tier := meTier(t, s); tier != store.TierOudLid {
		t.Fatalf("Sanne = %s", tier)
	}

	// Her card: read and edit; it no longer names a band she left.
	var card struct {
		Card  store.MusicianCard
		Bands []store.CardBand
	}
	want(t, s.do("GET", "/api/me/muzikantkaart", nil, &card), 200)
	if !card.Card.On || len(card.Bands) != 0 {
		t.Fatalf("card = %+v", card)
	}
	want(t, s.do("PUT", "/api/me/muzikantkaart", map[string]any{"on": true, "name": "Sanne", "instruments": []string{"bas", "zang"}, "region": "utrecht", "availability": "doordeweeks"}, nil), 200)
	var cards []store.PublicCard
	want(t, k.do("GET", "/api/muzikanten", nil, &cards), 200)
	if len(cards) != 1 || cards[0].Availability != "doordeweeks" || len(cards[0].Bands) != 0 {
		t.Fatalf("Kees sees %+v", cards)
	}
	want(t, s.do("GET", "/api/muzikanten", nil, nil), 200)

	// Gesprekken: the list, reading and writing her 1-on-1.
	gs := gesprekken(t, s, "")
	if len(gs) != 1 || gs[0].ID != conv {
		t.Fatalf("gesprekken = %+v", gs)
	}
	want(t, s.do("GET", "/api/convs/"+itoa(conv)+"/messages", nil, nil), 200)
	var msg store.Message
	want(t, s.do("POST", "/api/convs/"+itoa(conv)+"/messages", map[string]any{"text": "Ja, graag! Ik heb nu tijd."}, &msg), 201)
	want(t, s.do("PUT", "/api/messages/"+itoa(msg.ID), map[string]any{"text": "Ja, graag!"}, nil), 200)
	// … but not the band's talk.
	want(t, s.do("GET", "/api/convs/"+itoa(algemeen), nil, nil), 403)
	want(t, s.do("GET", "/api/convs/"+itoa(algemeen)+"/messages", nil, nil), 403)
	want(t, s.do("POST", "/api/convs/"+itoa(algemeen)+"/messages", map[string]any{"text": "nog steeds hier"}, nil), 403)
	want(t, s.do("GET", "/api/convs", nil, nil), 403)
	want(t, s.do("GET", "/api/songs", nil, nil), 403)
	want(t, s.do("GET", "/api/notices", nil, nil), 403)
	want(t, s.do("POST", "/api/gesprekken/"+itoa(conv)+"/bands", nil, nil), 403)

	// The Prikbord as herself: a person post yes, a band post or Interesse no.
	b := board(t, s, "")
	if !b.Can["person"].OK || !b.Can["react"].OK || b.Can["band"].Code != "band" || b.Can["interest"].Code != "band" {
		t.Fatalf("can = %+v", b.Can)
	}
	var mine store.Post
	want(t, s.do("POST", "/api/prikbord", beschikbaar("basgitaar"), &mine), 201)
	if mine.Band != 0 {
		t.Fatalf("person post = %+v", mine)
	}
	var refused map[string]any
	want(t, s.do("POST", "/api/prikbord", gezocht("drums"), &refused), 403)
	if refused["code"] != "band" {
		t.Fatalf("band post = %v", refused)
	}
	var g store.Post
	want(t, k.do("POST", "/api/prikbord", gezocht("drums"), &g), 201)
	want(t, s.do("POST", "/api/prikbord/"+itoa(g.ID)+"/react", map[string]string{"text": "Ik speel ook wat drums."}, nil), 201)
	want(t, s.do("POST", "/api/prikbord/"+itoa(g.ID)+"/interest", map[string]any{}, nil), 403)
	var minePosts []store.Post
	want(t, s.do("GET", "/api/prikbord/mine", nil, &minePosts), 200)
	if len(minePosts) != 1 || minePosts[0].ID != mine.ID {
		t.Fatalf("mine = %+v (never the old band's posts)", minePosts)
	}
	// Kees's band sees her reaction under her name alone (no former band).
	var post struct{ Reactions []store.PostReaction }
	want(t, k.do("GET", "/api/prikbord/"+itoa(g.ID), nil, &post), 200)
	if len(post.Reactions) != 1 || post.Reactions[0].Who != "Sanne" {
		t.Fatalf("reactions = %+v", post.Reactions)
	}
	// The invallerlijst: switch on, read the questions.
	var opt struct{ Can prikCan }
	want(t, s.do("GET", "/api/me/invaller", nil, &opt), 200)
	if !opt.Can.OK {
		t.Fatalf("invaller can = %+v", opt.Can)
	}
	want(t, s.do("PUT", "/api/me/invaller", map[string]any{"instruments": []string{"basgitaar"}, "region": "utrecht"}, nil), 200)
	want(t, s.do("GET", "/api/invaller/vragen", nil, nil), 200)
	// … and a band that asks finds her (as herself, no band named).
	var ev struct{ ID int64 }
	want(t, k.do("POST", "/api/planner/events", map[string]any{"day": time.Now().AddDate(0, 0, 9).Format("2006-01-02"), "part": "avond", "kind": "optreden", "state": "bevestigd", "place": "Café"}, &ev), 201)
	want(t, k.do("POST", "/api/planner/events/"+itoa(ev.ID)+"/invaller", map[string]any{"instruments": []string{"basgitaar"}, "region": "utrecht"}, nil), 201)
	var qs []struct{ ID int64 }
	want(t, s.do("GET", "/api/invaller/vragen", nil, &qs), 200)
	if len(qs) != 1 {
		t.Fatalf("questions = %+v", qs)
	}

	// Aanhang: the same home, but the Prikbord, Muzikanten and the band
	// directory are for musicians (UX §4n, tiers.go musicianRoutes): refused
	// until her Muzikantkaart is on. The card editor stays open.
	want(t, fan.do("GET", "/api/me/muzikantkaart", nil, nil), 200)
	want(t, fan.do("GET", "/api/gesprekken", nil, nil), 200)
	for _, p := range []string{"/api/prikbord", "/api/prikbord/mine", "/api/prikbord-searches", "/api/muzikanten", "/api/directory"} {
		want(t, fan.do("GET", p, nil, nil), 403)
	}
	want(t, fan.do("POST", "/api/prikbord", map[string]any{"kind": "beschikbaar"}, nil), 403)
	want(t, fan.do("PUT", "/api/me/muzikantkaart", map[string]any{"on": true, "name": "Fan", "instruments": []string{"zang"}, "region": "utrecht"}, nil), 200)
	want(t, fan.do("GET", "/api/muzikanten", nil, nil), 200)
	want(t, fan.do("GET", "/api/directory", nil, nil), 403) // the band directory stays for lids and invallers
	if fb := board(t, fan, ""); fb.Can["band"].Code != "band" {
		t.Fatalf("aanhang can = %+v", fb.Can)
	}
	want(t, fan.do("POST", "/api/prikbord", gezocht("drums"), nil), 403)
	want(t, fan.do("GET", "/api/songs", nil, nil), 403)
}

func meTier(t *testing.T, c *client) string {
	t.Helper()
	var me struct{ Tier string }
	want(t, c.do("GET", "/api/me", nil, &me), 200)
	return me.Tier
}

// publicSlug switches band ws's public page on and returns its slug.
func publicSlug(t *testing.T, lid *client) string {
	t.Helper()
	var saved store.BandPage
	want(t, lid.do("PUT", "/api/band/page", map[string]any{"public": map[string]any{"on": true}}, &saved), 200)
	if saved.Public.Slug == "" {
		t.Fatal("no public slug")
	}
	return saved.Public.Slug
}

type fanForm struct {
	Open      bool
	Band      string
	Challenge string
	Bits      int
	Name      string
	Member    string
}

// Aanhang worden: a stranger asks on the public band page, waits, can
// withdraw; a lid approves or rejects. Signed in, the account gets the
// band. Guards: proof of work, per client, per band, no enumeration.
func TestAanhangWorden(t *testing.T) {
	opt, skip := skipClock()
	ts, st := setupWith(t, opt)
	ctx := context.Background()
	st.SetNumber(ctx, store.CLI, "pow_bits", 10)
	wolven, _ := st.CreateWorkspace(ctx, "Wolven")
	kraaien, _ := st.CreateWorkspace(ctx, "Kraaien")
	a := joined(t, ts, st, wolven, "Anna")
	b := joined(t, ts, st, wolven, "Bas")
	k := joined(t, ts, st, kraaien, "Kees")
	slug := publicSlug(t, a)
	form := func(c *client, band string) (int, fanForm) {
		var f fanForm
		code := c.do("GET", "/api/fan-requests/form?band="+band, nil, &f)
		return code, f
	}
	send := func(c *client, band string, f fanForm, name, note string, out any) int {
		return c.do("POST", "/api/fan-requests", map[string]any{"band": band, "challenge": f.Challenge, "nonce": solve(f.Challenge, f.Bits), "name": name, "note": note, "age16": true}, out)
	}

	// No enumeration: unknown and non-public bands answer the same 404.
	pub := newClient(t, ts.URL)
	if code, _ := form(pub, "bestaat-niet"); code != 404 {
		t.Fatalf("unknown band form = %d", code)
	}
	if code, _ := form(pub, slugOf(t, st, kraaien)); code != 404 {
		t.Fatalf("band without a public page = %d", code)
	}
	code, f := form(pub, slug)
	if code != 200 || !f.Open || f.Band != "Wolven" || f.Challenge == "" {
		t.Fatalf("form = %d %+v", code, f)
	}
	// The proof of work and the minimum time.
	want(t, pub.do("POST", "/api/fan-requests", map[string]string{"band": slug, "challenge": f.Challenge, "nonce": "1", "name": "Lotte"}, nil), 400)
	skip(5 * time.Second)

	// A stranger asks: a new account, signed in here, waiting.
	var me struct{ Tier string }
	want(t, send(pub, slug, f, "Lotte", "Ik kom naar elk optreden in De Vorst.", &me), 200)
	if me.Tier != store.TierWacht || meTier(t, pub) != store.TierWacht {
		t.Fatalf("Lotte = %+v", me)
	}
	want(t, pub.do("GET", "/api/convs", nil, nil), 403)
	want(t, pub.do("GET", "/api/me/muzikantkaart", nil, nil), 403) // no home while only waiting
	want(t, pub.do("GET", "/api/prikbord", nil, nil), 403)
	// A used challenge is refused.
	want(t, send(pub, slug, f, "Lotte", "", nil), 400)

	// The lids see it with the note, and the bell says so.
	var qs []store.TierRequest
	want(t, a.do("GET", "/api/approvals", nil, &qs), 200)
	if len(qs) != 1 || qs[0].Via != "page" || qs[0].Tier != store.TierAanhang || !qs[0].Joining || !qs[0].CanDecide || !strings.Contains(qs[0].Note, "De Vorst") {
		t.Fatalf("approvals = %+v", qs)
	}
	var ns []store.Notice
	want(t, b.do("GET", "/api/notices", nil, &ns), 200)
	if len(ns) != 1 || ns[0].Kind != "approval" || ns[0].Tier != store.TierAanhang {
		t.Fatalf("notices = %+v", ns)
	}
	// Bas approves: Lotte is aanhang.
	want(t, b.do("POST", "/api/approvals/"+itoa(qs[0].ID), map[string]bool{"approve": true}, nil), 204)
	if tier := meTier(t, pub); tier != store.TierAanhang {
		t.Fatalf("approved Lotte = %s", tier)
	}

	// Kees, signed in elsewhere, asks too; his own band stays his.
	code, f = form(k, slug)
	if code != 200 || f.Name != "Kees" || f.Member != "" {
		t.Fatalf("Kees's form = %d %+v", code, f)
	}
	skip(5 * time.Second)
	want(t, send(k, slug, f, "Kees", "", nil), 200)
	if tier := meIn(t, k, ""); tier.ID == 0 {
		t.Fatal("Kees lost his session")
	}
	want(t, a.do("GET", "/api/approvals", nil, &qs), 200)
	want(t, a.do("POST", "/api/approvals/"+itoa(qs[0].ID), map[string]bool{"approve": false}, nil), 204)
	want(t, k.do("GET", "/api/b/"+slugOf(t, st, kraaien)+"/me", nil, nil), 200)
	want(t, k.do("GET", "/api/b/"+slugOf(t, st, wolven)+"/me", nil, nil), 404)

	// An existing member cannot ask; the form says they are in.
	_, f = form(a, slug)
	if f.Member != store.TierLid {
		t.Fatalf("Anna's form = %+v", f)
	}
	// Per client: the fourth accepted request today is refused (Lotte,
	// Kees, then this one for an unknown band after the work: 404).
	_, f = form(newClient(t, ts.URL), slug)
	skip(5 * time.Second)
	want(t, send(newClient(t, ts.URL), "bestaat-niet", f, "X", "", nil), 404)
	_, f = form(newClient(t, ts.URL), slug)
	skip(5 * time.Second)
	want(t, send(newClient(t, ts.URL), slug, f, "Y", "", nil), 429)

	// Per band: at most FanOpenMax wait at a time.
	for i := 0; i < store.FanOpenMax; i++ {
		if _, _, err := st.RequestAanhang(ctx, wolven, "Fan", "", 0, true); err != nil {
			t.Fatalf("request %d: %v", i, err)
		}
	}
	if _, _, err := st.RequestAanhang(ctx, wolven, "Nog een", "", 0, true); err != store.ErrFanQueueFull {
		t.Fatalf("over the cap = %v", err)
	}
}

// Niet meer volgen and Verzoek intrekken: only for oneself, only for aanhang
// and waiting members; the account's other bands stay.
func TestLeaveBand(t *testing.T) {
	opt, skip := skipClock()
	ts, st := setupWith(t, opt)
	ctx := context.Background()
	st.SetNumber(ctx, store.CLI, "pow_bits", 10)
	wolven, _ := st.CreateWorkspace(ctx, "Wolven")
	kraaien, _ := st.CreateWorkspace(ctx, "Kraaien")
	a := joined(t, ts, st, wolven, "Anna")
	inv := joined(t, ts, st, wolven, "Inge")
	fan := joined(t, ts, st, wolven, "Fan")
	only := joined(t, ts, st, wolven, "Joris")
	setTierDB(t, st, inv, store.TierInvaller)
	setTierDB(t, st, fan, store.TierAanhang)
	setTierDB(t, st, only, store.TierAanhang)
	want(t, joinWith(t, fan, st, kraaien, "Fan"), 200)
	ws, ks := slugOf(t, st, wolven), slugOf(t, st, kraaien)

	// Lid and invaller leave through Overdracht.
	want(t, a.do("POST", "/api/band/leave", nil, nil), 409)
	want(t, inv.do("POST", "/api/band/leave", nil, nil), 409)

	// Aanhang with another band: out of this one only.
	var out struct {
		Bandless bool `json:"bandless"`
	}
	want(t, fan.do("POST", "/api/b/"+ws+"/band/leave", nil, &out), 200)
	if out.Bandless {
		t.Fatal("bandless with a band left")
	}
	want(t, fan.do("GET", "/api/b/"+ws+"/me", nil, nil), 404)
	want(t, fan.do("GET", "/api/b/"+ks+"/me", nil, nil), 200)
	// Aanhang with no other band: out, still signed in: Ik (account,
	// settings, export, delete), their own Gesprekken (with the bell), and,
	// let in once, the whole home (ownership step 4); nothing of a band.
	want(t, only.do("POST", "/api/band/leave", nil, &out), 200)
	if !out.Bandless {
		t.Fatal("no band left, but not bandless")
	}
	var me struct {
		ID, Account int64
		Name, Tier  string
		Bands       []store.Band
	}
	want(t, only.do("GET", "/api/me", nil, &me), 200)
	if me.Tier != store.TierNone || me.ID != 0 || me.Name != "Joris" || len(me.Bands) != 0 {
		t.Fatalf("bandless me = %+v", me)
	}
	for _, p := range []string{"/api/account", "/api/me/settings", "/api/bands", "/api/account/export", "/api/account/delete", "/api/gesprekken", "/api/notices"} {
		want(t, only.do("GET", p, nil, nil), 200)
	}
	for _, p := range []string{"/api/songs", "/api/members", "/api/b/" + ws + "/songs", "/api/convs?kind=channel"} {
		want(t, only.do("GET", p, nil, nil), 403)
	}
	for _, p := range []string{"/api/prikbord", "/api/muzikanten", "/api/me/muzikantkaart", "/api/pleinen"} {
		want(t, only.do("GET", p, nil, nil), 200)
	}
	want(t, only.do("POST", "/api/band/leave", nil, nil), 403)
	// Herstelcode maken and the Instellingen switches work on the account alone.
	var draft struct{ Phrase string }
	want(t, only.do("POST", "/api/account/preview", map[string]string{"lang": "nl"}, &draft), 200)
	want(t, only.do("POST", "/api/account/activate", map[string]string{"phrase": draft.Phrase}, nil), 204)
	var acc store.Account
	want(t, only.do("GET", "/api/account", nil, &acc), 200)
	if !acc.Recovery {
		t.Fatal("no recovery code after activating it in no band")
	}
	for _, p := range []string{"/api/mail", "/api/push", "/api/spotify", "/api/me/momenten"} {
		if code := only.do("GET", p, nil, nil); code == 403 {
			t.Fatalf("%s refused in no band", p)
		}
	}
	want(t, only.do("POST", "/api/account/link-code", nil, nil), 200)
	// An invite brings the same account back into a band.
	want(t, joinWith(t, only, st, kraaien, "Joris"), 200)
	var back struct {
		Account int64
		Tier    string
	}
	want(t, only.do("GET", "/api/b/"+ks+"/me", nil, &back), 200)
	if back.Account != me.Account || back.Tier == store.TierNone {
		t.Fatalf("back in a band: %+v (was account %d)", back, me.Account)
	}
	// The lid's member list lost both.
	var ms []store.Member
	want(t, a.do("GET", "/api/members", nil, &ms), 200)
	if len(ms) != 2 { // Anna and Inge
		t.Fatalf("members = %+v", ms)
	}

	// A waiting member withdraws: the lid's approval and notice go.
	slug := publicSlug(t, a)
	w := newClient(t, ts.URL)
	var f fanForm
	want(t, w.do("GET", "/api/fan-requests/form?band="+slug, nil, &f), 200)
	skip(5 * time.Second)
	// Signed out, a new account needs "Ik ben 16 of ouder" (U12).
	want(t, w.do("POST", "/api/fan-requests", map[string]any{"band": slug, "challenge": f.Challenge, "nonce": solve(f.Challenge, f.Bits), "name": "Lotte"}, nil), 400)
	want(t, w.do("POST", "/api/fan-requests", map[string]any{"band": slug, "challenge": f.Challenge, "nonce": solve(f.Challenge, f.Bits), "name": "Lotte", "age16": true}, nil), 200)
	var qs []store.TierRequest
	want(t, a.do("GET", "/api/approvals", nil, &qs), 200)
	if len(qs) != 1 {
		t.Fatalf("approvals = %+v", qs)
	}
	want(t, w.do("POST", "/api/band/leave", nil, &out), 200)
	if !out.Bandless {
		t.Fatal("a withdrawn newcomer has a band")
	}
	want(t, w.do("GET", "/api/me", nil, &me), 200)
	if me.Tier != store.TierNone || me.Name != "Lotte" {
		t.Fatalf("withdrawn newcomer me = %+v", me)
	}
	want(t, a.do("GET", "/api/approvals", nil, &qs), 200)
	var ns []store.Notice
	want(t, a.do("GET", "/api/notices", nil, &ns), 200)
	if len(qs) != 0 || len(ns) != 0 {
		t.Fatalf("after withdrawing: approvals %+v notices %+v", qs, ns)
	}
}

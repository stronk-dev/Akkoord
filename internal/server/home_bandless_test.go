package server

import (
	"context"
	"net/http"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The whole home in no band at all (ownership step 4, U32 choice 3; tiers.go
// homeRoutes and the bandless branch of auth): anyone ever let in keeps the
// Muzikantkaart, the Prikbord, the invallerlijst, Gesprekken with reactions,
// contact requests from their card, the pleinen open to everyone and a live
// stream of their own; someone who only ever waited keeps none of it, and
// nothing of a band opens for either.

// endMembership ends c's membership of their band without signing out, as a
// band closed for good or a last membership ended leaves the account.
func endMembership(t *testing.T, st *store.Store, c *client) {
	t.Helper()
	if _, err := st.DB.Exec(`UPDATE members SET removed_at = unixepoch() WHERE id = ?`, memberID(t, c)); err != nil {
		t.Fatal(err)
	}
}

// neverLetIn: c's account never got past waiting (joined() makes a lid first).
func neverLetIn(t *testing.T, st *store.Store, c *client) {
	t.Helper()
	if _, err := st.DB.Exec(`UPDATE accounts SET let_in_at = NULL WHERE id = (SELECT account_id FROM members WHERE id = ?)`, memberID(t, c)); err != nil {
		t.Fatal(err)
	}
}

func TestHomeInNoBand(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "Wolven")
	kraaien, _ := st.CreateWorkspace(ctx, "Kraaien")
	a := joined(t, ts, st, wolven, "Anna")
	v := joined(t, ts, st, wolven, "Vera")
	k := joined(t, ts, st, kraaien, "Kees")
	admin := joined(t, ts, st, kraaien, "Noor")
	makeAdmin(t, st, admin)
	setTierDB(t, st, v, store.TierInvaller)
	trusted(t, st, a, v, k, admin)
	aged(t, st, kraaien)
	var chans []store.Conv
	want(t, a.do("GET", "/api/convs?kind=channel", nil, &chans), 200)
	algemeen := chans[0].ID
	utrecht := seedPlein(t, admin, "Utrecht", "onderwerp", "", "muzikanten")
	gear := seedPlein(t, admin, "Gear", "onderwerp", "", "muzikanten")

	// While she stands in: her card and the invallerlijst.
	want(t, v.do("PUT", "/api/me/muzikantkaart", map[string]any{"on": true, "name": "Vera", "instruments": []string{"bas"}, "region": "utrecht"}, nil), 200)
	want(t, v.do("PUT", "/api/me/invaller", map[string]any{"instruments": []string{"basgitaar"}, "region": "utrecht"}, nil), 200)

	// Her last membership ends: in no band, still signed in, with a home.
	endMembership(t, st, v)
	var me struct {
		ID   int64
		Name string
		Tier string
		Home bool
	}
	want(t, v.do("GET", "/api/me", nil, &me), 200)
	if me.Tier != store.TierNone || me.ID != 0 || !me.Home || me.Name != "Vera" {
		t.Fatalf("bandless me = %+v", me)
	}

	// Nothing of the band opens.
	for _, p := range []string{"/api/songs", "/api/members", "/api/convs", "/api/planner", "/api/recordings", "/api/convs/" + itoa(algemeen), "/api/convs/" + itoa(algemeen) + "/messages"} {
		want(t, v.do("GET", p, nil, nil), 403)
	}
	want(t, v.do("POST", "/api/convs/"+itoa(algemeen)+"/messages", map[string]any{"text": "nog hier"}, nil), 403)
	want(t, v.do("POST", "/api/prikbord", gezocht("drums"), nil), 403) // a band post: as herself only

	// Her card: read, edit, and on for others without a band.
	var card struct {
		Card  store.MusicianCard
		Bands []store.CardBand
	}
	want(t, v.do("GET", "/api/me/muzikantkaart", nil, &card), 200)
	if !card.Card.On || len(card.Bands) != 0 {
		t.Fatalf("card = %+v", card)
	}
	want(t, v.do("PUT", "/api/me/muzikantkaart", map[string]any{"on": true, "name": "Vera", "instruments": []string{"bas"}, "region": "utrecht", "availability": "weekends"}, nil), 200)
	// Nummers die ik ken under the card is hers too.
	want(t, v.do("POST", "/api/me/repertoire", map[string]any{"songs": []map[string]string{{"title": "Zomerregen", "artist": "De Kraaien"}}}, nil), 200)
	want(t, v.do("GET", "/api/me/repertoire", nil, nil), 200)
	var cards []store.PublicCard
	want(t, k.do("GET", "/api/muzikanten", nil, &cards), 200)
	if len(cards) != 1 || cards[0].Availability != "weekends" || len(cards[0].Bands) != 0 {
		t.Fatalf("Kees sees %+v", cards)
	}
	veraCard := cards[0].ID
	want(t, v.do("GET", "/api/muzikanten", nil, nil), 200)
	want(t, v.do("GET", "/api/muzikanten/"+itoa(veraCard), nil, nil), 200)

	// The Prikbord as herself; a band accepts her reaction into a Gesprek.
	b := board(t, v, "")
	if !b.Can["person"].OK || !b.Can["react"].OK || b.Can["band"].Code != "band" {
		t.Fatalf("can = %+v", b.Can)
	}
	var mine store.Post
	want(t, v.do("POST", "/api/prikbord", beschikbaar("basgitaar"), &mine), 201)
	if mine.Band != 0 {
		t.Fatalf("person post = %+v", mine)
	}
	var g store.Post
	want(t, k.do("POST", "/api/prikbord", gezocht("basgitaar"), &g), 201)
	want(t, v.do("POST", "/api/prikbord/"+itoa(g.ID)+"/react", map[string]string{"text": "Ik speel bas, zin in een proefrepetitie."}, nil), 201)
	var post struct{ Reactions []store.PostReaction }
	want(t, k.do("GET", "/api/prikbord/"+itoa(g.ID), nil, &post), 200)
	if len(post.Reactions) != 1 || post.Reactions[0].Who != "Vera" {
		t.Fatalf("reactions = %+v", post.Reactions)
	}
	var pr pairRes
	want(t, k.do("POST", "/api/prikbord/"+itoa(g.ID)+"/reactions/"+itoa(post.Reactions[0].ID), map[string]string{"action": "accept"}, &pr), 200)
	if pr.Conv == 0 || pr.Mode != store.PairOnly {
		t.Fatalf("accepted reaction = %+v", pr)
	}

	// The invallerlijst: a band asks her, she answers, the lid picks her.
	var ev struct{ ID int64 }
	want(t, k.do("POST", "/api/planner/events", map[string]any{"day": time.Now().AddDate(0, 0, 9).Format("2006-01-02"), "part": "avond", "kind": "optreden", "state": "bevestigd", "place": "Café"}, &ev), 201)
	want(t, k.do("POST", "/api/planner/events/"+itoa(ev.ID)+"/invaller", map[string]any{"instruments": []string{"basgitaar"}, "region": "utrecht"}, nil), 201)
	var qs []struct {
		ID int64
		As string
	}
	want(t, v.do("GET", "/api/invaller/vragen", nil, &qs), 200)
	if len(qs) != 1 || qs[0].As != "Vera" {
		t.Fatalf("questions = %+v", qs)
	}
	want(t, v.do("POST", "/api/invaller/vragen/"+itoa(qs[0].ID), map[string]string{"answer": "kan"}, nil), 200)
	var asked struct{ Requests []store.InvalRequest }
	want(t, k.do("GET", "/api/planner/events/"+itoa(ev.ID)+"/invaller", nil, &asked), 200)
	reqs := asked.Requests
	if len(reqs) != 1 || len(reqs[0].Answers) != 1 || reqs[0].Answers[0].Name != "Vera" {
		t.Fatalf("requests = %+v", reqs)
	}
	var picked pairRes
	want(t, k.do("POST", "/api/invaller/verzoeken/"+itoa(reqs[0].ID)+"/pick", map[string]any{"ask": reqs[0].Answers[0].ID, "text": "Top, je bent erbij!"}, &picked), 200)
	if picked.Conv == 0 || picked.Conv != pr.Conv {
		t.Fatalf("picked = %+v (the same pair as the prikbord: %d)", picked, pr.Conv)
	}

	// Gesprekken: read, write and react from no band; Kees sees "Vera".
	gs := gesprekken(t, v, "")
	if len(gs) != 1 || gs[0].ID != picked.Conv {
		t.Fatalf("gesprekken = %+v", gs)
	}
	var msgs struct{ Messages []store.Message }
	want(t, v.do("GET", "/api/convs/"+itoa(picked.Conv), nil, &msgs), 200)
	if len(msgs.Messages) == 0 {
		t.Fatal("no messages")
	}
	last := msgs.Messages[len(msgs.Messages)-1]
	var reacted store.Message
	want(t, v.do("POST", "/api/messages/"+itoa(last.ID)+"/reactions", map[string]any{"key": "👍", "on": true}, &reacted), 200)
	if len(reacted.Reactions) != 1 || !reacted.Reactions[0].Mine || reacted.Reactions[0].Who[0] != "Vera" {
		t.Fatalf("reaction = %+v", reacted.Reactions)
	}
	var seen store.Message
	want(t, k.do("GET", "/api/messages/"+itoa(last.ID), nil, &seen), 200)
	if len(seen.Reactions) != 1 || seen.Reactions[0].Mine || seen.Reactions[0].Who[0] != "Vera" {
		t.Fatalf("Kees sees reactions %+v", seen.Reactions)
	}
	var undone store.Message
	want(t, v.do("POST", "/api/messages/"+itoa(last.ID)+"/reactions", map[string]any{"key": "👍", "on": false}, &undone), 200)
	if len(undone.Reactions) != 0 {
		t.Fatalf("reaction not taken back: %+v", undone.Reactions)
	}
	var sent store.Message
	want(t, v.do("POST", "/api/convs/"+itoa(picked.Conv)+"/messages", map[string]any{"text": "Ik neem mijn eigen versterker mee."}, &sent), 201)

	// A contact request from her card reaches her in no band.
	want(t, admin.do("POST", "/api/contact", map[string]any{"card": veraCard, "text": "Hoi Vera, zin om eens te spelen?"}, nil), 201)
	var contacts struct{ Incoming []store.Contact }
	want(t, v.do("GET", "/api/contact", nil, &contacts), 200)
	if len(contacts.Incoming) != 1 {
		t.Fatalf("incoming = %+v", contacts)
	}
	var cp pairRes
	want(t, v.do("POST", "/api/contact/"+itoa(contacts.Incoming[0].ID), map[string]string{"action": "accept"}, &cp), 200)
	if cp.Conv == 0 || len(gesprekken(t, v, "")) != 2 {
		t.Fatalf("contact accepted = %+v", cp)
	}

	// A band's Interesse in her Beschikbaar: she answers from no band, as herself.
	want(t, admin.do("POST", "/api/prikbord/"+itoa(mine.ID)+"/interest", map[string]any{}, nil), 201)
	var mv struct{ Interests []store.Interest }
	want(t, v.do("GET", "/api/prikbord/"+itoa(mine.ID), nil, &mv), 200)
	if len(mv.Interests) != 1 {
		t.Fatalf("interests = %+v", mv.Interests)
	}
	var ip pairRes
	want(t, v.do("POST", "/api/prikbord/"+itoa(mine.ID)+"/interest/"+itoa(mv.Interests[0].ID), map[string]any{}, &ip), 200)
	if ip.Conv != cp.Conv {
		t.Fatalf("interest answered = %+v, want the pair with Noor %d", ip, cp.Conv)
	}

	// Pleinen: the forum is for musicians; with her Muzikantkaart on she is
	// one, so every plein, as herself.
	ps := listPleinen(t, v)
	if len(ps) != 3 {
		t.Fatalf("pleinen = %+v", ps)
	}
	if code, m, _ := pleinPost(t, v, utrecht.Conv, map[string]any{"text": "Wie jamt er zaterdag?"}); code != 201 || m.AuthorName != "Vera" || m.Band != "" {
		t.Fatalf("plein post = %d %+v", code, m)
	}
	want(t, v.do("GET", "/api/convs/"+itoa(utrecht.Conv), nil, nil), 200)
	want(t, v.do("GET", "/api/convs/"+itoa(gear.Conv), nil, nil), 200)
	var vme struct{ Musician bool }
	want(t, v.do("GET", "/api/me", nil, &vme), 200)
	if !vme.Musician {
		t.Fatalf("bandless me with the card on: musician = false")
	}
	// Her card off: no longer a musician, no pleinen.
	st.DB.Exec(`UPDATE musician_cards SET shown = 0 WHERE name = 'Vera'`)
	if ps := listPleinen(t, v); len(ps) != 0 {
		t.Fatalf("pleinen with the card off = %+v", ps)
	}
	want(t, v.do("GET", "/api/convs/"+itoa(utrecht.Conv), nil, nil), 404)
	if code, _, _ := pleinPost(t, v, utrecht.Conv, map[string]any{"text": "hoi"}); code != 404 {
		t.Fatalf("plein post with the card off = %d", code)
	}
	st.DB.Exec(`UPDATE musician_cards SET shown = 1 WHERE name = 'Vera'`)
	// A musician without a band proposes in person and becomes moderator
	// on approval. No band or account id is exposed in the public label.
	st.DB.Exec("UPDATE accounts SET probation_off=unixepoch()")
	var minePlein orphanRes
	want(t, v.do("POST", "/api/pleinen/propose", map[string]any{"title": "Baslijnen", "kind": "instrument"}, &minePlein), 201)
	want(t, admin.do("POST", "/api/admin/pleinen/"+itoa(minePlein.ID), map[string]any{"approve": true}, nil), 200)
	own := orphanPlein(t, v, minePlein.ID)
	if !own.Moderator || len(own.Moderators) != 1 || own.Moderators[0].Name != "Vera" || own.Moderators[0].ID >= 0 || own.Moderators[0].Band != "" {
		t.Fatalf("moderator without a band: %+v", own)
	}
	path := "/api/pleinen/" + itoa(own.ID)
	want(t, v.do("PUT", path, map[string]any{"about": "Alles over bas"}, nil), 200)
	ids := []int64{own.Moderators[0].ID}
	for _, name := range []string{"Elif", "Jip", "Tess", "Ari", "Emil"} {
		other := joined(t, ts, st, kraaien, name)
		if code, _, _ := pleinPost(t, other, own.Conv, map[string]any{"text": "Hallo"}); code != 201 {
			t.Fatalf("posting to forum: %d", code)
		}
		ids = append(ids, memberID(t, other))
	}
	for _, bad := range [][]int64{nil, ids, {ids[0], ids[0]}} {
		want(t, v.do("PUT", path+"/moderators", map[string]any{"members": bad}, nil), 400)
	}
	want(t, v.do("PUT", path+"/moderators", map[string]any{"members": ids[:5]}, nil), 200)
	if p := orphanPlein(t, v, own.ID); len(p.Moderators) != 5 || !p.Moderator {
		t.Fatalf("mixed roster: %+v", p)
	}
	st.DB.Exec("UPDATE musician_cards SET shown=0 WHERE name='Vera'")
	want(t, v.do("PUT", path+"/moderators", map[string]any{"members": ids[:1]}, nil), 404)
	want(t, v.do("POST", "/api/pleinen/propose", map[string]any{"title": "Ritme", "kind": "onderwerp"}, nil), 403)
	st.DB.Exec("UPDATE musician_cards SET shown=1 WHERE name='Vera'")

	// A personal contribution lets another moderator offer a forum to
	// a musician with no member id. The offer reaches her account bell.
	hand := "/api/pleinen/" + itoa(utrecht.ID) + "/handover"
	want(t, admin.do("POST", hand, map[string]any{"member": ids[0]}, nil), 200)
	if !hasPleinNotice(pleinNotices(t, v), "offer", utrecht.ID) {
		t.Fatal("no offer for the musician")
	}
	want(t, v.do("POST", hand+"/answer", map[string]any{"accept": true}, nil), 200)
	if !orphanPlein(t, v, utrecht.ID).Moderator || hasPleinNotice(pleinNotices(t, v), "offer", utrecht.ID) {
		t.Fatal("handover did not complete")
	}

	// Live: her own pages hear her Gesprek, and nobody sees her as here.
	ch, stop := stream(t, v, "vera")
	defer stop()
	want(t, k.do("POST", "/api/convs/"+itoa(picked.Conv)+"/messages", map[string]any{"text": "Zaterdag om acht uur."}, nil), 201)
	// A private message also notifies (K50), so a notices change may come first.
	lv, ok := next(t, ch, "changed")
	for ok && lv.Topic == "notices" {
		lv, ok = next(t, ch, "changed")
	}
	if !ok || lv.Topic != "talk" {
		t.Fatalf("live = %+v %v", lv, ok)
	}

	// Ik keeps working; the start page shows her card.
	var start struct {
		Widgets []startWidget
		Shape   string
		Home    *struct {
			Card *struct{ Visible bool }
		}
	}
	want(t, v.do("GET", "/api/me/start", nil, &start), 200)
	if start.Shape != "home" || start.Home == nil || start.Home.Card == nil || !start.Home.Card.Visible {
		t.Fatalf("start = %+v", start)
	}
	for _, widget := range start.Widgets {
		if widget.ID == "demo" {
			return
		}
	}
	t.Fatal("no way to share a personal demo from the home page")
}

// Someone who only ever waited (an invite to a four-eyes band, withdrawn)
// was never let in: no home in no band, only Ik and their Gesprekken.
func TestNoHomeWhenNeverLetIn(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "Wolven")
	joined(t, ts, st, wolven, "Anna")
	l := joined(t, ts, st, wolven, "Lotte")
	setTierDB(t, st, l, store.TierWacht)
	neverLetIn(t, st, l)
	want(t, l.do("POST", "/api/band/leave", nil, nil), 200)
	var me struct {
		Tier string
		Home bool
	}
	want(t, l.do("GET", "/api/me", nil, &me), 200)
	if me.Tier != store.TierNone || me.Home {
		t.Fatalf("never let in = %+v", me)
	}
	for _, p := range []string{"/api/me/muzikantkaart", "/api/muzikanten", "/api/prikbord", "/api/me/invaller", "/api/invaller/vragen", "/api/pleinen", "/api/contact", "/api/me/opnames"} {
		want(t, l.do("GET", p, nil, nil), 403)
	}
	for _, p := range []string{"/api/account", "/api/me/start", "/api/gesprekken", "/api/notices", "/api/me/recordings"} {
		want(t, l.do("GET", p, nil, nil), 200)
	}
	// The live stream is the account's own, also without a home.
	ch, stop := stream(t, l, "lotte")
	defer stop()
	_ = ch
}

// let_in_at: set by any membership past waiting, kept when the band goes.
func TestLetInSurvivesTheBand(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, wolven, "Anna")
	acct := meIn(t, a, "").Account
	var at *int64
	st.DB.QueryRow(`SELECT let_in_at FROM accounts WHERE id = ?`, acct).Scan(&at)
	if at == nil || !st.HasHome(ctx, acct) {
		t.Fatal("a lid has no let_in_at")
	}
	if _, err := st.DB.Exec(`DELETE FROM members WHERE account_id = ?`, acct); err != nil {
		t.Fatal(err)
	}
	if !st.HasHome(ctx, acct) {
		t.Fatal("the home went with the member rows")
	}
	var code int
	if code = a.do("GET", "/api/me/muzikantkaart", nil, nil); code != http.StatusOK {
		t.Fatalf("card after the band = %d", code)
	}
}

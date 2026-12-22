package server

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// One evening, two bands (doublebill.go, DESIGN §10.14b): the host accepts
// a "Wij willen wel" on its support call and makes one card of the night;
// each band confirms its own line; the guest gets its own gig in its own
// agenda; a member of both bands is not busy against the other set; costs
// split into each band's Geld; the public listing names both (or "gast");
// the venue gets one link; the host calling off lapses the night for both.
func TestDoubleBillJourney(t *testing.T) {
	ctx := context.Background()
	ts, st := setup(t)
	wolven, _ := st.CreateWorkspace(ctx, "De Wolven")
	zout, _ := st.CreateWorkspace(ctx, "Zoutwater")
	sw, sz := slugOf(t, st, wolven), slugOf(t, st, zout)
	lars := joined(t, ts, st, wolven, "Lars")
	noor := joined(t, ts, st, zout, "Noor")
	bram := joined(t, ts, st, wolven, "Bram") // plays in both
	if code := joinWith(t, bram, st, zout, "Bram"); code != 200 {
		t.Fatalf("second band = %d", code)
	}
	aged(t, st, wolven)
	trusted(t, st, lars, noor, bram)
	listBand(t, noor, sz)

	day := time.Now().AddDate(0, 0, 20).Format(time.DateOnly)
	var gig store.Event
	want(t, lars.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "optreden", "state": "bevestigd", "start": "20:30",
		"place": "Café De Kroon", "details": map[string]any{"load_in": "18:00", "soundcheck": "18:45", "doors": "20:00", "curfew": "23:00"}}, &gig), 201)
	var shown store.SceneEvent
	want(t, lars.do("PUT", "/api/scene/events/"+itoa(gig.ID)+"/announce", map[string]any{"support": true, "support_text": "Wie opent?", "rev": gig.Rev, "region": "utrecht"}, &shown), 200)
	post := board(t, noor, "?section=support").Posts[0]
	want(t, noor.do("POST", "/api/prikbord/"+itoa(post.ID)+"/react", map[string]string{"text": "Wij spelen graag."}, nil), 201)
	var page struct{ Reactions []store.PostReaction }
	want(t, lars.do("GET", "/api/prikbord/"+itoa(post.ID), nil, &page), 200)
	want(t, lars.do("POST", "/api/prikbord/"+itoa(post.ID)+"/reactions/"+itoa(page.Reactions[0].ID), map[string]string{"action": "accept", "mode": "bands"}, nil), 200)

	// The host's options name the band that reacted; the guest cannot start.
	var opts []store.BillOption
	want(t, lars.do("GET", "/api/samen/options?event="+itoa(gig.ID), nil, &opts), 200)
	if len(opts) != 1 || opts[0].Band != zout || opts[0].Reaction == 0 {
		t.Fatalf("options = %+v", opts)
	}
	want(t, noor.do("POST", "/api/samen", map[string]any{"reaction": opts[0].Reaction}, nil), 404)
	var card billOut
	want(t, lars.do("POST", "/api/samen", map[string]any{"reaction": opts[0].Reaction, "event": gig.ID}, &card), 200)
	if card.Role != "host" || card.State != "wacht" || card.Waiting != "guest" || card.Host.Confirmed == 0 || card.Times.First != "guest" ||
		card.Guest.SetStart != "20:30" || card.Guest.SetEnd != "21:15" || card.Host.SetStart != "21:30" || card.Host.SetEnd != "22:30" {
		t.Fatalf("new card = %+v", card.BillCard)
	}
	want(t, lars.do("POST", "/api/samen", map[string]any{"reaction": opts[0].Reaction, "event": gig.ID}, nil), 409)

	// The guest's own agenda: a voorstel, labelled with the host.
	guestGig := func() store.Event {
		t.Helper()
		var p plan
		want(t, noor.do("GET", "/api/planner?from="+day+"&to="+day, nil, &p), 200)
		for _, e := range p.Events {
			if e.Bill != nil {
				return e
			}
		}
		t.Fatalf("no shared gig in the guest planner: %+v", p.Events)
		return store.Event{}
	}
	g := guestGig()
	if g.State != "voorstel" || g.Bill.Role != "guest" || g.Bill.With != "De Wolven" || g.Start != "20:30" || g.Place != "Café De Kroon" {
		t.Fatalf("guest gig = %+v %+v", g, g.Bill)
	}
	var ns []store.Notice
	want(t, noor.do("GET", "/api/notices", nil, &ns), 200)
	if len(ns) == 0 || ns[0].Kind != "event" || ns[0].What != "samen" || ns[0].Event != g.ID {
		t.Fatalf("guest notices = %+v", ns)
	}

	// Bram plays in both: neither band sees him busy that night.
	bramW, bramZ := meIDin(bram, sw), meIDin(bram, sz)
	if a := slotOf(billPlan(t, lars, sw, day), bramW, day, "avond"); a != nil && a.Auto {
		t.Fatalf("Bram busy at De Wolven: %+v", a)
	}
	var zc billOut
	want(t, noor.do("GET", "/api/samen?event="+itoa(g.ID), nil, &zc), 200)
	if zc.Role != "guest" || zc.Both != 1 || !zc.CanEdit {
		t.Fatalf("guest card = %+v", zc.BillCard)
	}
	var bc billOut
	want(t, bram.do("GET", "/api/b/"+sz+"/samen?event="+itoa(g.ID), nil, &bc), 200)
	if bc.AlsoAt != "21:30" {
		t.Fatalf("Bram's own other set = %q", bc.AlsoAt)
	}

	// The guest changes and confirms its own line: optie, then rond, both bevestigd.
	line := zc.Guest.Line
	line.Brings, line.Contact, line.Live = []string{"drumstel"}, "Noor", "leden"
	want(t, noor.do("POST", "/api/samen/"+itoa(zc.ID), map[string]any{"action": "line", "rev": zc.Rev, "line": line}, &zc), 200)
	want(t, noor.do("POST", "/api/samen/"+itoa(zc.ID), map[string]any{"action": "line", "rev": zc.Rev - 1, "line": line}, nil), 409)
	want(t, lars.do("POST", "/api/samen/"+itoa(zc.ID), map[string]any{"action": "confirm", "rev": zc.Rev}, &card), 200) // host still confirmed
	want(t, noor.do("POST", "/api/samen/"+itoa(zc.ID), map[string]any{"action": "confirm", "rev": card.Rev}, &zc), 200)
	if zc.State != "rond" {
		t.Fatalf("after both confirmed: %+v", zc.BillCard)
	}
	if g = guestGig(); g.State != "bevestigd" {
		t.Fatalf("guest gig after rond = %s", g.State)
	}
	if a := slotOf(billPlan(t, noor, sz, day), bramZ, day, "avond"); a != nil && a.Auto {
		t.Fatalf("Bram busy at Zoutwater: %+v", a)
	}

	// A time change asks both bands again.
	tm := zc.Times
	tm.Changeover = 20
	want(t, lars.do("POST", "/api/samen/"+itoa(zc.ID), map[string]any{"action": "times", "rev": zc.Rev, "times": tm}, &card), 200)
	if card.State != "wacht" || card.Waiting != "both" || card.Host.SetStart != "21:35" {
		t.Fatalf("after a time change = %+v", card.BillCard)
	}
	want(t, lars.do("POST", "/api/samen/"+itoa(card.ID), map[string]any{"action": "confirm", "rev": card.Rev}, &card), 200)
	want(t, noor.do("POST", "/api/samen/"+itoa(card.ID), map[string]any{"action": "confirm", "rev": card.Rev}, &card), 200)

	// Costs: the hall, paid by De Wolven, equal per band: a proposal in each band's Geld.
	want(t, lars.do("POST", "/api/samen/"+itoa(card.ID)+"/costs", map[string]any{"description": "Zaalhuur De Kroon", "amount": 12000, "split": "band", "advanced": "host", "rev": card.Rev}, &card), 200)
	if len(card.Costs) != 1 || card.State != "wacht" {
		t.Fatalf("after a cost = %+v", card.BillCard)
	}
	var pot struct{ Proposals []store.SharedCost }
	want(t, noor.do("GET", "/api/pot", nil, &pot), 200)
	if len(pot.Proposals) != 1 || pot.Proposals[0].Bill != card.ID || pot.Proposals[0].With != "De Wolven" {
		t.Fatalf("Zoutwater's Geld = %+v", pot.Proposals)
	}
	for _, b := range pot.Proposals[0].Bands {
		if b.Amount != 6000 {
			t.Fatalf("share = %+v", b)
		}
	}
	want(t, lars.do("POST", "/api/samen/"+itoa(card.ID)+"/costs", map[string]any{"description": "Deur", "amount": 30000, "split": "band", "revenue": true, "rev": card.Rev}, nil), 409) // revenue only from the evening on
	// A cost before the evening changes the agreement: both confirm again.
	want(t, lars.do("POST", "/api/samen/"+itoa(card.ID), map[string]any{"action": "confirm", "rev": card.Rev}, &card), 200)
	want(t, noor.do("POST", "/api/samen/"+itoa(card.ID), map[string]any{"action": "confirm", "rev": card.Rev}, &card), 200)
	if card.State != "rond" {
		t.Fatalf("confirmed again = %+v", card.BillCard)
	}

	// One public listing: the guest's name only when its page is public; else "gast".
	want(t, lars.do("PUT", "/api/scene/events/"+itoa(gig.ID)+"/announce", map[string]any{"rev": gigRev(t, st, wolven, gig.ID), "scene_rev": shown.SceneRev, "scene": true, "public": true, "region": "utrecht", "support": false}, &shown), 200)
	evs, err := st.PublicEvents(ctx, time.Now().Format(time.DateOnly))
	if err != nil {
		t.Fatal(err)
	}
	var listed []string
	for _, e := range evs {
		listed = append(listed, e.BandName)
	}
	if len(listed) != 1 || listed[0] != "De Wolven + gast" {
		t.Fatalf("public listing = %q", listed)
	}
	// Once Zoutwater has its own public page, the listing names it.
	if _, err := st.DB.Exec(`INSERT INTO band_pages(workspace_id, public_on, public_slug, updated_at) VALUES (?, 1, 'zoutwater-test', 1) ON CONFLICT(workspace_id) DO UPDATE SET public_on = 1, public_slug = 'zoutwater-test'`, zout); err != nil {
		t.Fatal(err)
	}
	if evs, _ = st.PublicEvents(ctx, time.Now().Format(time.DateOnly)); len(evs) != 1 || evs[0].BandName != "De Wolven + Zoutwater" {
		t.Fatalf("named listing = %+v", evs)
	}
	if _, err := st.DB.Exec(`UPDATE band_pages SET public_on = 0 WHERE workspace_id = ?`, zout); err != nil {
		t.Fatal(err)
	}

	// The venue link: the running order and both bands, nothing private.
	var made billOut
	want(t, lars.do("POST", "/api/samen/"+itoa(card.ID), map[string]any{"action": "venue", "rev": card.Rev}, &made), 200)
	if !strings.Contains(made.Venue, "/optreden/") {
		t.Fatalf("venue url = %q", made.Venue)
	}
	code, body := rawURL(t, made.Venue)
	if code != 200 || !strings.Contains(body, "Zoutwater") || !strings.Contains(body, "De Wolven") || !strings.Contains(body, "Ombouw") || strings.Contains(body, "Zaalhuur") || strings.Contains(body, "Noor") {
		t.Fatalf("venue page %d: %s", code, body)
	}
	// The venue page in the venue's language (E80): English, German, French.
	for lang, words := range map[string][]string{"en": {`lang="en"`, "Running order", "Changeover"}, "de": {`lang="de"`, "Ablauf", "Umbau"}, "fr": {`lang="fr"`, "Déroulé", "Changement de plateau"}} {
		code, body := rawURL(t, made.Venue+"?lang="+lang)
		for _, w := range words {
			if code != 200 || !strings.Contains(body, w) || strings.Contains(body, "Ombouw") || strings.Contains(body, "Volgorde") {
				t.Fatalf("venue page in %s lacks %q (%d): %s", lang, w, code, body)
			}
		}
	}
	if code, body := rawURL(t, made.Venue+"/agenda.ics"); code != 200 || !strings.Contains(body, "BEGIN:VEVENT") || strings.Count(body, "BEGIN:VEVENT") != 1 {
		t.Fatalf("venue ics %d: %s", code, body)
	}

	// Streaming per set: the guest said "leden", the host "nee": the one
	// stream is for both bands' members and entourage during the guest's
	// set and pauses during the host's.
	at := func(clock string) store.BillLive {
		t.Helper()
		when, _ := time.ParseInLocation("2006-01-02 15:04", day+" "+clock, time.Local)
		l, ok := st.BillLiveFor(ctx, gig.ID, when)
		if !ok {
			t.Fatal("no shared evening for the stream")
		}
		return l
	}
	if l := at("20:45"); l.Playing != "guest" || l.Allowed != "aanhang" {
		t.Fatalf("during Zoutwater = %+v", l)
	}
	if l := at("22:00"); l.Playing != "host" || l.Allowed != "" || l.Name != "De Wolven" {
		t.Fatalf("during De Wolven = %+v", l)
	}
	if !st.BillGuestLid(ctx, accountOf(t, noor), gig.ID) || st.BillGuestLid(ctx, accountOf(t, lars), gig.ID) {
		t.Fatal("a lid of the guest band may stream the evening")
	}
	want(t, lars.do("POST", "/api/samen/"+itoa(made.ID), map[string]any{"action": "playing", "playing": "guest"}, &made), 200)
	if l := at("22:00"); l.Playing != "guest" || !l.Manual {
		t.Fatalf("Nu speelt by hand = %+v", l)
	}

	// The host calls the night off: it lapses for both bands.
	want(t, lars.do("POST", "/api/samen/"+itoa(made.ID), map[string]any{"action": "cancel", "rev": made.Rev}, &card), 200)
	if card.State != "afgelast" {
		t.Fatalf("after host cancel = %+v", card.BillCard)
	}
	if g = guestGig(); g.State != "geschrapt" {
		t.Fatalf("guest gig after host cancel = %s", g.State)
	}
	if code, _ := rawURL(t, made.Venue); code == 200 {
		if _, body := rawURL(t, made.Venue); strings.Contains(body, "Ombouw") {
			t.Fatal("venue link still shows the cancelled evening")
		}
	}
}

// The guest calls off its line: the host keeps its gig and chooses.
func TestDoubleBillGuestCancels(t *testing.T) {
	ctx := context.Background()
	ts, st := setup(t)
	wolven, _ := st.CreateWorkspace(ctx, "De Wolven")
	zout, _ := st.CreateWorkspace(ctx, "Zoutwater")
	lars := joined(t, ts, st, wolven, "Lars")
	noor := joined(t, ts, st, zout, "Noor")
	trusted(t, st, lars, noor)
	billSpace(t, st, wolven, zout)
	day := time.Now().AddDate(0, 0, 12).Format(time.DateOnly)
	var card billOut
	want(t, lars.do("POST", "/api/samen", map[string]any{"guest": zout, "day": day, "start": "20:30", "place": "Kelder"}, &card), 200)
	var zc billOut
	want(t, noor.do("GET", "/api/samen/"+itoa(card.ID), nil, &zc), 200)
	want(t, noor.do("POST", "/api/samen/"+itoa(zc.ID), map[string]any{"action": "confirm", "rev": zc.Rev}, &zc), 200)
	want(t, noor.do("POST", "/api/samen/"+itoa(zc.ID), map[string]any{"action": "cancel", "rev": zc.Rev, "reason": "Drummer ziek"}, &zc), 200)
	want(t, lars.do("GET", "/api/samen/"+itoa(card.ID), nil, &card), 200)
	if card.State != "afgezegd" || card.Reason != "Drummer ziek" {
		t.Fatalf("host after guest cancel = %+v", card.BillCard)
	}
	want(t, lars.do("POST", "/api/samen/"+itoa(card.ID), map[string]any{"action": "choice", "rev": card.Rev, "choice": "alleen"}, &card), 200)
	var host store.Event
	want(t, lars.do("GET", "/api/planner/events/"+itoa(card.Host.Event), nil, &host), 200)
	if host.State == "geschrapt" {
		t.Fatal("the host's own gig stays")
	}
}

func gigRev(t *testing.T, st *store.Store, ws, id int64) int64 {
	t.Helper()
	e, err := st.Event(context.Background(), ws, id)
	if err != nil {
		t.Fatal(err)
	}
	return e.Rev
}

func billSpace(t *testing.T, st *store.Store, a, b int64) {
	t.Helper()
	res, err := st.DB.Exec(`INSERT INTO spaces(name, created_at) VALUES ('Samen', 1)`)
	if err != nil {
		t.Fatal(err)
	}
	sp, _ := res.LastInsertId()
	if _, err := st.DB.Exec(`INSERT INTO space_bands(space_id, workspace_id, joined_at) VALUES (?, ?, 1), (?, ?, 1)`, sp, a, sp, b); err != nil {
		t.Fatal(err)
	}
}

func rawURL(t *testing.T, url string) (int, string) {
	t.Helper()
	code, body, _ := pubGet(t, url, nil)
	return code, body
}

func billPlan(t *testing.T, c *client, slug, day string) plan {
	t.Helper()
	var p plan
	want(t, c.do("GET", "/api/b/"+slug+"/planner?from="+day+"&to="+day, nil, &p), 200)
	return p
}

// One stream for the shared evening: per set, the band that plays decides.
// A set without consent pauses the stream for every viewer (the status says
// which band plays, no grant); the guest band's members watch the sets
// that allow members; a lid of the guest band may stream the evening too.
func TestDoubleBillStream(t *testing.T) {
	f := broadcastSetup(t)
	trusted(t, f.st, f.host, f.member, f.visitor)
	billSpace(t, f.st, f.ws, f.other)
	var gig store.Event
	want(t, f.host.do("POST", "/api/planner/events", map[string]any{"day": time.Now().Format(time.DateOnly), "part": "avond", "kind": "optreden", "state": "bevestigd", "start": "20:30", "place": "Kelder"}, &gig), 201)
	var card billOut
	want(t, f.host.do("POST", "/api/samen", map[string]any{"guest": f.other, "event": gig.ID}, &card), 200)
	line := card.Guest.Line
	line.Live = "leden"
	want(t, f.visitor.do("POST", "/api/samen/"+itoa(card.ID), map[string]any{"action": "line", "rev": card.Rev, "line": line}, &card), 200)
	want(t, f.visitor.do("POST", "/api/samen/"+itoa(card.ID), map[string]any{"action": "confirm", "rev": card.Rev}, &card), 200)
	if card.State != "rond" {
		t.Fatalf("card = %+v", card.BillCard)
	}
	want(t, f.host.do("PUT", "/api/live/events/"+itoa(gig.ID), map[string]any{"enabled": true}, nil), 200)
	var opts broadcastOptions
	want(t, f.host.do("GET", "/api/live/options?event="+itoa(gig.ID), nil, &opts), 200)
	if opts.Bill == nil || opts.RecordOff == "" {
		t.Fatalf("options of a shared evening = %+v", opts)
	}
	want(t, f.host.do("POST", streams, map[string]any{"event": gig.ID, "encoder": true, "preview": true, "record": true}, nil), 403) // De Poolster said no: no recording
	p := f.create(map[string]any{"event": gig.ID, "encoder": true, "preview": true})
	want(t, f.visitor.do("POST", streams, map[string]any{"event": gig.ID, "encoder": true, "preview": true}, nil), 409) // the guest's lid may stream; one at a time
	f.fake.Signal(true, 2)
	want(t, f.host.do("POST", p.path()+"/start", nil, nil), 200)
	f.poll(p.ID, "live")

	playing := func(who string) {
		t.Helper()
		want(t, f.host.do("POST", "/api/samen/"+itoa(card.ID), map[string]any{"action": "playing", "playing": who}, &card), 200)
	}
	playing("guest") // Kometen: members and entourage of both bands
	checkBroadcastGrant(t, f.member, p.path()+"/play", f.poll(p.ID, "live").Object.Name)
	want(t, f.visitor.do("POST", p.path()+"/play", nil, nil), 200)
	playing("host") // De Poolster said no: paused for everyone but the streamer
	for _, c := range []*client{f.member, f.visitor} {
		var st map[string]any
		want(t, c.do("GET", p.path(), nil, &st), 200)
		if st["set_paused"] != "De Poolster" || st["playback"] != nil {
			t.Fatalf("paused status = %v", st)
		}
		want(t, c.do("POST", p.path()+"/play", nil, nil), 404)
	}
	want(t, f.guest.do("GET", p.path(), nil, nil), 401) // signed out: nothing, not even the pause
}

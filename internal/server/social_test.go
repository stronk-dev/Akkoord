package server

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Social events and open jams (social.go, store/social.go): visibility,
// tier categories, caps and the waitlist, address privacy, scat-only songs
// for participants, the line-up, host approval and removal, notices.

type scenePage struct {
	Event    store.SceneEvent `json:"event"`
	Host     bool             `json:"host"`
	Followed bool             `json:"followed"`
	Mine     *store.RSVP      `json:"mine"`
	Going    map[string]int   `json:"going"`
	Waitlist int              `json:"waitlist"`
	People   []scenePerson    `json:"people"`
	RSVPs    []store.RSVP     `json:"rsvps"`
	Pool     []store.PoolItem `json:"pool"`
	Lineup   []store.LineupRow
	Takes    []store.EventTake
}

func sceneOf(t *testing.T, c *client, id int64) (scenePage, int, string) {
	t.Helper()
	var raw json.RawMessage
	code := c.do("GET", "/api/scene/events/"+itoa(id), nil, &raw)
	var p scenePage
	json.Unmarshal(raw, &p)
	return p, code, string(raw)
}

func TestSocialEventsAndJam(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "De Wolven")
	koper, _ := st.CreateWorkspace(ctx, "Koperkapel")
	derde, _ := st.CreateWorkspace(ctx, "Derde Band")
	sw := slugOf(t, st, wolven)
	lars := joined(t, ts, st, wolven, "Lars")   // host lid
	sanne := joined(t, ts, st, koper, "Sanne")  // musician, other band
	kees := joined(t, ts, st, koper, "Kees")    // musician, other band
	piet := joined(t, ts, st, derde, "Piet")    // musician, third band
	anna := joined(t, ts, st, derde, "Anna")    // musician, third band
	joris := joined(t, ts, st, wolven, "Joris") // De Wolven's aanhang
	st.DB.Exec(`UPDATE members SET tier = 'aanhang' WHERE display_name = 'Joris'`)
	// Established accounts: the 14-day probation is trust_test.go's subject.
	st.DB.Exec(`UPDATE accounts SET probation_off = unixepoch()`)

	today := time.Now().Format("2006-01-02")
	var ev store.Event
	if code := lars.do("POST", "/api/planner/events", map[string]any{"day": today, "part": "avond", "kind": "optreden", "start": "20:00", "place": "Café", "state": "optie"}, &ev); code != 201 {
		t.Fatalf("event = %d", code)
	}
	settings := map[string]any{"visibility": "hub", "kind": "jam", "region": "Utrecht", "address": "Kerkstraat 1", "blurb": "Blues en funk",
		"guest_cap": 1, "rules": "Wees aardig", "instruments": map[string]int{"gitaar": 1, "drums": 1}}
	put := func(c *client, patch map[string]any) int {
		for k, v := range patch {
			settings[k] = v
		}
		return c.do("PUT", "/api/scene/events/"+itoa(ev.ID), settings, nil)
	}

	// ---- visibility ----
	if code := put(lars, nil); code != 409 {
		t.Fatalf("hub on an optie = %d, want 409", code)
	}
	if code := put(sanne, map[string]any{"visibility": "aanhang"}); code != 404 {
		t.Fatalf("someone else sets the scene = %d", code)
	}
	if code := put(joris, nil); code != 403 {
		t.Fatalf("aanhang sets the scene = %d", code)
	}
	if code := put(lars, map[string]any{"visibility": "aanhang"}); code != 200 {
		t.Fatalf("aanhang visibility = %d", code)
	}
	if _, code, _ := sceneOf(t, sanne, ev.ID); code != 404 {
		t.Fatalf("aanhang event, other band = %d", code)
	}
	// Aanhang see confirmed events only: not this optie, until it is confirmed.
	if _, code, _ := sceneOf(t, joris, ev.ID); code != 404 {
		t.Fatalf("aanhang event (optie), own aanhang = %d, want 404", code)
	}
	if code := setState(t, lars, sw, &ev, "bevestigd"); code != 200 {
		t.Fatal(code)
	}
	if _, code, _ := sceneOf(t, joris, ev.ID); code != 200 {
		t.Fatalf("aanhang event (bevestigd), own aanhang = %d", code)
	}
	if code := put(lars, map[string]any{"visibility": "hub"}); code != 200 {
		t.Fatalf("hub on a bevestigd event = %d", code)
	}
	p, code, raw := sceneOf(t, sanne, ev.ID)
	if code != 200 || p.Event.Region != "utrecht" || p.Event.RegionName != "Utrecht e.o." || strings.Contains(raw, "Kerkstraat") || strings.Contains(raw, "Café") {
		t.Fatalf("hub event for another band: %d %s", code, raw)
	}
	// Back to optie: off the hub again (effective aanhang), and off the agenda.
	setState(t, lars, sw, &ev, "optie")
	if _, code, _ := sceneOf(t, sanne, ev.ID); code != 404 {
		t.Fatalf("hub event back to optie = %d", code)
	}
	setState(t, lars, sw, &ev, "bevestigd")

	// The region comes from the one list (regions.go): a city name maps to its
	// id; something else is refused; an older free text stays while untouched.
	if code := put(lars, map[string]any{"region": "Atlantis"}); code != 400 {
		t.Fatalf("a region not on the list = %d", code)
	}
	st.DB.Exec(`UPDATE social_events SET region = 'Achter de molen' WHERE event_id = ?`, ev.ID)
	if code := put(lars, map[string]any{"region": "Achter de molen"}); code != 200 {
		t.Fatalf("an older free-text region, untouched = %d", code)
	}
	if p, _, _ := sceneOf(t, sanne, ev.ID); p.Event.Region != "Achter de molen" || p.Event.RegionName != "Achter de molen" {
		t.Fatalf("older free text shown as is: %+v", p.Event)
	}
	put(lars, map[string]any{"region": "Utrecht"})

	// ---- the agenda and following ----
	var ag struct {
		Items   []store.AgendaItem  `json:"items"`
		Regions []map[string]string `json:"regions"`
	}
	sanne.do("GET", "/api/scene/agenda", nil, &ag)
	if len(ag.Items) != 1 || ag.Items[0].ID != ev.ID || ag.Items[0].Followed || ag.Items[0].Address != "" || len(ag.Regions) != 1 || ag.Regions[0]["id"] != "utrecht" || ag.Items[0].RegionName != "Utrecht e.o." {
		t.Fatalf("agenda: %+v", ag)
	}
	if code := sanne.do("PUT", "/api/scene/follow/"+itoa(wolven), map[string]bool{"on": true}, nil); code != 200 {
		t.Fatal(code)
	}
	sanne.do("GET", "/api/scene/agenda", nil, &ag)
	if !ag.Items[0].Followed {
		t.Fatal("followed band")
	}
	if code := joris.do("GET", "/api/scene/agenda", nil, nil); code != 200 {
		t.Fatalf("aanhang reads the agenda = %d", code)
	}
	if code := joris.do("GET", "/api/directory", nil, nil); code != 403 {
		t.Fatalf("aanhang still has no directory = %d", code)
	}

	// ---- categories: aanhang publiek only ----
	rsvp := func(c *client, body map[string]any) (store.RSVP, int) {
		var r store.RSVP
		code := c.do("PUT", "/api/scene/events/"+itoa(ev.ID)+"/rsvp", body, &r)
		return r, code
	}
	if _, code := rsvp(joris, map[string]any{"category": "meespelen", "instrument": "gitaar", "rules": true}); code != 403 {
		t.Fatalf("aanhang meespelen = %d", code)
	}
	if r, code := rsvp(joris, map[string]any{"category": "publiek"}); code != 200 || r.Status != "going" || !r.Aanhang {
		t.Fatalf("aanhang publiek: %d %+v", code, r)
	}
	// Guest cap 1: the next publiek waits.
	if r, code := rsvp(anna, map[string]any{"category": "publiek"}); code != 200 || r.Status != "waitlist" {
		t.Fatalf("publiek over the cap: %d %+v", code, r)
	}
	// A playing role is enough to match, even without a public musician card.
	want(t, kees.do("PUT", "/api/planner/roles", map[string]any{"roles": []string{"gitaar"}}, nil), 200)
	checkPlace := func(match string) {
		t.Helper()
		var agenda struct{ Items []store.AgendaItem }
		want(t, kees.do("GET", "/api/scene/agenda", nil, &agenda), 200)
		if len(agenda.Items) != 1 || agenda.Items[0].Match != match {
			t.Fatalf("want opening %q, got %+v", match, agenda)
		}
	}
	checkPlace("gitaar")
	// ---- signups per instrument, rules, waitlist ----
	if _, code := rsvp(sanne, map[string]any{"category": "meespelen", "instrument": "gitaar"}); code != 400 {
		t.Fatalf("without ticking the rules = %d", code)
	}
	if _, code := rsvp(sanne, map[string]any{"category": "meespelen", "instrument": "triangel", "rules": true}); code != 403 {
		t.Fatalf("an instrument not offered = %d", code)
	}
	if r, code := rsvp(sanne, map[string]any{"category": "meespelen", "instrument": "gitaar", "rules": true, "show_name": true}); code != 200 || r.Status != "going" {
		t.Fatalf("sanne gitaar: %d %+v", code, r)
	}
	checkPlace("") // the last place was taken
	if r, code := rsvp(kees, map[string]any{"category": "meespelen", "instrument": "Gitaar", "rules": true, "show_name": true}); code != 200 || r.Status != "waitlist" {
		t.Fatalf("kees gitaar waits: %d %+v", code, r)
	}
	p, _, raw = sceneOf(t, kees, ev.ID)
	if strings.Contains(raw, "Kerkstraat") || p.Pool != nil {
		t.Fatalf("waitlist: no address, no pool: %s", raw)
	}
	// Sanne drops out: Kees moves up, with a notice.
	if code := sanne.do("DELETE", "/api/scene/events/"+itoa(ev.ID)+"/rsvp", nil, nil); code != 204 {
		t.Fatal(code)
	}
	p, _, raw = sceneOf(t, kees, ev.ID)
	var personal []store.MyEvent
	if code := kees.do("GET", "/api/me/agenda?from="+today+"&to="+today, nil, &personal); code != 200 {
		t.Fatal(code)
	}
	seenJam := false
	for _, a := range personal {
		if a.ID == ev.ID && a.Source == "scene" && a.Place == "" && a.Slug == "" {
			seenJam = true
		}
	}
	if !seenJam {
		t.Fatalf("missing guest commitment: %+v", personal)
	}
	if p.Mine == nil || p.Mine.Status != "going" || p.Event.Address != "Kerkstraat 1" {
		t.Fatalf("kees moved up and sees the address: %s", raw)
	}
	var ns []store.BandNotice
	kees.do("GET", "/api/notices", nil, &ns)
	if len(ns) == 0 || ns[0].Kind != "scene-rsvp" || ns[0].What != "going" || ns[0].ID >= 0 {
		t.Fatalf("kees' notice: %+v", ns)
	}
	if code := kees.do("POST", "/api/notices/seen", map[string]any{"ids": []int64{ns[0].ID}}, nil); code != 204 {
		t.Fatal(code)
	}
	kees.do("GET", "/api/notices", nil, &ns)
	if !ns[0].Read {
		t.Fatal("scene notice read")
	}
	// Someone who only looks: region, never the address.
	_, code, raw = sceneOf(t, piet, ev.ID)
	if code != 200 || strings.Contains(raw, "Kerkstraat") || !strings.Contains(raw, "Utrecht") {
		t.Fatalf("outsider: %d %s", code, raw)
	}
	// The roster has no attendance totals. A spectator cannot retrieve the names.
	if strings.Contains(raw, `"going":`) || strings.Contains(raw, `"waitlist":`) || strings.Contains(raw, "Kees") || strings.Contains(raw, "Joris") {
		t.Fatalf("outside viewer received attendance information: %s", raw)
	}
	if _, code := rsvp(joris, map[string]any{"category": "publiek", "show_name": true}); code != 200 {
		t.Fatal(code)
	}
	if _, _, raw := sceneOf(t, joris, ev.ID); strings.Contains(raw, "Kees") {
		t.Fatalf("fan sees attendee: %s", raw)
	}
	var fans struct{ Items []store.AgendaItem }
	joris.do("GET", "/api/scene/agenda", nil, &fans)
	if len(fans.Items) != 1 || len(fans.Items[0].Faces) != 0 || fans.Items[0].Others {
		t.Fatalf("fan agenda: %+v", fans)
	}
	p, _, raw = sceneOf(t, kees, ev.ID)
	if !strings.Contains(raw, `"audience":true`) || len(p.People) != 1 || p.People[0].Name != "Kees" || strings.Contains(raw, "Joris") || p.RSVPs != nil {
		t.Fatalf("fellow attendee: %s", raw)
	}
	p, _, _ = sceneOf(t, lars, ev.ID)
	if !p.Host || len(p.RSVPs) != 3 {
		t.Fatalf("host sees every answer: %+v", p.RSVPs)
	}

	// ---- host approval and removal ----
	put(lars, map[string]any{"approval": true})
	if r, code := rsvp(piet, map[string]any{"category": "meespelen", "instrument": "drums", "rules": true}); code != 200 || r.Status != "pending" {
		t.Fatalf("approval: %d %+v", code, r)
	}
	if _, _, raw := sceneOf(t, piet, ev.ID); strings.Contains(raw, "Kerkstraat") {
		t.Fatal("pending: no address")
	}
	p, _, _ = sceneOf(t, lars, ev.ID)
	var pietR int64
	for _, x := range p.RSVPs {
		if x.Name == "Piet" {
			pietR = x.ID
		}
	}
	if code := lars.do("POST", "/api/scene/events/"+itoa(ev.ID)+"/rsvps/"+itoa(pietR), map[string]bool{"approve": true}, nil); code != 204 {
		t.Fatal(code)
	}
	if p, _, _ := sceneOf(t, piet, ev.ID); p.Mine.Status != "going" {
		t.Fatalf("approved: %+v", p.Mine)
	}

	// ---- the pool: chords and scat, never lyrics (unless the host shares an original) ----
	var orig, cover struct{ ID, Rev int64 }
	lars.do("POST", "/api/songs", map[string]string{"body": "Title: Eigen Lied\nKey: C\n\n[Couplet]\nC        G\nvlinderkoorts in de stille straat\nAm\nmaanlichtdans\n"}, &orig)
	lars.do("POST", "/api/songs", map[string]string{"body": "Title: Cover\nKey: G\n\n[Couplet]\nG\nzilverspoor over het water\n"}, &cover)
	var kSong struct{ ID int64 }
	kees.do("POST", "/api/songs", map[string]string{"body": "Title: Koperlied\n\n[Couplet]\nD\nkopergroen en klokgelui\n"}, &kSong)
	var po, pc, pk struct{ ID int64 }
	if code := lars.do("POST", "/api/scene/events/"+itoa(ev.ID)+"/pool", map[string]any{"song": orig.ID}, &po); code != 201 {
		t.Fatalf("host adds = %d", code)
	}
	lars.do("POST", "/api/scene/events/"+itoa(ev.ID)+"/pool", map[string]any{"song": cover.ID}, &pc)
	// Eigen werk is the song's own mark (G26 Q1): the original is marked so
	// in the band; the pool's old "original" flag no longer decides anything.
	if code := lars.do("PATCH", "/api/songs/"+itoa(orig.ID), map[string]any{"work": "own", "base": orig.Rev}, nil); code != 200 {
		t.Fatalf("mark eigen werk = %d", code)
	}
	lars.do("PUT", "/api/scene/events/"+itoa(ev.ID)+"/pool/"+itoa(pc.ID), map[string]any{"original": true}, nil)
	if code := kees.do("POST", "/api/scene/events/"+itoa(ev.ID)+"/pool", map[string]any{"song": kSong.ID}, &pk); code != 201 {
		t.Fatalf("participant suggests = %d", code)
	}
	if code := joris.do("POST", "/api/scene/events/"+itoa(ev.ID)+"/pool", map[string]any{"title": "Stormy Monday"}, nil); code != 403 {
		t.Fatalf("aanhang suggests = %d", code)
	}
	if code := anna.do("POST", "/api/scene/events/"+itoa(ev.ID)+"/pool", map[string]any{"title": "Stormy Monday"}, nil); code != 403 {
		t.Fatalf("waitlisted suggests = %d", code)
	}
	if code := lars.do("PUT", "/api/scene/events/"+itoa(ev.ID)+"/pool/"+itoa(pk.ID), map[string]any{"added": true}, nil); code != 204 {
		t.Fatal(code)
	}
	song := func(c *client, pid int64) (string, int) {
		var raw json.RawMessage
		code := c.do("GET", "/api/scene/events/"+itoa(ev.ID)+"/pool/"+itoa(pid), nil, &raw)
		return string(raw), code
	}
	secret := []string{"vlinderkoorts", "maanlichtdans", "zilverspoor", "kopergroen"}
	leak := func(s string) string {
		for _, w := range secret {
			if strings.Contains(s, w) {
				return w
			}
		}
		return ""
	}
	for _, pid := range []int64{po.ID, pc.ID, pk.ID} {
		body, code := song(kees, pid)
		if code != 200 || !strings.Contains(body, `"kind":"scat"`) || leak(body) != "" {
			t.Fatalf("participant song %d: %d %s", pid, code, body)
		}
	}
	if _, code := song(joris, po.ID); code != 403 {
		t.Fatalf("aanhang opens a pool song = %d", code)
	}
	if _, code := song(anna, po.ID); code != 403 {
		t.Fatalf("waitlisted opens a pool song = %d", code)
	}
	_, _, raw = sceneOf(t, kees, ev.ID)
	if leak(raw) != "" {
		t.Fatalf("event page leaks: %s", leak(raw))
	}
	// The host shares the words of their own original: only that one, only for participants.
	put(lars, map[string]any{"share_lyrics": true})
	if body, _ := song(kees, po.ID); !strings.Contains(body, `"kind":"lyrics"`) || !strings.Contains(body, "vlinderkoorts") {
		t.Fatalf("shared original: %s", body)
	}
	for _, pid := range []int64{pc.ID, pk.ID} {
		if body, _ := song(kees, pid); leak(body) != "" || !strings.Contains(body, `"kind":"scat"`) {
			t.Fatalf("a cover (even one the pool calls an original) or another band's song never shows words: %s", body)
		}
	}
	if body, _ := song(lars, pc.ID); leak(body) != "" {
		t.Fatalf("host view of the cover stays scat: %s", body)
	}

	// ---- votes and the line-up ----
	var extra struct{ ID int64 }
	lars.do("POST", "/api/scene/events/"+itoa(ev.ID)+"/pool", map[string]any{"title": "Cissy Strut"}, &extra)
	vote := func(c *client, pid int64, on bool) int {
		return c.do("POST", "/api/scene/events/"+itoa(ev.ID)+"/votes", map[string]any{"pool": pid, "on": on}, nil)
	}
	for _, pid := range []int64{pc.ID, pk.ID, extra.ID} {
		if code := vote(kees, pid, true); code != 204 {
			t.Fatalf("vote = %d", code)
		}
	}
	if code := vote(kees, po.ID, true); code != 409 {
		t.Fatalf("a 4th vote = %d", code)
	}
	if code := vote(joris, po.ID, true); code != 403 {
		t.Fatalf("aanhang votes = %d", code)
	}
	p, _, raw = sceneOf(t, kees, ev.ID)
	if len(p.Lineup) != 4 || len(p.Lineup[0].Slots) != 1 || strings.Contains(raw, "Piet") {
		t.Fatalf("anonymous player named: %s", raw)
	}
	// The organiser still needs the full running order.
	p, _, _ = sceneOf(t, lars, ev.ID)
	if len(p.Lineup) != 4 || len(p.Lineup[0].Slots) != 2 || p.Lineup[0].Votes != 1 {
		t.Fatalf("line-up: %+v", p.Lineup)
	}
	if p.Lineup[0].Slots[0].Instrument != "drums" || !strings.HasPrefix(p.Lineup[0].Slots[0].Name, "Piet · ") || !strings.HasPrefix(p.Lineup[0].Slots[1].Name, "Kees · ") {
		t.Fatalf("line-up slots: %+v", p.Lineup[0].Slots)
	}

	// ---- removal: off the event, and no way back in ----
	if code := lars.do("POST", "/api/scene/events/"+itoa(ev.ID)+"/rsvps/"+itoa(pietR), map[string]bool{"approve": false}, nil); code != 204 {
		t.Fatal(code)
	}
	if _, code := rsvp(piet, map[string]any{"category": "publiek"}); code != 403 {
		t.Fatalf("removed signs up again = %d", code)
	}
	if _, _, raw := sceneOf(t, piet, ev.ID); strings.Contains(raw, "Kerkstraat") {
		t.Fatal("removed: no address")
	}

	// ---- the event moves: everyone with an answer hears it at once ----
	tomorrow := time.Now().AddDate(0, 0, 1).Format("2006-01-02")
	var moved store.Event
	if code := lars.do("PUT", "/api/planner/events/"+itoa(ev.ID), map[string]any{"day": tomorrow, "part": "avond", "kind": "optreden", "start": "20:00", "place": "Café", "rev": ev.Rev}, &moved); code != 200 {
		t.Fatalf("move = %d", code)
	}
	joris.do("GET", "/api/notices", nil, &ns)
	if len(ns) == 0 || ns[0].Kind != "scene-event" || ns[0].What != "moved" || ns[0].Day != tomorrow {
		t.Fatalf("joris hears of the move: %+v", ns)
	}

	// ---- the host edits it on the event page: description, place, time ----
	before := len(ns)
	if code := put(lars, map[string]any{"rev": ev.Rev, "start": "20:00"}); code != 409 {
		t.Fatalf("stale host form = %d", code)
	}
	delete(settings, "rev")
	if code := put(lars, map[string]any{"scene_rev": 0, "start": "20:00"}); code != 409 {
		t.Fatalf("stale social fields = %d", code)
	}
	delete(settings, "scene_rev")
	if code := put(lars, map[string]any{"start": "25:00"}); code != 400 {
		t.Fatalf("a bad start = %d", code)
	}
	if code := put(lars, map[string]any{"start": "21:30", "blurb": "Blues, funk en soul", "address": "Kerkstraat 2"}); code != 200 {
		t.Fatalf("host edits time and text = %d", code)
	}
	pl, _ := st.Event(ctx, wolven, ev.ID)
	if pl.Start != "21:30" || pl.Day != tomorrow {
		t.Fatalf("the planner event did not move: %+v", pl)
	}
	sc, _, _ := sceneOf(t, lars, ev.ID)
	if sc.Event.Blurb != "Blues, funk en soul" || sc.Event.Address != "Kerkstraat 2" || sc.Event.Start != "21:30" {
		t.Fatalf("event page after the edit = %+v", sc.Event)
	}
	joris.do("GET", "/api/notices", nil, &ns)
	if len(ns) <= before || ns[0].What != "moved" {
		t.Fatalf("a new time: joris hears it moved again: %+v", ns)
	}
	if code := put(sanne, map[string]any{"start": "22:00"}); code != 403 {
		t.Fatalf("a guest moves it = %d, want 403", code)
	}
	if pl, _ := st.Event(ctx, wolven, ev.ID); pl.Start != "21:30" {
		t.Fatalf("a refused move changed the time: %+v", pl)
	}
}

func TestSceneDigest(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "De Wolven")
	koper, _ := st.CreateWorkspace(ctx, "Koperkapel")
	lars := joined(t, ts, st, wolven, "Lars")
	sanne := joined(t, ts, st, koper, "Sanne")
	sanne.do("PUT", "/api/scene/follow/"+itoa(wolven), map[string]bool{"on": true}, nil)
	var counts struct{ Notices int }
	sanne.do("GET", "/api/convs/counts", nil, &counts) // starts the clock
	day := time.Now().AddDate(0, 0, 10).Format("2006-01-02")
	var ev store.Event
	lars.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "optreden"}, &ev)
	lars.do("PUT", "/api/scene/events/"+itoa(ev.ID), map[string]any{"visibility": "hub", "kind": "gig", "region": "Zwolle"}, nil)
	sanne.do("GET", "/api/convs/counts", nil, &counts)
	if counts.Notices != 0 {
		t.Fatal("no digest before the week turns")
	}
	// A week later (the clock set back): one digest naming one new event.
	st.DB.Exec(`UPDATE scene_digests SET last_at = last_at - 8*24*3600*1000`)
	st.DB.Exec(`UPDATE social_events SET created_at = (SELECT last_at FROM scene_digests) + 1000`)
	sanne.do("GET", "/api/convs/counts", nil, &counts)
	var ns []store.BandNotice
	sanne.do("GET", "/api/notices", nil, &ns)
	if counts.Notices != 1 || len(ns) != 1 || ns[0].Kind != "scene-digest" || ns[0].Count != 1 {
		t.Fatalf("digest: %d %+v", counts.Notices, ns)
	}
	sanne.do("GET", "/api/convs/counts", nil, &counts)
	if counts.Notices != 1 {
		t.Fatal("one digest a week")
	}
}

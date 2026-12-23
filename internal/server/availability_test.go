package server

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Availability across bands (docs/BANDS.md §13): event states and the
// automatic answers they give a person in their other bands.

const march = "/planner?from=2027-03-01&to=2027-03-31"

// slotOf finds member's row on a day part in a planner (nil: no answer).
func slotOf(p plan, member int64, day, part string) *store.Availability {
	for i, a := range p.Availability {
		if a.Member == member && a.Day == day && a.Part == part {
			return &p.Availability[i]
		}
	}
	return nil
}

func planIn(t *testing.T, c *client, slug string) plan {
	t.Helper()
	var p plan
	if code := c.do("GET", "/api/b/"+slug+march, nil, &p); code != 200 {
		t.Fatalf("planner %s = %d", slug, code)
	}
	return p
}

func setState(t *testing.T, c *client, slug string, e *store.Event, state string) int {
	t.Helper()
	var out store.Event
	code := c.do("PUT", "/api/b/"+slug+"/planner/events/"+itoa(e.ID)+"/state", map[string]any{"state": state, "rev": e.Rev}, &out)
	if code == 200 {
		*e = out
	}
	return code
}

func TestEventStateMachine(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Wolven")
	slug := slugOf(t, st, ws)
	a := joined(t, ts, st, ws, "Lars")

	// Old clients (no state) still plan a confirmed event.
	var plain store.Event
	if code := a.do("POST", "/api/planner/events", map[string]any{"day": "2027-03-13", "part": "avond", "kind": "repetitie"}, &plain); code != 201 || plain.State != "bevestigd" {
		t.Fatalf("default state: %d %+v", code, plain)
	}
	if code := a.do("POST", "/api/planner/events", map[string]any{"day": "2027-03-14", "part": "avond", "kind": "optreden", "state": "geschrapt"}, nil); code != 400 {
		t.Fatalf("create cancelled = %d", code)
	}
	var e store.Event
	if code := a.do("POST", "/api/planner/events", map[string]any{"day": "2027-03-14", "part": "avond", "kind": "optreden", "state": "voorstel"}, &e); code != 201 || e.State != "voorstel" || e.StateAt == 0 {
		t.Fatalf("proposal: %d %+v", code, e)
	}
	// Each allowed move, and the ones that are not.
	steps := []struct {
		to   string
		code int
	}{
		{"geschrapt", 200}, {"bevestigd", 409}, {"optie", 409}, {"voorstel", 200}, // cancel, then bring back
		{"optie", 200}, {"optie", 409}, {"voorstel", 200}, // release the hold
		{"optie", 200}, {"bevestigd", 200}, {"voorstel", 409}, {"optie", 200}, {"bevestigd", 200}, {"geschrapt", 200},
	}
	for i, s := range steps {
		from := e.State
		if code := setState(t, a, slug, &e, s.to); code != s.code || (code == 200 && e.State != s.to) {
			t.Fatalf("step %d %s → %s = %d (%s)", i, from, s.to, code, e.State)
		}
	}
	// A stale rev gets 409 with the current event; nonsense is 400.
	old := e
	old.Rev--
	var conflict struct {
		Error   string
		Current store.Event
	}
	if code := a.do("PUT", "/api/planner/events/"+itoa(e.ID)+"/state", map[string]any{"state": "voorstel", "rev": old.Rev}, &conflict); code != 409 || conflict.Error != "stale" || conflict.Current.Rev != e.Rev {
		t.Fatalf("stale = %d %+v", code, conflict)
	}
	if code := a.do("PUT", "/api/planner/events/"+itoa(e.ID)+"/state", map[string]any{"state": "vast", "rev": e.Rev}, nil); code != 400 {
		t.Fatalf("bad state = %d", code)
	}
	// The change list names the moves.
	var whats []string
	rows, _ := st.DB.Query(`SELECT what FROM planner_changes WHERE day = '2027-03-14' ORDER BY id`)
	for rows.Next() {
		var w string
		rows.Scan(&w)
		whats = append(whats, w)
	}
	rows.Close()
	if got := strings.Join(whats, " "); got != "voorgesteld geschrapt teruggehaald optie vrijgegeven optie bevestigd optie bevestigd geschrapt" {
		t.Fatalf("changes: %s", got)
	}

	// The calendar feed: no proposals, an optie is tentative, a cancelled one cancelled.
	var o store.Event
	a.do("POST", "/api/planner/events", map[string]any{"day": "2027-03-20", "part": "avond", "kind": "optreden", "state": "optie"}, &o)
	var vs store.Event
	a.do("POST", "/api/planner/events", map[string]any{"day": "2027-03-21", "part": "avond", "kind": "optreden", "state": "voorstel"}, &vs)
	cal := ics("De Wolven", "h", mustEvents(t, st, ws), nil)
	if strings.Contains(cal, "event-"+itoa(vs.ID)+"@") || !strings.Contains(cal, "STATUS:TENTATIVE") || !strings.Contains(cal, "STATUS:CANCELLED") || !strings.Contains(cal, "Optreden (avond) (optie)") {
		t.Fatalf("ics:\n%s", cal)
	}
}

func mustEvents(t *testing.T, st *store.Store, ws int64) []store.Event {
	t.Helper()
	evs, err := st.AllEvents(context.Background(), ws, "2027-01-01")
	if err != nil {
		t.Fatal(err)
	}
	return evs
}

// The De Wolven / De Kraaien journey: Sanne plays in both.
func TestAutoAnswersAcrossBands(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "De Wolven")
	kraaien, _ := st.CreateWorkspace(ctx, "De Kraaien")
	buren, _ := st.CreateWorkspace(ctx, "De Buren")
	derde, _ := st.CreateWorkspace(ctx, "Koperkapel")
	sw, sk, sb := slugOf(t, st, wolven), slugOf(t, st, kraaien), slugOf(t, st, buren)
	sd := slugOf(t, st, derde)
	lars := joined(t, ts, st, wolven, "Lars")   // De Wolven only
	kees := joined(t, ts, st, kraaien, "Kees")  // De Kraaien only
	bram := joined(t, ts, st, buren, "Bram")    // shares nobody
	sanne := joined(t, ts, st, wolven, "Sanne") // both
	if code := joinWith(t, sanne, st, kraaien, "Sanne"); code != 200 {
		t.Fatalf("second band = %d", code)
	}
	if code := joinWith(t, sanne, st, derde, "Sanne"); code != 200 {
		t.Fatalf("third band = %d", code)
	}
	sanneK := meIDin(sanne, sk)
	const day = "2027-03-14"

	// An old hand answer in De Kraaien, before anything was booked.
	if code := sanne.do("PUT", "/api/b/"+sk+"/planner/availability", map[string]any{"day": day, "part": "avond", "answer": "kan"}, nil); code != 204 {
		t.Fatalf("answer = %d", code)
	}
	time.Sleep(3 * time.Millisecond)

	live, stop := stream(t, kees, "k1")
	defer stop()

	// A gig proposed in De Wolven: nothing changes in De Kraaien yet.
	var gig store.Event
	lars.do("POST", "/api/b/"+sw+"/planner/events", map[string]any{"day": day, "part": "avond", "kind": "optreden", "start": "21:00",
		"place": "Paradiso", "note": "Gage 400, soundcheck 18:00", "state": "voorstel"}, &gig)
	if a := slotOf(planIn(t, kees, sk), sanneK, day, "avond"); a == nil || a.Answer != "kan" || a.Auto || len(a.Busy) != 0 {
		t.Fatalf("after proposal: %+v", a)
	}
	// The live ping reaches De Kraaien without naming anything.
	if ev, ok := next(t, live, "changed"); !ok || ev.Topic != "planner" || ev.Path != "" || ev.By != "" || ev.Member != 0 {
		t.Fatalf("ping: %+v %v", ev, ok)
	}

	// Optie: misschien, automatic. By default De Kraaien sees only
	// "bezet": no band id, name or badges, and no card through Sanne (band
	// leader's decision of 20 Dec 2026).
	if code := setState(t, lars, sw, &gig, "optie"); code != 200 {
		t.Fatalf("optie = %d", code)
	}
	a := slotOf(planIn(t, kees, sk), sanneK, day, "avond")
	if a == nil || a.Answer != "misschien" || !a.Auto || len(a.Busy) != 1 || a.Busy[0].Name != "" || a.Busy[0].Band != 0 || a.Busy[0].State != "optie" {
		t.Fatalf("optie, unnamed: %+v", a)
	}
	if res, err := kees.c.Do(mustReq(t, kees, "/api/b/"+sk+march)); err == nil {
		raw, _ := io.ReadAll(res.Body)
		res.Body.Close()
		if strings.Contains(string(raw), "De Wolven") || strings.Contains(string(raw), `"band":`+itoa(wolven)) {
			t.Fatalf("De Kraaien learns where Sanne is busy: %s", raw)
		}
	}
	if code := kees.do("GET", "/api/b/"+sk+"/directory/"+itoa(wolven), nil, nil); code != 404 {
		t.Fatalf("card without the opt-in = %d", code)
	}
	// Sanne herself sees her own band's name in De Kraaien's planner.
	if a := slotOf(planIn(t, sanne, sk), sanneK, day, "avond"); a == nil || len(a.Busy) != 1 || a.Busy[0].Name != "De Wolven" {
		t.Fatalf("own view: %+v", a)
	}
	// Per band, Sanne lets her other bands see "De Wolven" (Ik → Privacy).
	var priv struct {
		BusyNames []store.BusyName `json:"busy_names"`
	}
	want(t, sanne.do("GET", "/api/b/"+sw+"/me/privacy", nil, &priv), 200)
	var wolvenM int64
	for _, b := range priv.BusyNames {
		if b.Band == "De Wolven" {
			wolvenM = b.Member
			if b.On {
				t.Fatal("showing the band name is off by default")
			}
		}
	}
	if len(priv.BusyNames) != 3 || wolvenM == 0 {
		t.Fatalf("privacy lists her three bands: %+v", priv.BusyNames)
	}
	want(t, kees.do("PUT", "/api/b/"+sk+"/me/privacy", map[string]any{"busy_name": map[string]any{"member": wolvenM, "on": true}}, nil), 404)
	want(t, sanne.do("PUT", "/api/b/"+sk+"/me/privacy", map[string]any{"busy_name": map[string]any{"member": wolvenM, "on": true}}, nil), 200)
	a = slotOf(planIn(t, kees, sk), sanneK, day, "avond")
	if a == nil || a.Answer != "misschien" || !a.Auto || a.Hand != "kan" || len(a.Busy) != 1 || a.Busy[0].Name != "De Wolven" || a.Busy[0].Band != wolven || a.Busy[0].State != "optie" {
		t.Fatalf("optie: %+v", a)
	}
	if _, ok := next(t, live, "changed"); !ok {
		t.Fatal("no ping on optie")
	}
	// Only that day part.
	if a := slotOf(planIn(t, kees, sk), sanneK, day, "middag"); a != nil {
		t.Fatalf("middag: %+v", a)
	}
	// Bevestigd gig: kan niet.
	setState(t, lars, sw, &gig, "bevestigd")
	if a := slotOf(planIn(t, kees, sk), sanneK, day, "avond"); a == nil || a.Answer != "niet" || !a.Auto || a.Busy[0].State != "bevestigd" {
		t.Fatalf("bevestigd: %+v", a)
	}

	// Privacy: nothing of the event crosses, only the band and its state.
	res, _ := kees.c.Do(mustReq(t, kees, "/api/b/"+sk+march))
	raw, _ := io.ReadAll(res.Body)
	res.Body.Close()
	for _, leak := range []string{"Paradiso", "21:00", "Gage", "soundcheck", "optreden", "Melkweg", "Lars"} {
		if strings.Contains(string(raw), leak) {
			t.Fatalf("De Kraaien's planner leaks %q: %s", leak, raw)
		}
	}
	// De Wolven's own planner has no automatic answers from De Kraaien (none booked there).
	for _, x := range planIn(t, lars, sw).Availability {
		if x.Auto || len(x.Busy) > 0 {
			t.Fatalf("wolven: %+v", x)
		}
	}
	// A band sharing nobody sees nothing and can't open De Wolven's card;
	// De Kraaien can, and can ask for a channel from it.
	if code := bram.do("GET", "/api/b/"+sb+"/directory/"+itoa(wolven), nil, nil); code != 404 {
		t.Fatalf("stranger card = %d", code)
	}
	var card store.Profile
	if code := kees.do("GET", "/api/b/"+sk+"/directory/"+itoa(wolven), nil, &card); code != 200 || card.Name != "De Wolven" || !card.Shared || card.State != "none" || card.About != "" {
		t.Fatalf("card = %d %+v", code, card)
	}
	if code := bram.do("POST", "/api/b/"+sb+"/connections", map[string]any{"band": wolven}, nil); code != 404 {
		t.Fatalf("stranger connect = %d", code)
	}
	if code := kees.do("POST", "/api/b/"+sk+"/connections", map[string]any{"band": wolven, "note": "Sanne speelt bij ons allebei"}, nil); code != 201 {
		t.Fatalf("connect = %d", code)
	}
	kees.do("GET", "/api/b/"+sk+"/directory/"+itoa(wolven), nil, &card)
	if card.State != "sent" {
		t.Fatalf("after asking: %+v", card)
	}

	// Override: Sanne says "kan" anyway in De Kraaien; it sticks through
	// edits that don't move the gig and through a weaker booking elsewhere.
	time.Sleep(3 * time.Millisecond)
	sanne.do("PUT", "/api/b/"+sk+"/planner/availability", map[string]any{"day": day, "part": "avond", "answer": "kan"}, nil)
	check := func(when, want string, auto, override bool) {
		t.Helper()
		a := slotOf(planIn(t, kees, sk), sanneK, day, "avond")
		if a == nil || a.Answer != want || a.Auto != auto || a.Override != override {
			t.Fatalf("%s: %+v", when, a)
		}
	}
	check("override", "kan", false, true)
	var fresh store.Event
	lars.do("PUT", "/api/b/"+sw+"/planner/events/"+itoa(gig.ID), map[string]any{"day": day, "part": "avond", "kind": "optreden", "place": "Melkweg", "rev": gig.Rev}, &fresh)
	gig = fresh
	check("after an edit in place", "kan", false, true)
	var reh store.Event
	sanne.do("POST", "/api/b/"+sd+"/planner/events", map[string]any{"day": day, "part": "avond", "kind": "repetitie", "state": "optie"}, &reh)
	check("after a weaker booking", "kan", false, true)
	if a := slotOf(planIn(t, kees, sk), sanneK, day, "avond"); len(a.Busy) != 2 {
		t.Fatalf("both bands named: %+v", a.Busy)
	}
	// Clearing the hand answer brings the automatic one back.
	sanne.do("PUT", "/api/b/"+sk+"/planner/availability", map[string]any{"day": day, "part": "avond", "answer": nil}, nil)
	check("cleared", "niet", true, false)
	sanne.do("DELETE", "/api/b/"+sd+"/planner/events/"+itoa(reh.ID), nil, nil)

	// Release: back to voorstel lifts the automatic answer by itself.
	setState(t, lars, sw, &gig, "optie")
	setState(t, lars, sw, &gig, "voorstel")
	if a := slotOf(planIn(t, kees, sk), sanneK, day, "avond"); a != nil {
		t.Fatalf("after release: %+v", a)
	}
	// So does cancelling.
	setState(t, lars, sw, &gig, "bevestigd")
	check("confirmed again", "niet", true, false)
	setState(t, lars, sw, &gig, "geschrapt")
	if a := slotOf(planIn(t, kees, sk), sanneK, day, "avond"); a != nil {
		t.Fatalf("after cancel: %+v", a)
	}

	// A rehearsal elsewhere only hints, even confirmed.
	var r2 store.Event
	lars.do("POST", "/api/b/"+sw+"/planner/events", map[string]any{"day": "2027-03-16", "part": "avond", "kind": "repetitie", "state": "bevestigd"}, &r2)
	if a := slotOf(planIn(t, kees, sk), sanneK, "2027-03-16", "avond"); a == nil || a.Answer != "misschien" || !a.Auto {
		t.Fatalf("rehearsal: %+v", a)
	}
	// An override given before a stronger booking is overtaken by it:
	// moving the gig to a day she said "kan" for counts as a new booking.
	sanne.do("PUT", "/api/b/"+sk+"/planner/availability", map[string]any{"day": "2027-03-20", "part": "avond", "answer": "kan"}, nil)
	time.Sleep(3 * time.Millisecond)
	var g2 store.Event
	lars.do("POST", "/api/b/"+sw+"/planner/events", map[string]any{"day": "2027-03-19", "part": "avond", "kind": "optreden", "state": "bevestigd"}, &g2)
	lars.do("PUT", "/api/b/"+sw+"/planner/events/"+itoa(g2.ID), map[string]any{"day": "2027-03-20", "part": "avond", "kind": "optreden", "rev": g2.Rev}, nil)
	if a := slotOf(planIn(t, kees, sk), sanneK, "2027-03-20", "avond"); a == nil || a.Answer != "niet" || !a.Auto || a.Hand != "kan" {
		t.Fatalf("moved gig: %+v", a)
	}

	// Only bands she is in: when Sanne leaves De Kraaien, nothing shows there.
	st.DB.Exec(`UPDATE members SET removed_at = unixepoch() WHERE id = ?`, sanneK)
	for _, x := range planIn(t, kees, sk).Availability {
		if x.Auto || len(x.Busy) > 0 {
			t.Fatalf("after leaving: %+v", x)
		}
	}
	if code := kees.do("GET", "/api/b/"+sk+"/directory/"+itoa(derde), nil, nil); code != 404 {
		t.Fatalf("card after leaving = %d", code)
	}

	// Mijn agenda carries the states.
	var mine []store.MyEvent
	sanne.do("GET", "/api/me/agenda?from=2027-03-01&to=2027-03-31", nil, &mine)
	states := map[string]string{}
	for _, e := range mine {
		states[e.Day] = e.State
	}
	if states[day] != "geschrapt" || states["2027-03-16"] != "bevestigd" {
		t.Fatalf("agenda: %+v", mine)
	}
}

func mustReq(t *testing.T, c *client, path string) *http.Request {
	t.Helper()
	req, err := http.NewRequest("GET", c.url+path, nil)
	if err != nil {
		t.Fatal(err)
	}
	return req
}

// An aanhang membership elsewhere never makes you "bezet": aanhang only sees
// gigs and is no player there, so it books nothing (tiers x availability).
func TestAutoAnswersIgnoreAanhangBands(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "De Wolven")
	kraaien, _ := st.CreateWorkspace(ctx, "De Kraaien")
	sw, sk := slugOf(t, st, wolven), slugOf(t, st, kraaien)
	lars := joined(t, ts, st, wolven, "Lars")
	kees := joined(t, ts, st, kraaien, "Kees")
	sanne := joined(t, ts, st, kraaien, "Sanne")
	if code := joinWith(t, sanne, st, wolven, "Sanne"); code != 200 {
		t.Fatalf("second band = %d", code)
	}
	sanneK := meIDin(sanne, sk)
	const day = "2027-03-20"
	if code := sanne.do("PUT", "/api/b/"+sk+"/planner/availability", map[string]any{"day": day, "part": "avond", "answer": "kan"}, nil); code != 204 {
		t.Fatalf("answer = %d", code)
	}
	time.Sleep(3 * time.Millisecond)
	var gig store.Event
	lars.do("POST", "/api/b/"+sw+"/planner/events", map[string]any{"day": day, "part": "avond", "kind": "optreden", "state": "bevestigd"}, &gig)
	if a := slotOf(planIn(t, kees, sk), sanneK, day, "avond"); a == nil || !a.Auto || a.Answer != "niet" {
		t.Fatalf("as lid in De Wolven: %+v", a)
	}
	if _, err := st.DB.ExecContext(ctx, `UPDATE members SET tier = 'aanhang' WHERE workspace_id = ? AND id = ?`, wolven, meIDin(sanne, sw)); err != nil {
		t.Fatal(err)
	}
	if a := slotOf(planIn(t, kees, sk), sanneK, day, "avond"); a != nil && (a.Auto || len(a.Busy) != 0) {
		t.Fatalf("as aanhang in De Wolven: %+v", a)
	}
}

func TestOpenAgendaAcrossBands(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	a, _ := st.CreateWorkspace(ctx, "De Wolven")
	b, _ := st.CreateWorkspace(ctx, "Koperkapel")
	wa, wb := slugOf(t, st, a), slugOf(t, st, b)
	alice := joined(t, ts, st, a, "Anna")
	joined(t, ts, st, a, "Cas") // two lids: a band's only lid is not asked (E95)
	ben := joined(t, ts, st, b, "Ben")
	if code := joinWith(t, alice, st, b, "Anna"); code != 200 {
		t.Fatalf("join: %d", code)
	}
	second := meIDin(alice, wb)
	const day = "2027-03-01"
	makeEvent := func(c *client, slug, d, part, start string) store.Event {
		t.Helper()
		var e store.Event
		if code := c.do("POST", "/api/b/"+slug+"/planner/events", map[string]any{"day": d, "part": part, "kind": "optreden", "start": start, "place": "Oefenhok", "state": "bevestigd"}, &e); code != 201 {
			t.Fatalf("event %s %s: %d", slug, d, code)
		}
		return e
	}
	makeEvent(alice, wa, day, "avond", "21:00")
	evening := makeEvent(alice, wa, day, "avond", "19:00")
	afternoon := makeEvent(alice, wa, day, "middag", "14:00")
	other := makeEvent(ben, wb, day, "avond", "20:00")
	edge := makeEvent(ben, wb, "2027-03-31", "avond", "20:00")
	makeEvent(ben, wb, "2027-04-01", "avond", "20:00")
	makeEvent(ben, wb, "2027-02-28", "avond", "20:00")
	cancelled := makeEvent(ben, wb, "2027-03-14", "avond", "20:00")
	if code := setState(t, ben, wb, &cancelled, "geschrapt"); code != 200 {
		t.Fatalf("cancel: %d", code)
	}
	const path = "/api/me/agenda?open=" + day
	expect := func(c *client, want ...store.Event) {
		t.Helper()
		var got []store.AgendaAsk
		if code := c.do("GET", path, nil, &got); code != 200 || len(got) != len(want) {
			t.Fatalf("agenda %d: %+v, want %d", code, got, len(want))
		}
		for i, e := range want {
			if got[i].ID != e.ID || got[i].Slug == "" || got[i].Band == "" || got[i].Day != e.Day || got[i].Part != e.Part {
				t.Fatalf("ask %d: %+v want %d", i, got[i], e.ID)
			}
		}
	}
	expect(alice, afternoon, evening, other, edge)
	expect(ben, other, edge)
	if code := alice.do("GET", "/api/me/agenda?open=2027-02-30", nil, nil); code != 400 {
		t.Fatalf("bad date: %d", code)
	}
	// Hand answers are scoped to one band and day part. Automatic busy
	// markers from the other band never answer a question on my behalf.
	if code := alice.do("PUT", "/api/b/"+wa+"/planner/availability", map[string]any{"day": day, "part": "avond", "answer": "kan"}, nil); code != 204 {
		t.Fatalf("answer: %d", code)
	}
	expect(alice, afternoon, other, edge)
	var band struct{ Asks []store.OpenAsk }
	if code := alice.do("GET", "/api/b/"+wa+"/planner/open?today="+day, nil, &band); code != 200 || len(band.Asks) != 1 || band.Asks[0].Event != afternoon.ID {
		t.Fatalf("band list: %d %+v", code, band)
	}
	for _, tier := range []string{"invaller", "aanhang", "wacht", "lid"} {
		if _, err := st.DB.Exec("UPDATE members SET tier=? WHERE id=?", tier, second); err != nil {
			t.Fatal(err)
		}
		if tier == "lid" {
			expect(alice, afternoon, other, edge)
		} else {
			// An invaller with no line-up and no end date is not asked (G26 Q4).
			expect(alice, afternoon)
		}
		if tier == "invaller" {
			// Up to her end date she is (askedRule): the 1st, not the 31st.
			if _, err := st.DB.Exec("UPDATE members SET invaller_until='2027-03-01' WHERE id=?", second); err != nil {
				t.Fatal(err)
			}
			expect(alice, afternoon, other)
			if _, err := st.DB.Exec("UPDATE members SET invaller_until=NULL WHERE id=?", second); err != nil {
				t.Fatal(err)
			}
		}
	}
	if _, err := st.DB.Exec("UPDATE members SET removed_at=unixepoch() WHERE id=?", second); err != nil {
		t.Fatal(err)
	}
	expect(alice, afternoon)
	expect(ben) // Ben is now his band's only lid: he is the band, nobody asks him (E95)
}

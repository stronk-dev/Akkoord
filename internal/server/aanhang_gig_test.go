package server

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Aanhang see the gig whole (A1 3E, F3). The partner of the singer asks
// "where exactly, what time" before every gig. Their Agenda reads the
// planner, which already carries the gig's public details; it now also says
// whether they can say they come (the gig is shared with the aanhang as a
// scene event, and their own answer), where the night's watch link is (Live
// on for an audience they belong to), and the gig alone is a calendar entry.
// Nothing beyond what aanhang may read: no note, contact, phone, soundcheck
// notes or a gig the band did not confirm.
func TestAanhangSeeTheGigWhole(t *testing.T) {
	f := broadcastSetup(t)
	ctx := t.Context()
	joris := joined(t, f.ts, f.st, f.ws, "Joris")
	setTierDB(t, f.st, joris, "aanhang")
	day := time.Now().AddDate(0, 0, 4).Format(time.DateOnly)
	plan := func(kind, place string, details map[string]string) store.Event {
		var ev store.Event
		want(t, f.host.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "start": "21:00", "kind": kind, "state": "bevestigd",
			"place": place, "note": "gage 300 contant", "details": details}, &ev), 201)
		return ev
	}
	gig := plan("optreden", "De Werf", map[string]string{"doors": "20:00", "address": "Werfkade 4, Utrecht", "soundcheck": "18:30",
		"contact": "Kees Bakker", "phone": "0612345678", "notes": "kleedkamer achter"})
	plain := plan("optreden", "Café De Hoek", map[string]string{"address": "Hoekstraat 1"})
	reh := plan("repetitie", "Oefenhok", nil)
	want(t, f.host.do("PUT", "/api/scene/events/"+itoa(gig.ID), map[string]any{"visibility": "aanhang", "kind": "gig"}, nil), 200)
	want(t, f.host.do("PUT", "/api/live/events/"+itoa(gig.ID), map[string]any{"enabled": true, "audience": "aanhang"}, nil), 200)
	key := f.st.NightWatchKey(ctx, gig.ID)
	if key == "" {
		t.Fatal("no watch link for a gig with Live on")
	}

	type row struct {
		ID      int64             `json:"id"`
		Details map[string]string `json:"details"`
		RSVP    *struct {
			Mine string `json:"mine"`
		} `json:"rsvp"`
		Watch string `json:"watch"`
	}
	planner := func() (map[int64]row, string) {
		code, body := raw(t, joris, "/api/planner?from="+time.Now().Format(time.DateOnly)+"&to="+time.Now().AddDate(0, 0, 30).Format(time.DateOnly))
		want(t, code, 200)
		var p struct{ Events []row }
		if err := json.Unmarshal([]byte(body), &p); err != nil {
			t.Fatal(err)
		}
		out := map[int64]row{}
		for _, e := range p.Events {
			out[e.ID] = e
		}
		return out, body
	}
	rows, body := planner()
	g, ok := rows[gig.ID]
	if !ok {
		t.Fatalf("the gig is not in aanhang's planner: %s", body)
	}
	if g.Details["address"] != "Werfkade 4, Utrecht" || g.Details["doors"] != "20:00" {
		t.Errorf("aanhang's planner lacks the address or doors: %v", g.Details)
	}
	if g.RSVP == nil || g.RSVP.Mine != "" {
		t.Errorf("a gig shared with the aanhang offers Kom je? (no answer yet): %+v", g.RSVP)
	}
	if g.Watch != "/kijken/"+key {
		t.Errorf("watch = %q, want /kijken/%s", g.Watch, key)
	}
	if p := rows[plain.ID]; p.RSVP != nil || p.Watch != "" {
		t.Errorf("a gig not shared and without Live offers no Kom je? or watch link: %+v", p)
	}
	if _, ok := rows[reh.ID]; ok {
		t.Error("a rehearsal in aanhang's planner")
	}
	for _, leak := range []string{"Kees Bakker", "0612345678", "kleedkamer", "gage 300"} {
		if strings.Contains(body, leak) {
			t.Errorf("aanhang's planner carries %q", leak)
		}
	}

	// The gig alone as a calendar entry: the band feed's UID, its public details, nothing else.
	code, cal := raw(t, joris, "/api/planner/events/"+itoa(gig.ID)+"/ics")
	want(t, code, 200)
	cal = strings.ReplaceAll(cal, "\r\n ", "") // unfold
	for _, w := range []string{"BEGIN:VCALENDAR", "UID:event-" + itoa(gig.ID) + "@", "LOCATION:De Werf", "Deuren 20:00", "Werfkade 4\\, Utrecht", "STATUS:CONFIRMED"} {
		if !strings.Contains(cal, w) {
			t.Errorf("the gig's .ics lacks %q:\n%s", w, cal)
		}
	}
	for _, leak := range []string{"Kees Bakker", "0612345678", "kleedkamer", "gage 300", "Setlijst"} {
		if strings.Contains(cal, leak) {
			t.Errorf("the gig's .ics for aanhang carries %q", leak)
		}
	}
	if strings.Count(cal, "BEGIN:VEVENT") != 1 {
		t.Errorf("the gig's .ics holds more than that gig:\n%s", cal)
	}
	if code, _ := raw(t, joris, "/api/planner/events/"+itoa(reh.ID)+"/ics"); code != 404 {
		t.Errorf("a rehearsal's .ics for aanhang = %d, want 404", code)
	}
	if code, _ := raw(t, f.visitor, "/api/planner/events/"+itoa(gig.ID)+"/ics"); code != 404 {
		t.Errorf("another band's member reads the gig's .ics: %d", code)
	}

	// Kom je? Ik kom: the scene RSVP as publiek; the planner shows the answer.
	want(t, joris.do("PUT", "/api/scene/events/"+itoa(gig.ID)+"/rsvp", map[string]any{"category": "publiek"}, nil), 200)
	if rows, _ := planner(); rows[gig.ID].RSVP == nil || rows[gig.ID].RSVP.Mine != "going" {
		t.Errorf("after Ik kom: rsvp = %+v, want going", rows[gig.ID].RSVP)
	}
	want(t, joris.do("DELETE", "/api/scene/events/"+itoa(gig.ID)+"/rsvp", nil, nil), 204)
	if rows, _ := planner(); rows[gig.ID].RSVP == nil || rows[gig.ID].RSVP.Mine != "" {
		t.Errorf("after Toch niet: rsvp = %+v, want open again", rows[gig.ID].RSVP)
	}

	// Live for the band only: no watch link for aanhang.
	var lo struct{ Settings struct{ Rev int64 } }
	want(t, f.host.do("GET", "/api/live/options?event="+itoa(gig.ID), nil, &lo), 200)
	want(t, f.host.do("PUT", "/api/live/events/"+itoa(gig.ID), map[string]any{"enabled": true, "audience": "band", "rev": lo.Settings.Rev}, nil), 200)
	if rows, _ := planner(); rows[gig.ID].Watch != "" {
		t.Errorf("a stream for the band only gives aanhang a watch link: %q", rows[gig.ID].Watch)
	}
}

// A2 BC-27: Nee to Kom je kijken? is kept on the server, so the question
// does not come back on the fan's next device; Ja afterwards clears it. The
// question is worded for the audience, not as the members' availability.
func TestAanhangNeeStaysOnTheServer(t *testing.T) {
	f := broadcastSetup(t)
	joris := joined(t, f.ts, f.st, f.ws, "Joris")
	setTierDB(t, f.st, joris, "aanhang")
	day := time.Now().AddDate(0, 0, 4).Format(time.DateOnly)
	var gig store.Event
	want(t, f.host.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "start": "21:00", "kind": "optreden", "state": "bevestigd", "place": "De Werf"}, &gig), 201)
	want(t, f.host.do("PUT", "/api/scene/events/"+itoa(gig.ID), map[string]any{"visibility": "aanhang", "kind": "gig"}, nil), 200)
	asked := func() string {
		t.Helper()
		var out startOut
		want(t, joris.do("GET", "/api/me/start", nil, &out), 200)
		for _, x := range out.Todo {
			if x.Kind == "rsvp" && x.RSVP != nil && x.RSVP.Event == gig.ID {
				return x.Title
			}
		}
		return ""
	}
	if q := asked(); !strings.HasPrefix(q, "Kom je kijken ") {
		t.Fatalf("Kom je kijken? = %q", q)
	}
	want(t, joris.do("DELETE", "/api/scene/events/"+itoa(gig.ID)+"/rsvp", nil, nil), 204)
	if q := asked(); q != "" {
		t.Fatalf("Nee did not stay: %q", q)
	}
	// Begin hier's *Zeg of je komt* is answered by a Nee as much as by a Ja.
	var begin struct {
		Begin *startBegin `json:"begin"`
	}
	want(t, joris.do("GET", "/api/me/start", nil, &begin), 200)
	if begin.Begin == nil {
		t.Fatal("no Begin hier for the aanhang")
	}
	for _, r := range begin.Begin.Rows {
		if r.Kind == "begin_rsvp" && !r.Done {
			t.Fatal("Begin hier still asks Zeg of je komt after Nee")
		}
	}
	count := func(q string) (n int) {
		t.Helper()
		if err := f.st.DB.QueryRow(q, gig.ID).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	if n := count(`SELECT count(*) FROM event_rsvps WHERE event_id = ?`); n != 0 {
		t.Fatalf("Nee took a seat: %d rsvps", n)
	}
	want(t, joris.do("PUT", "/api/scene/events/"+itoa(gig.ID)+"/rsvp", map[string]any{"category": "publiek"}, nil), 200)
	if n := count(`SELECT count(*) FROM event_rsvp_declines WHERE event_id = ?`); n != 0 {
		t.Fatal("Ja after Nee kept the decline")
	}
}

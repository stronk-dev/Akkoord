package server

import (
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// A night hosted by a person, without a band (leader 22 Dec 2026, P0-37):
// it reaches the public agenda when its host ticks Openbaar, under the same
// probation, plan and server switch as a band's event.
func TestPersonalNightOpenbaar(t *testing.T) {
	ts, st := setup(t)
	ctx := t.Context()
	ws, _ := st.CreateWorkspace(ctx, "De Maan")
	host := joined(t, ts, st, ws, "Iris")
	want(t, host.do("PUT", "/api/me/muzikantkaart", map[string]any{"on": true, "name": "Iris", "instruments": []string{"bas"}, "region": "utrecht"}, nil), 200)
	endMembership(t, st, host)
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := st.DB.Exec(q, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec("UPDATE accounts SET probation_off=unixepoch()")
	day := time.Now().AddDate(0, 0, 3).Format(time.DateOnly)
	data := map[string]any{"visibility": "hub", "day": day, "part": "avond", "start": "20:00", "region": "utrecht", "venue": "Café De Hoek", "city": "Zeist",
		"address": "Kade 12", "kind": "jam", "blurb": "Iedereen welkom", "instruments": map[string]int{"gitaar": 2}, "public": true}
	var e store.SceneEvent
	want(t, host.do("POST", "/api/scene/avonden", data, &e), 201)
	if !e.Public {
		t.Fatalf("Openbaar not saved on create: %+v", e)
	}
	var offer struct {
		PublicAgenda bool `json:"public_agenda"`
	}
	want(t, host.do("GET", "/api/scene/events/"+itoa(e.ID), nil, &offer), 200)
	if !offer.PublicAgenda {
		t.Fatal("host is not offered Openbaar")
	}
	listed := func() (bool, string) {
		t.Helper()
		_, body, _ := pubGet(t, ts.URL+"/uitagenda", nil)
		return strings.Contains(body, `id="e`+itoa(e.ID)+`"`), body
	}
	on, body := listed()
	if !on || !strings.Contains(body, "Iris") || !strings.Contains(body, "Iedereen welkom") || !strings.Contains(body, `href="/uitagenda/`+itoa(e.ID)+`#meespelen"`) {
		t.Fatal("person-hosted night missing from /uitagenda")
	}
	for _, private := range []string{"Kade 12", "Café De Hoek"} {
		if strings.Contains(body, private) {
			t.Fatalf("public agenda shows %q", private)
		}
	}
	_, feed, _ := pubGet(t, ts.URL+"/uitagenda.ics", nil)
	if !strings.Contains(feed, "Iris") || strings.Contains(feed, "Kade 12") {
		t.Fatal("iCal feed")
	}

	// The same probation as bands: a host back in probation, or frozen, is off the agenda.
	exec("UPDATE accounts SET probation_off=NULL,created_at=unixepoch() WHERE id=?", account(host))
	if on, _ := listed(); on {
		t.Fatal("listed while the host is in probation")
	}
	want(t, host.do("GET", "/api/scene/events/"+itoa(e.ID), nil, &offer), 200)
	if offer.PublicAgenda {
		t.Fatal("Openbaar offered during probation")
	}
	var shown struct{ Event store.SceneEvent }
	want(t, host.do("GET", "/api/scene/events/"+itoa(e.ID), nil, &shown), 200)
	if shown.Event.Public {
		t.Fatal("the page says Openbaar while the night is not listed")
	}
	exec("UPDATE accounts SET probation_off=unixepoch() WHERE id=?", account(host))
	exec("UPDATE accounts SET frozen_until=unixepoch()+3600 WHERE id=?", account(host))
	if on, _ := listed(); on {
		t.Fatal("listed while the host is frozen")
	}
	exec("UPDATE accounts SET frozen_until=NULL WHERE id=?", account(host))
	// The basis plan without public pages: off the agenda, and not offered.
	exec("UPDATE plans SET may_public=0 WHERE key='basis'")
	if on, _ := listed(); on {
		t.Fatal("listed while the basis plan has no public pages")
	}
	exec("UPDATE plans SET may_public=1 WHERE key='basis'")
	if on, _ := listed(); !on {
		t.Fatal("not listed again")
	}
	// Unticking takes it off; a cancelled night says so.
	var cur store.SceneEvent
	want(t, host.do("GET", "/api/scene/events/"+itoa(e.ID), nil, &struct{ Event *store.SceneEvent }{&cur}), 200)
	data["public"] = false
	data["rev"], data["scene_rev"] = cur.Rev, cur.SceneRev
	want(t, host.do("PUT", "/api/scene/avonden/"+itoa(e.ID), data, &cur), 200)
	if on, _ := listed(); on || cur.Public {
		t.Fatal("unticked night still listed")
	}
}

// personalNight: the broadcast fixture's host, without a band, hosts a
// public open jam tonight; the member is signed up and going.
func personalNight(t *testing.T, public bool) (*broadcastFixture, store.SceneEvent) {
	t.Helper()
	f := broadcastSetup(t)
	f.exec("UPDATE accounts SET probation_off=unixepoch()")
	for _, c := range []*client{f.host, f.member, f.visitor} {
		want(t, c.do("PUT", "/api/me/muzikantkaart", map[string]any{"on": true, "name": map[*client]string{f.host: "Noor", f.member: "Lars", f.visitor: "Piet"}[c], "instruments": []string{"bas"}, "region": "utrecht"}, nil), 200)
	}
	endMembership(t, f.st, f.host)
	data := map[string]any{"visibility": "hub", "day": time.Now().Format(time.DateOnly), "part": "avond", "start": "20:00", "region": "utrecht", "venue": "Het Podium", "city": "Zeist", "kind": "open", "public": public}
	var ev store.SceneEvent
	want(t, f.host.do("POST", "/api/scene/avonden", data, &ev), 201)
	want(t, f.member.do("PUT", "/api/scene/events/"+itoa(ev.ID)+"/rsvp", map[string]any{"category": "publiek", "show_name": true}, nil), 200)
	return f, ev
}

// The host of a night without a band may stream it Openbaar, with the
// rights tick, while the night is on the public agenda (the live public
// cap); never during probation.
func TestPersonalNightLivePublic(t *testing.T) {
	f, ev := personalNight(t, true)
	settings := "/api/live/events/" + itoa(ev.ID)
	var o broadcastOptions
	want(t, f.host.do("GET", "/api/live/options?event="+itoa(ev.ID), nil, &o), 200)
	if o.Choices["public"] != "" || o.Settings.Audience != "public" {
		t.Fatalf("Openbaar not offered on a public night: %+v", o.Choices)
	}
	want(t, f.host.do("PUT", settings, map[string]any{"enabled": true, "audience": "public", "record": true, "replay": "30d"}, nil), 200)
	in := map[string]any{"event": ev.ID, "audience": "public", "notice": true, "record": true, "replay": "30d"}
	want(t, f.host.do("POST", streams, in, nil), 403) // no rights tick
	in["rights"] = true
	p := f.create(in)
	f.fake.Signal(true, 3)
	f.poll(p.ID, "live")
	rows := f.s.publicLiveRows(t.Context(), 0, 0)
	if len(rows) != 1 || rows[0].Event != ev.ID || rows[0].Title != "Noor" || rows[0].Band != 0 {
		t.Fatalf("public listing %+v", rows)
	}
	var g publicLiveGrant
	want(t, f.guest.do("POST", "/api/kijken/"+rows[0].Key+"/play?protocol=HLS", nil, &g), 200)
	if !strings.Contains(g.URL, "fwjwt=") || g.Replay {
		t.Fatalf("anonymous grant %+v", g)
	}
	// The host back in probation: off the public listing, no anonymous grant.
	f.exec("UPDATE accounts SET probation_off=NULL,admin_at=NULL,created_at=unixepoch() WHERE id=?", account(f.host))
	if rows := f.s.publicLiveRows(t.Context(), 0, 0); len(rows) != 0 {
		t.Fatalf("listed during probation %+v", rows)
	}
	want(t, f.guest.do("POST", "/api/kijken/"+rows[0].Key+"/play", nil, nil), 404)
	f.exec("UPDATE accounts SET probation_off=unixepoch() WHERE id=?", account(f.host))
	want(t, f.host.do("POST", p.path()+"/stop", nil, nil), 200)
	f.poll(p.ID, "ended")
	// The replay: the host may stop it.
	want(t, f.member.do("DELETE", p.path()+"/replay", nil, nil), 404)
	want(t, f.host.do("DELETE", p.path()+"/replay", nil, nil), 204)
}

// A night that is not Openbaar caps its stream at Scene.
func TestPersonalNightLiveCap(t *testing.T) {
	f, ev := personalNight(t, false)
	var o broadcastOptions
	want(t, f.host.do("GET", "/api/live/options?event="+itoa(ev.ID), nil, &o), 200)
	if o.Choices["public"] == "" || o.Settings.Audience != "hub" {
		t.Fatalf("Openbaar offered on a night that is not public: %+v", o.Choices)
	}
	want(t, f.host.do("PUT", "/api/live/events/"+itoa(ev.ID), map[string]any{"enabled": true, "audience": "public"}, nil), 403)
}

// The host names a co-host among who is going; that person may start the
// stream, Openbaar included, and only the host changes the settings.
func TestPersonalNightCoHost(t *testing.T) {
	f, ev := personalNight(t, true)
	settings := "/api/live/events/" + itoa(ev.ID)
	options := "/api/live/options?event=" + itoa(ev.ID)
	want(t, f.member.do("GET", options, nil, nil), 404) // not a co-host yet
	var o broadcastOptions
	want(t, f.host.do("GET", options, nil, &o), 200)
	if len(o.CoHosts) != 1 || o.CoHosts[0].Name != "Lars" || o.CoHost != 0 {
		t.Fatalf("co-host choices %+v", o.CoHosts)
	}
	want(t, f.host.do("PUT", settings, map[string]any{"enabled": true, "audience": "public", "cohost": 999999}, nil), 400)
	want(t, f.host.do("PUT", settings, map[string]any{"enabled": true, "audience": "public", "cohost": o.CoHosts[0].ID}, nil), 200)
	want(t, f.host.do("GET", options, nil, &o), 200)
	if o.CoHost != o.CoHosts[0].ID {
		t.Fatal("co-host not kept")
	}
	var co broadcastOptions
	want(t, f.member.do("GET", options, nil, &co), 200)
	if !co.IsCoHost || len(co.CoHosts) != 0 || co.Choices["public"] != "" {
		t.Fatalf("co-host options %+v", co)
	}
	var home broadcastOptions
	want(t, f.member.do("GET", "/api/live/options", nil, &home), 200)
	if !func() bool {
		for _, c := range home.Events {
			if c.ID == ev.ID && c.Band == "Noor" {
				return true
			}
		}
		return false
	}() {
		t.Fatalf("co-host start choices %+v", home.Events)
	}
	want(t, f.member.do("PUT", settings, map[string]any{"enabled": true, "rev": 1}, nil), 403)
	want(t, f.visitor.do("POST", streams, map[string]any{"event": ev.ID, "notice": true}, nil), 404)
	var p publisher
	want(t, f.member.do("POST", streams, map[string]any{"event": ev.ID, "audience": "public", "rights": true, "notice": true}, &p), 201)
	f.fake.Signal(true, 1)
	f.poll(p.ID, "live")
	rows := f.s.publicLiveRows(t.Context(), 0, 0)
	if len(rows) != 1 || rows[0].Title != "Noor" {
		t.Fatalf("co-host stream not public %+v", rows)
	}
	want(t, f.host.do("POST", streams, map[string]any{"event": ev.ID, "audience": "hub", "notice": true}, nil), 409) // one stream per night
	// Signing off ends the co-host's right to stream.
	want(t, f.member.do("DELETE", "/api/scene/events/"+itoa(ev.ID)+"/rsvp", nil, nil), 204)
	want(t, f.guest.do("POST", "/api/kijken/"+rows[0].Key+"/play", nil, nil), 404)
	f.poll(p.ID, "ended")
	want(t, f.member.do("POST", streams, map[string]any{"event": ev.ID, "notice": true}, nil), 404)
	// Clearing the co-host.
	want(t, f.member.do("PUT", "/api/scene/events/"+itoa(ev.ID)+"/rsvp", map[string]any{"category": "publiek", "show_name": true}, nil), 200)
	want(t, f.host.do("PUT", settings, map[string]any{"enabled": true, "audience": "public", "rev": 1, "cohost": 0}, nil), 200)
	want(t, f.member.do("POST", streams, map[string]any{"event": ev.ID, "notice": true}, nil), 404)
	// A band event has no co-host.
	want(t, f.member.do("PUT", "/api/live/events/"+itoa(f.event), map[string]any{"enabled": true, "cohost": 1}, nil), 400)
}

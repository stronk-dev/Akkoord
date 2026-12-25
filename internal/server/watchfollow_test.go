package server

import (
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// A public stream turns a viewer into a follower (M49, A2 PUB-3; band
// leader's decision of 25 Dec 2026, R2-1): signed out, the page offers
// Volgen per e-mail first and "Heb je al een account? Log in" second,
// before, during and after the stream; before it, the night goes into one's
// own calendar (.ics with the zone); the form comes back to the stream.
func TestWatchFollowMailFirst(t *testing.T) {
	e := &mailEnvT{clock: &atomic.Int64{}, box: &mailBox{}}
	e.at(time.Now())
	f := broadcastSetup(t, WithPublicURL("https://akkoord.example"), withMailTest(e.box.send, nil, func() time.Time { return time.UnixMilli(e.clock.Load()) }))
	e.st, e.m = f.st, f.s.mail
	e.m.quiet = false
	f.exec("UPDATE accounts SET probation_off=unixepoch()")
	e.relayOn(t, f.host, "smtp.example.org", 587, "starttls")
	var st struct{ Rev int64 }
	want(t, f.host.do("GET", "/api/admin/mail", nil, &st), 200)
	want(t, f.host.do("PUT", "/api/admin/mail", map[string]any{"rev": st.Rev, "fans": true}, nil), 200)
	id := itoa(f.event)
	f.exec("UPDATE events SET start=? WHERE id=?", "21:00", f.event)
	want(t, f.host.do("PUT", "/api/band/page", map[string]any{"region": "utrecht", "public": map[string]bool{"on": true, "gigs": true, "takes": true}}, nil), 200)
	want(t, f.host.do("PUT", "/api/scene/events/"+id, map[string]any{"visibility": "hub", "kind": "jam", "region": "utrecht", "blurb": "Open podium", "instruments": map[string]int{"gitaar": 2}, "public": true}, nil), 200)
	want(t, f.host.do("PUT", "/api/live/events/"+id, map[string]any{"enabled": true, "audience": "public", "record": true, "replay": "30d"}, nil), 200)
	var o broadcastOptions
	want(t, f.host.do("GET", "/api/live/options?event="+id, nil, &o), 200)
	link, slug := o.Watch, pageSlug(t, f)
	key := strings.TrimPrefix(link, "/kijken/")
	first := func(when string) string {
		t.Helper()
		code, body, _ := pubGet(t, f.ts.URL+link, map[string]string{"Accept-Language": "nl"})
		form := strings.Index(body, `id="volgForm" method="post" action="/p/`+slug+`/volgen?w=`+key+`"`)
		account := strings.Index(body, `Heb je al een account? <a href="/live/k-`)
		if code != 200 || form < 0 || account < form {
			t.Fatalf("%s: mail follow is not first: %d %s", when, code, body)
		}
		return body
	}
	body := first("before")
	if !strings.Contains(body, `href="/kijken/ics/`+key+`" data-ics`) || strings.Contains(body, "Volgen (met account)<") {
		t.Fatalf("before: no calendar, or the old account door: %s", body)
	}
	code, ics, h := pubGet(t, f.ts.URL+"/kijken/ics/"+key, nil)
	if code != 200 || !strings.HasPrefix(h.Get("Content-Type"), "text/calendar") || !strings.Contains(ics, "BEGIN:VTIMEZONE") || !strings.Contains(ics, "DTSTART;TZID=") || !strings.Contains(ics, "T210000") || !strings.Contains(ics, "/kijken/"+key) {
		t.Fatalf("poster .ics: %d %s", code, ics)
	}
	// The form comes back to the stream, with the same answer for everyone.
	n := len(e.box.all())
	code, loc := followPost(t, f.ts.URL, "/p/"+slug+"/volgen?w="+key, "fan@example.org", url.Values{"lang": {"nl"}})
	if code != 303 || loc != link+"?volgen=verstuurd#volgen" {
		t.Fatalf("follow from the stream = %d %q", code, loc)
	}
	e.box.wait(t, n+1)
	if _, body, _ := pubGet(t, f.ts.URL+loc, nil); !strings.Contains(body, `id="volgSent"`) {
		t.Fatalf("no confirmation on the stream page: %s", body)
	}
	// During the stream.
	p := f.create(map[string]any{"event": f.event, "audience": "public", "record": true, "replay": "30d", "rights": true, "notice": true})
	f.fake.Signal(true, 2)
	f.poll(p.ID, "live")
	first("during")
	// Signed in: the account's own follow, no mail form, and the chat notice
	// knows the viewer is signed in.
	_, inside, _ := f.visitor.raw("GET", link, nil, nil)
	if strings.Contains(string(inside), `id="volgForm"`) || !strings.Contains(string(inside), "data-viewer") {
		t.Fatalf("signed in: %s", inside)
	}
	// After it (Terugkijken), and once the replay is gone (Afgelopen).
	want(t, f.host.do("POST", p.path()+"/stop", nil, nil), 200)
	f.s.fwTick(t.Context())
	first("replay")
	f.exec("UPDATE live_streams SET replay_until=1 WHERE id=?", p.ID)
	if body := first("ended"); !strings.Contains(body, `href="/p/`+slug+`" data-page`) {
		t.Fatalf("ended: no way on: %s", body)
	}
}

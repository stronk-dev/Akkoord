package server

import (
	"net/http"
	"strings"
	"testing"
)

func pageSlug(t *testing.T, f *broadcastFixture) string {
	t.Helper()
	var v struct {
		URL string `json:"public_url"`
	}
	want(t, f.host.do("GET", "/api/band/page", nil, &v), 200)
	return strings.TrimPrefix(v.URL, "/p/")
}

func watchState(t *testing.T, c *client, link string) string {
	t.Helper()
	var v struct{ State, Path string }
	if code := c.do("GET", "/api"+link+"/status", nil, &v); code != 200 {
		return itoa(int64(code))
	}
	return v.State
}

// One watch link per night (P0-32): made when Live is switched on, it shows
// Komend, Nu live, Terugkijken and Afgelopen at the same address, with a
// preview card, and repeats the audience check on every request.
func TestWatchLinkNight(t *testing.T) {
	f := broadcastSetup(t)
	f.exec("UPDATE accounts SET probation_off=unixepoch()")
	id := itoa(f.event)
	options := "/api/live/options?event=" + id
	var o broadcastOptions
	want(t, f.host.do("GET", options, nil, &o), 200)
	if o.Watch != "" {
		t.Fatal("a watch link before Live is on")
	}
	want(t, f.host.do("PUT", "/api/band/page", map[string]any{"region": "utrecht", "public": map[string]bool{"on": true, "gigs": true, "takes": true}}, nil), 200)
	want(t, f.host.do("PUT", "/api/scene/events/"+id, map[string]any{"visibility": "hub", "kind": "jam", "region": "utrecht", "address": "Kerkstraat 12", "blurb": "Open podium", "instruments": map[string]int{"gitaar": 2}, "public": true}, nil), 200)
	want(t, f.host.do("PUT", "/api/live/events/"+id, map[string]any{"enabled": true, "audience": "public", "record": true, "replay": "30d"}, nil), 200)
	want(t, f.host.do("GET", options, nil, &o), 200)
	link := o.Watch
	if !strings.HasPrefix(link, "/kijken/") || len(link) != len("/kijken/")+32 {
		t.Fatalf("watch link %q", link)
	}
	// Komend, for anyone, with a preview card and no private details.
	if s := watchState(t, f.guest, link); s != watchUpcoming {
		t.Fatalf("before the stream: %s", s)
	}
	code, body, _ := pubGet(t, f.ts.URL+link, map[string]string{"User-Agent": "WhatsApp/2.23"})
	for _, w := range []string{"data-countdown", `property="og:title" content="De Poolster · `, `property="og:image" content="` + f.ts.URL + "/kijken/kaart/", `name="twitter:card"`, "data-share"} {
		if code != 200 || !strings.Contains(body, w) {
			t.Fatalf("Komend page lacks %q: %d %s", w, code, body)
		}
	}
	if strings.Contains(body, "Kerkstraat") || strings.Contains(body, "Noor") {
		t.Fatal("private details on the public page")
	}
	// The old poster address leads to the one link.
	res, err := (&http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}).Get(f.ts.URL + "/kijken/agenda/" + id)
	if err != nil || res.StatusCode != 302 || res.Header.Get("Location") != link {
		t.Fatalf("old poster: %v %v", res, err)
	}
	res.Body.Close()
	// The public band page and the agenda link the same address.
	for _, page := range []string{"/p/" + pageSlug(t, f), "/uitagenda"} {
		_, b, _ := pubGet(t, f.ts.URL+page, nil)
		if !strings.Contains(b, `href="`+link+`"`) {
			t.Fatalf("%s does not link the watch link", page)
		}
	}
	// Nu live: the stream plays on the same address under its own key.
	p := f.create(map[string]any{"event": f.event, "audience": "public", "record": true, "replay": "30d", "rights": true, "notice": true})
	f.fake.Signal(true, 2)
	f.poll(p.ID, "live")
	if s := watchState(t, f.guest, link); s != watchLive {
		t.Fatalf("during the stream: %s", s)
	}
	key := f.st.StreamPublicKey(t.Context(), p.ID)
	_, body, _ = pubGet(t, f.ts.URL+link, nil)
	if !strings.Contains(body, `data-key="`+key+`"`) || !strings.Contains(body, `id="watch"`) || !strings.Contains(body, `property="og:url" content="`+f.ts.URL+link+`"`) {
		t.Fatalf("live page: %s", body)
	}
	var detail map[string]any
	want(t, f.host.do("GET", p.path(), nil, &detail), 200)
	if detail["link"] != link {
		t.Fatalf("the streamer screen has no link: %v", detail["link"])
	}
	// Terugkijken after the stream, Afgelopen once the replay is gone.
	want(t, f.host.do("POST", p.path()+"/stop", nil, nil), 200)
	f.s.fwTick(t.Context())
	if s := watchState(t, f.guest, link); s != watchReplay {
		t.Fatalf("after the stream: %s", s)
	}
	f.exec("UPDATE live_streams SET replay_until=1 WHERE id=?", p.ID)
	if s := watchState(t, f.guest, link); s != watchEnded {
		t.Fatalf("without a replay: %s", s)
	}
	code, body, _ = pubGet(t, f.ts.URL+link, nil)
	if code != 200 || !strings.Contains(body, "data-still") || !strings.Contains(body, `href="/p/`+pageSlug(t, f)+`" data-page`) {
		t.Fatalf("Afgelopen page: %d %s", code, body)
	}
	// The card image is T69's JPEG.
	code, img, hdr := pubGet(t, f.ts.URL+"/kijken/kaart/"+strings.TrimPrefix(link, "/kijken/"), nil)
	if code != 200 || hdr.Get("Content-Type") != "image/jpeg" || len(img) < 1000 {
		t.Fatalf("preview card %d %s", code, hdr.Get("Content-Type"))
	}
	// Not public: a guest gets a sign-in page without the band's name, a
	// member the night, someone outside the band nothing.
	f.exec("UPDATE live_settings SET audience='band',record=0,replay='none',rev=rev+1 WHERE event_id=?", f.event)
	if s := watchState(t, f.guest, link); s != watchPrivate {
		t.Fatalf("guest on a band night: %s", s)
	}
	_, body, _ = pubGet(t, f.ts.URL+link, nil)
	if strings.Contains(body, "De Poolster") || !strings.Contains(body, `href="/live/k-`) {
		t.Fatalf("private page: %s", body)
	}
	if s := watchState(t, f.member, link); s != watchEnded {
		t.Fatalf("member on a band night: %s", s)
	}
	if s := watchState(t, f.visitor, link); s != "404" {
		t.Fatalf("outsider on a band night: %s", s)
	}
	// Live for the band: a member opens the app's player.
	f.exec("DELETE FROM live_streams")
	p = f.create(map[string]any{"event": f.event, "audience": "band", "notice": true, "record": false, "replay": "none"})
	f.fake.Signal(true, 1)
	f.poll(p.ID, "live")
	var st struct{ State, Path string }
	want(t, f.member.do("GET", "/api"+link+"/status", nil, &st), 200)
	if st.State != watchLive || st.Path != "/live/"+itoa(p.ID) {
		t.Fatalf("member during a band stream: %+v", st)
	}
	if s := watchState(t, f.visitor, link); s != "404" {
		t.Fatalf("outsider during a band stream: %s", s)
	}
}

// A night hosted by a person gets the Komend poster, and Volgen follows the
// host's card (E25).
func TestWatchLinkPersonNight(t *testing.T) {
	f, ev := personalNight(t, true)
	want(t, f.host.do("PUT", "/api/live/events/"+itoa(ev.ID), map[string]any{"enabled": true, "audience": "public"}, nil), 200)
	var o broadcastOptions
	want(t, f.host.do("GET", "/api/live/options?event="+itoa(ev.ID), nil, &o), 200)
	if o.Watch == "" {
		t.Fatal("no watch link for a person's night")
	}
	if s := watchState(t, f.guest, o.Watch); s != watchUpcoming {
		t.Fatalf("person night before: %s", s)
	}
	_, body, _ := pubGet(t, f.ts.URL+"/uitagenda", nil)
	if !strings.Contains(body, `href="`+o.Watch+`"`) {
		t.Fatal("no Komend on the agenda for a person's night")
	}
	code, body := f.visitor.page(o.Watch)
	if code != 200 || !strings.Contains(body, `data-kind="card"`) {
		t.Fatalf("Volgen on a person's night: %d %s", code, body)
	}
	// While the stream runs, the in-app player offers the host's card too.
	p := f.create(map[string]any{"event": ev.ID, "audience": "public", "rights": true, "notice": true})
	f.fake.Signal(true, 1)
	f.poll(p.ID, "live")
	var detail map[string]any
	want(t, f.visitor.do("GET", p.path(), nil, &detail), 200)
	if fl, _ := detail["follow"].(map[string]any); fl == nil || fl["kind"] != "card" {
		t.Fatalf("no follow on a person's night: %v", detail)
	}
}

// A musician card has its own link: Nu niet live while idle.
func TestWatchLinkCard(t *testing.T) {
	f := broadcastSetup(t)
	want(t, f.host.do("PUT", "/api/me/muzikantkaart", map[string]any{"on": true, "name": "Noor", "instruments": []string{"bas"}, "region": "utrecht"}, nil), 200)
	var o broadcastOptions
	want(t, f.host.do("GET", "/api/live/options", nil, &o), 200)
	if o.Watch == "" {
		t.Fatal("no card link")
	}
	if s := watchState(t, f.guest, o.Watch); s != watchIdle {
		t.Fatalf("idle card: %s", s)
	}
	_, body, _ := pubGet(t, f.ts.URL+o.Watch, nil)
	if strings.Contains(body, "Noor") || !strings.Contains(body, "data-still") {
		t.Fatalf("idle card page shows a name without a public page: %s", body)
	}
}

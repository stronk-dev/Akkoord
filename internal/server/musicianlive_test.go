package server

import (
	"fmt"
	"strings"
	"testing"
	"time"
)

// The musician's public page shows their own public streams (P0-35): Nu
// live through the card's one watch link, Eerder live per public replay,
// and Komend for a public night the musician hosts. A stream for followers
// or a band never shows, and the card's watch link names the musician in
// its preview once the card has a public page.
func TestMusicianPageLive(t *testing.T) {
	f := broadcastSetup(t)
	ctx := t.Context()
	f.exec("UPDATE accounts SET probation_off=unixepoch()")
	want(t, f.host.do("PUT", "/api/me/muzikantkaart", map[string]any{"on": true, "name": "Noor Avond", "instruments": []string{"bas"}, "region": "utrecht"}, nil), 200)
	want(t, f.host.do("PUT", "/api/me/muzikantkaart/public", map[string]any{"on": true}, nil), 200)
	slug := f.st.CardPage(ctx, account(f.host)).Slug
	if slug == "" {
		t.Fatal("no public musician page")
	}
	page := func() string {
		t.Helper()
		code, body, _ := pubGet(t, f.ts.URL+"/muzikant/"+slug, nil)
		if code != 200 {
			t.Fatalf("musician page: %d", code)
		}
		return body
	}
	var o broadcastOptions
	want(t, f.host.do("GET", "/api/live/options", nil, &o), 200)
	title := func() string {
		t.Helper()
		_, body, _ := pubGet(t, f.ts.URL+o.Watch, map[string]string{"User-Agent": "WhatsApp/2.23"})
		_, rest, _ := strings.Cut(body, `property="og:title" content="`)
		got, _, _ := strings.Cut(rest, `"`)
		return got
	}
	if got := title(); got != "Noor Avond · Nu niet live" {
		t.Fatalf("idle preview: %q", got)
	}
	if body := page(); strings.Contains(body, "/kijken/") {
		t.Fatal("a live link on the page before anything is live")
	}

	// A followers-only home stream never reaches the public page.
	p := f.create(map[string]any{"audience": "followers"})
	f.fake.Signal(true, 1)
	f.poll(p.ID, "live")
	if body := page(); strings.Contains(body, "/kijken/") {
		t.Fatal("a followers stream on the public page")
	}
	want(t, f.host.do("POST", p.path()+"/stop", nil, nil), 200)
	f.s.fwTick(ctx)

	// Openbaar from home: Nu live under the card's own watch link.
	p = f.create(map[string]any{"audience": "public", "rights": true, "record": true, "replay": "30d"})
	f.fake.Signal(true, 2)
	f.poll(p.ID, "live")
	if body := page(); !strings.Contains(body, `href="`+o.Watch+`"`) || !strings.Contains(body, "Nu live kijken") {
		t.Fatalf("no Nu live on the musician page: %s", body)
	}
	if got := title(); got != "Noor Avond · Nu live" {
		t.Fatalf("live preview: %q", got)
	}
	if rows := f.s.publicLiveRows(ctx, 0, 0); len(rows) != 0 {
		t.Fatal("a home stream on the public agenda")
	}

	// Eerder live: the replay under the stream's own key, dated.
	want(t, f.host.do("POST", p.path()+"/stop", nil, nil), 200)
	f.s.fwTick(ctx)
	var key string
	if err := f.st.DB.QueryRow("SELECT public_key FROM live_streams WHERE id=?", p.ID).Scan(&key); err != nil {
		t.Fatal(err)
	}
	body := page()
	if !strings.Contains(body, "Eerder live") || !strings.Contains(body, `href="/kijken/`+key+`"`) || strings.Contains(body, "Nu live kijken") {
		t.Fatalf("no Eerder live: %s", body)
	}
	if got := title(); got != "Noor Avond · Terugkijken" {
		t.Fatalf("replay preview: %q", got)
	}
	// Withdrawn, the replay leaves the page.
	want(t, f.host.do("DELETE", p.path()+"/replay", nil, nil), 204)
	if body := page(); strings.Contains(body, "Eerder live") {
		t.Fatal("a withdrawn replay on the page")
	}
	// Without the public page the preview names nobody.
	want(t, f.host.do("PUT", "/api/me/muzikantkaart/public", map[string]any{"on": false}, nil), 200)
	if got := title(); strings.Contains(got, "Noor") {
		t.Fatalf("named without a public page: %q", got)
	}
	// Streaming Openbaar names the card in the preview even without a public
	// page: the musician chose Openbaar for that stream. The name only.
	p = f.create(map[string]any{"audience": "public", "rights": true})
	f.fake.Signal(true, 3)
	f.poll(p.ID, "live")
	if got := title(); got != "Noor Avond · Nu live" {
		t.Fatalf("Openbaar stream without a public page: %q", got)
	}
	_, body, _ = pubGet(t, f.ts.URL+o.Watch, map[string]string{"User-Agent": "WhatsApp/2.23"})
	for _, leak := range []string{"utrecht", "/muzikant/"} {
		if strings.Contains(body, leak) {
			t.Fatalf("more than the name from the card: %q", leak)
		}
	}
	want(t, f.host.do("POST", p.path()+"/stop", nil, nil), 200)
	f.s.fwTick(ctx)
	if got := title(); strings.Contains(got, "Noor") {
		t.Fatalf("named after the stream without a public page: %q", got)
	}
}

// Komend: a public night the musician hosts, with Live on for Openbaar,
// links its own watch link from the musician page.
func TestMusicianPageUpcoming(t *testing.T) {
	f, ev := personalNight(t, true)
	ctx := t.Context()
	want(t, f.host.do("PUT", "/api/me/muzikantkaart/public", map[string]any{"on": true}, nil), 200)
	slug := f.st.CardPage(ctx, account(f.host)).Slug
	want(t, f.host.do("PUT", "/api/live/events/"+itoa(ev.ID), map[string]any{"enabled": true, "audience": "public"}, nil), 200)
	var o broadcastOptions
	want(t, f.host.do("GET", "/api/live/options?event="+itoa(ev.ID), nil, &o), 200)
	_, body, _ := pubGet(t, f.ts.URL+"/muzikant/"+slug, nil)
	if o.Watch == "" || !strings.Contains(body, `href="`+o.Watch+`"`) || !strings.Contains(body, "Komende stream") {
		t.Fatalf("no Komend for the host's night: %s %s", o.Watch, body)
	}
	// The phone reads a short day so the button stays on one line
	// ("di 22 dec · 20:00"); a wide screen the full date on its own line.
	d, _ := time.Parse(time.DateOnly, ev.Day)
	short := fmt.Sprintf("%s %d %s · 20:00", nlDays[d.Weekday()], d.Day(), nlMon[d.Month()-1])
	if !strings.Contains(body, `<span class="ds"> · `+short+`</span>`) || !strings.Contains(body, `<span class="dl">`+nlDate(ev.Day)+` · 20:00</span>`) {
		t.Fatalf("Komend without the short and the full date: %s", body)
	}
	// Another musician's page does not list it.
	want(t, f.member.do("PUT", "/api/me/muzikantkaart/public", map[string]any{"on": true}, nil), 200)
	_, other, _ := pubGet(t, f.ts.URL+"/muzikant/"+f.st.CardPage(ctx, account(f.member)).Slug, nil)
	if strings.Contains(other, o.Watch) {
		t.Fatal("the night on a page of someone who does not host it")
	}
	// For the night's own audience only (hub): no Komend on the public page.
	want(t, f.host.do("PUT", "/api/live/events/"+itoa(ev.ID), map[string]any{"enabled": true, "audience": "hub", "rev": o.Settings.Rev}, nil), 200)
	_, body, _ = pubGet(t, f.ts.URL+"/muzikant/"+slug, nil)
	if strings.Contains(body, o.Watch) {
		t.Fatal("a hub night on the public musician page")
	}
}

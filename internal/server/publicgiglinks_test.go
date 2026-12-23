package server

import (
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// gigRow: the band page's row for the gig on day (its <li class="show">), or "".
func gigRow(html, day string) string {
	for _, m := range regexp.MustCompile(`(?s)<li class="show">.*?</li>`).FindAllString(html, -1) {
		if strings.Contains(m, day) {
			return m
		}
	}
	return ""
}

// A fan who opens the band page from a group chat asks "when do they play,
// and put it in my calendar" (A1 1B, F3). Each public gig row goes
// somewhere: its night page when that page is public, the gig alone as a
// calendar entry, and its watch link when the night has one. Nothing the
// page did not show before reaches the visitor: an announced gig keeps its
// planner place inside the band, in the row and in its .ics.
func TestPublicGigRowLinks(t *testing.T) {
	f := broadcastSetup(t)
	ctx := t.Context()
	f.exec("UPDATE accounts SET probation_off=unixepoch()")
	want(t, f.host.do("PUT", "/api/band/page", map[string]any{"region": "utrecht", "public": map[string]bool{"on": true, "gigs": true}}, nil), 200)
	slug := pageSlug(t, f)
	plan := func(days int, place string) store.Event {
		var ev store.Event
		want(t, f.host.do("POST", "/api/planner/events", map[string]string{"day": time.Now().AddDate(0, 0, days).Format(time.DateOnly), "part": "avond", "start": "21:00", "kind": "optreden", "state": "bevestigd", "place": place}, &ev), 201)
		return ev
	}
	// Announced as Openbaar, with Live switched on for everyone: a night page and a watch link.
	open := plan(3, "Privéplek")
	want(t, f.host.do("PUT", "/api/scene/events/"+itoa(open.ID)+"/announce", map[string]any{"scene": true, "public": true, "region": "utrecht", "rev": open.Rev, "blurb": "Dansavond"}, nil), 200)
	want(t, f.host.do("PUT", "/api/live/events/"+itoa(open.ID), map[string]any{"enabled": true, "audience": "public"}, nil), 200)
	key := f.st.NightWatchKey(ctx, open.ID)
	if key == "" {
		t.Fatal("no watch link for the announced gig")
	}
	// Only ticked public on the band page: on the public agenda too (store.openbaar), so a
	// night page and its own calendar entry, but no stream.
	plain := plan(5, "Café De Kroeg")
	want(t, f.host.do("PUT", "/api/band/page/gigs/"+itoa(plain.ID), map[string]any{"public": true}, nil), 204)

	pub := f.ts.URL + "/p/" + slug
	code, html, _ := pubGet(t, pub, nil)
	if code != 200 {
		t.Fatalf("page = %d", code)
	}
	// The announced row shows no place: find it by its own calendar link.
	t1, t2 := gigRow(html, "agenda.ics?id="+itoa(open.ID)+`"`), gigRow(html, "Café De Kroeg")
	if t1 == "" || t2 == "" {
		t.Fatalf("rows missing:\n%s", html)
	}
	for _, w := range []string{`href="/uitagenda/` + itoa(open.ID) + `"`, `href="/p/` + slug + `/agenda.ics?id=` + itoa(open.ID) + `"`, `href="/kijken/` + key + `"`} {
		if !strings.Contains(t1, w) {
			t.Errorf("announced row lacks %s:\n%s", w, t1)
		}
	}
	if strings.Contains(t1, "Privéplek") {
		t.Error("the planner place of an announced gig on the band page")
	}
	for _, w := range []string{`href="/uitagenda/` + itoa(plain.ID) + `"`, `href="/p/` + slug + `/agenda.ics?id=` + itoa(plain.ID) + `"`} {
		if !strings.Contains(t2, w) {
			t.Errorf("plain row lacks %s:\n%s", w, t2)
		}
	}
	if strings.Contains(t2, "/kijken/") {
		t.Errorf("plain row links a stream it does not have:\n%s", t2)
	}

	// The per-gig calendar entry: that gig alone, the same fields as the page.
	code, cal, h := pubGet(t, pub+"/agenda.ics?id="+itoa(plain.ID), nil)
	if code != 200 || strings.Count(cal, "BEGIN:VEVENT") != 1 || !strings.Contains(cal, "Café De Kroeg") || !strings.HasPrefix(h.Get("Content-Type"), "text/calendar") {
		t.Fatalf("plain ics = %d\n%s", code, cal)
	}
	if !strings.Contains(h.Get("Content-Disposition"), slug+"-"+itoa(plain.ID)+".ics") {
		t.Errorf("file name %q", h.Get("Content-Disposition"))
	}
	code, cal, _ = pubGet(t, pub+"/agenda.ics?id="+itoa(open.ID), nil)
	if code != 200 || strings.Count(cal, "BEGIN:VEVENT") != 1 || strings.Contains(cal, "Privéplek") {
		t.Fatalf("announced ics = %d\n%s", code, cal)
	}
	// A gig that is not on the page, or nonsense, is not found.
	hidden := plan(7, "Geheime zaal")
	for _, q := range []string{itoa(hidden.ID), "0", "abc", itoa(f.event)} {
		if code, body, _ := pubGet(t, pub+"/agenda.ics?id="+q, nil); code != 404 || strings.Contains(body, "Geheime zaal") {
			t.Errorf("ics?id=%s = %d", q, code)
		}
	}
	// The whole feed is unchanged: both public gigs.
	if _, cal, _ := pubGet(t, pub+"/agenda.ics", nil); strings.Count(cal, "BEGIN:VEVENT") != 2 {
		t.Errorf("feed:\n%s", cal)
	}

	// The admin switches the public agenda off: the night page is gone, so the row stops pointing there.
	if err := f.st.SetPublicAgenda(ctx, store.Actor{}, false); err != nil {
		t.Fatal(err)
	}
	_, html, _ = pubGet(t, pub, nil)
	if strings.Contains(html, `href="/uitagenda/`) {
		t.Error("a night link while the public agenda is off")
	}
	if !strings.Contains(html, "/agenda.ics?id="+itoa(plain.ID)) {
		t.Error("the per-gig .ics depends on the public agenda")
	}
}

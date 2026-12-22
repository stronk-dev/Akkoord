package server

import (
	"context"
	"encoding/json"
	"encoding/xml"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The public agenda (publicagenda.go, store/publicagenda.go): only events
// marked Openbaar (scene, hub, bevestigd) or gigs Openbaar on the band page;
// never the address, the planner place, participants or counts; the region
// filter; valid iCal and RSS; a move or cancel reaches the iCal feed; the
// admin switch and -public-pages=false answer 404; only lids and invallers
// of the host band can tick it.

// icsEvents parses an iCalendar text strictly enough for a test: CRLF lines,
// folding, balanced BEGIN/END, the required properties of each VEVENT.
func icsEvents(t *testing.T, body string) []map[string]string {
	t.Helper()
	if !strings.HasSuffix(body, "\r\n") || strings.Contains(strings.ReplaceAll(body, "\r\n", ""), "\n") {
		t.Fatalf("not CRLF lines: %q", body)
	}
	body = strings.ReplaceAll(body, "\r\n ", "") // unfold
	lines := strings.Split(strings.TrimSuffix(body, "\r\n"), "\r\n")
	if lines[0] != "BEGIN:VCALENDAR" || lines[len(lines)-1] != "END:VCALENDAR" {
		t.Fatalf("not a calendar: %q", body)
	}
	var out []map[string]string
	var cur map[string]string
	var stack []string
	for _, l := range lines {
		k, v, ok := strings.Cut(l, ":")
		if !ok {
			t.Fatalf("bad line %q", l)
		}
		switch k {
		case "BEGIN":
			stack = append(stack, v)
			if v == "VEVENT" {
				cur = map[string]string{}
			}
		case "END":
			if len(stack) == 0 || stack[len(stack)-1] != v {
				t.Fatalf("unbalanced END:%s", v)
			}
			stack = stack[:len(stack)-1]
			if v == "VEVENT" {
				for _, req := range []string{"UID", "DTSTAMP", "SUMMARY", "STATUS", "SEQUENCE"} {
					if cur[req] == "" {
						t.Fatalf("VEVENT without %s: %v", req, cur)
					}
				}
				if cur["DTSTART;TZID=Europe/Amsterdam"] == "" && cur["DTSTART;VALUE=DATE"] == "" {
					t.Fatalf("VEVENT without DTSTART: %v", cur)
				}
				out = append(out, cur)
				cur = nil
			}
		default:
			if cur != nil {
				cur[k] = v
			}
		}
	}
	if len(stack) != 0 {
		t.Fatalf("unclosed %v", stack)
	}
	return out
}

func TestPublicAgenda(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "De Wolven")
	koper, _ := st.CreateWorkspace(ctx, "Koperkapel")
	sw := slugOf(t, st, wolven)
	lars := joined(t, ts, st, wolven, "Lars")   // lid
	ivo := joined(t, ts, st, wolven, "Ivo")     // invaller
	joris := joined(t, ts, st, wolven, "Joris") // aanhang
	sanne := joined(t, ts, st, koper, "Sanne")  // another band
	st.DB.Exec(`UPDATE members SET tier = 'invaller' WHERE display_name = 'Ivo'`)
	st.DB.Exec(`UPDATE members SET tier = 'aanhang' WHERE display_name = 'Joris'`)
	st.DB.Exec(`UPDATE accounts SET probation_off = unixepoch()`)

	day := time.Now().AddDate(0, 0, 3).Format("2006-01-02")
	newEvent := func(kind, place, start string) store.Event {
		var ev store.Event
		if code := lars.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": kind, "start": start, "place": place, "note": "Geheime notitie"}, &ev); code != 201 {
			t.Fatalf("event = %d", code)
		}
		if ev.State != "bevestigd" {
			setState(t, lars, sw, &ev, "bevestigd")
		}
		return ev
	}
	jam := newEvent("repetitie", "Oefenhok Noord", "20:30")
	jamSettings := map[string]any{"visibility": "hub", "kind": "jam", "region": "utrecht", "address": "Kerkstraat 12", "blurb": "Blues en funk, iedereen welkom",
		"instruments": map[string]int{"gitaar": 2}}
	put := func(c *client, id int64, settings map[string]any, patch map[string]any) int {
		body := map[string]any{}
		for k, v := range settings {
			body[k] = v
		}
		for k, v := range patch {
			body[k] = v
		}
		return c.do("PUT", "/api/scene/events/"+itoa(id), body, nil)
	}
	if code := put(lars, jam.ID, jamSettings, nil); code != 200 {
		t.Fatalf("scene = %d", code)
	}
	if code := sanne.do("PUT", "/api/scene/events/"+itoa(jam.ID)+"/rsvp", map[string]any{"category": "meespelen", "instrument": "gitaar", "show_name": true}, nil); code != 200 {
		t.Fatalf("rsvp = %d", code)
	}
	page := func(q string) (int, string) {
		code, body, _ := pubGet(t, ts.URL+"/uitagenda"+q, nil)
		return code, body
	}

	// Not Openbaar yet: the page is there, the event is not.
	if code, body := page(""); code != 200 || strings.Contains(body, "De Wolven") || !strings.Contains(body, `id="empty"`) || !strings.Contains(body, `href="/avond?via=uitagenda"`) {
		t.Fatalf("before Openbaar: %d %s", code, body)
	}

	// ---- tiers: only lids of the host band (Zichtbaarheid is lidOnly, U49) ----
	if code := put(joris, jam.ID, jamSettings, map[string]any{"public": true}); code != 403 {
		t.Fatalf("aanhang ticks Openbaar = %d", code)
	}
	if code := put(sanne, jam.ID, jamSettings, map[string]any{"public": true}); code != 403 {
		t.Fatalf("another band ticks Openbaar = %d", code)
	}
	if p, _, _ := sceneOf(t, lars, jam.ID); p.Event.Public {
		t.Fatal("public after refused ticks")
	}
	if code := put(ivo, jam.ID, jamSettings, map[string]any{"public": true}); code != 403 {
		t.Fatalf("invaller ticks Openbaar = %d", code)
	}
	if code := put(lars, jam.ID, jamSettings, map[string]any{"public": true}); code != 200 {
		t.Fatalf("lid ticks Openbaar = %d", code)
	}
	var raw json.RawMessage
	lars.do("GET", "/api/scene/events/"+itoa(jam.ID), nil, &raw)
	if !strings.Contains(string(raw), `"public_agenda":true`) || !strings.Contains(string(raw), `"public":true`) {
		t.Fatalf("host page: %s", raw)
	}
	// A save without the field keeps it (older clients, other forms).
	if code := put(lars, jam.ID, jamSettings, nil); code != 200 {
		t.Fatal(code)
	}

	// ---- an aanhang-only event never goes public, even when ticked ----
	other := newEvent("repetitie", "", "")
	if code := put(lars, other.ID, map[string]any{"visibility": "aanhang", "kind": "open", "region": "amsterdam", "blurb": "Alleen voor aanhang"}, map[string]any{"public": true}); code != 200 {
		t.Fatal(code)
	}
	if p, _, _ := sceneOf(t, lars, other.ID); p.Event.Public {
		t.Fatal("Openbaar stored on an aanhang event")
	}

	// ---- a gig Openbaar on the band page: on the agenda too, without its place ----
	gig := newEvent("optreden", "Café De Kroeg, Dorpsstraat 3", "21:00")
	if code := lars.do("PUT", "/api/band/page", map[string]any{"region": "amsterdam", "public": map[string]any{"on": true, "gigs": true}}, nil); code != 200 {
		t.Fatalf("band page = %d", code)
	}
	if code := lars.do("PUT", "/api/band/page/gigs/"+itoa(gig.ID), map[string]any{"public": true}, nil); code != 204 {
		t.Fatalf("gig public = %d", code)
	}

	code, body := page("")
	if code != 200 {
		t.Fatalf("page = %d", code)
	}
	for _, want := range []string{"Open jam", "De Wolven", "Regio: Utrecht e.o.", "Blues en funk, iedereen welkom", "20:30",
		`href="/uitagenda/` + itoa(jam.ID) + `#meespelen"`, `href="/uitagenda/` + itoa(jam.ID) + `"`, `href="/uitagenda.ics?id=` + itoa(jam.ID) + `"`, "Optreden", "Regio: Amsterdam e.o.",
		`property="og:title"`, `property="og:description"`, `name="description"`, "<title>Uitagenda · Akkoord</title>", "/uitagenda.rss", "Abonneer in je agenda-app"} {
		if !strings.Contains(body, want) {
			t.Errorf("page lacks %q", want)
		}
	}
	for _, never := range []string{"Kerkstraat", "Oefenhok", "Café De Kroeg", "Dorpsstraat", "Geheime notitie", "Sanne", "Koperkapel", "Alleen voor aanhang", "gitaar", "1 gaat", "volg"} {
		if strings.Contains(body, never) {
			t.Errorf("page leaks %q", never)
		}
	}
	// The band page link: the band's public page is on.
	if !strings.Contains(body, `href="/p/`+sw) {
		t.Errorf("no link to the band page")
	}
	// The landing page's few (GET /api/uitagenda): the same fields, nothing more.
	if code, body, _ := pubGet(t, ts.URL+"/api/uitagenda", nil); code != 200 || !strings.Contains(body, `"on":true`) || !strings.Contains(body, `"band":"De Wolven"`) ||
		!strings.Contains(body, `"kind":"jam"`) || !strings.Contains(body, `"kind":"gig"`) || !strings.Contains(body, `"region":"Utrecht e.o."`) {
		t.Fatalf("landing gigs: %d %s", code, body)
	} else {
		for _, never := range []string{"Kerkstraat", "Oefenhok", "Café De Kroeg", "Geheime notitie", "Sanne", "Blues en funk", "Alleen voor aanhang"} {
			if strings.Contains(body, never) {
				t.Errorf("landing gigs leak %q", never)
			}
		}
	}
	_, _, hdr := pubGet(t, ts.URL+"/uitagenda", nil)
	if cc := hdr.Get("Cache-Control"); cc != "no-cache, no-transform" {
		t.Errorf("page Cache-Control %q", cc)
	}

	// ---- region filter ----
	if _, body := page("?regio=amsterdam"); strings.Contains(body, "Open jam") || !strings.Contains(body, "Optreden") || !strings.Contains(body, "Uitagenda Amsterdam e.o.") {
		t.Errorf("amsterdam filter: %s", body)
	}
	if _, body := page("?regio=utrecht"); !strings.Contains(body, "Open jam") || strings.Contains(body, `data-kind="gig"`) {
		t.Errorf("utrecht filter: %s", body)
	}
	if _, body := page("?regio=zwolle"); !strings.Contains(body, `id="empty"`) || !strings.Contains(body, "Zwolle e.o.") {
		t.Errorf("empty region: %s", body)
	}

	// ---- iCal ----
	code, ics1, hdr := pubGet(t, ts.URL+"/uitagenda.ics", nil)
	if code != 200 || !strings.HasPrefix(hdr.Get("Content-Type"), "text/calendar") || !strings.Contains(hdr.Get("Cache-Control"), "public") {
		t.Fatalf("ics = %d %v", code, hdr)
	}
	evs := icsEvents(t, ics1)
	if len(evs) != 2 {
		t.Fatalf("ics events = %d: %s", len(evs), ics1)
	}
	for _, never := range []string{"Kerkstraat", "Oefenhok", "Café De Kroeg", "Dorpsstraat", "Geheime", "Sanne"} {
		if strings.Contains(ics1, never) {
			t.Errorf("ics leaks %q", never)
		}
	}
	jamUID := "agenda-" + itoa(jam.ID) + "@"
	var j0 map[string]string
	for _, e := range evs {
		if strings.HasPrefix(e["UID"], jamUID) {
			j0 = e
		}
	}
	if j0 == nil || j0["STATUS"] != "CONFIRMED" || j0["LOCATION"] != `Regio Utrecht e.o.` || !strings.Contains(j0["SUMMARY"], `Open jam · De Wolven`) {
		t.Fatalf("jam in ics: %v", j0)
	}
	if _, one, _ := pubGet(t, ts.URL+"/uitagenda.ics?id="+itoa(jam.ID), nil); len(icsEvents(t, one)) != 1 {
		t.Errorf("one event ics: %s", one)
	}
	if code, _, _ := pubGet(t, ts.URL+"/uitagenda.ics?id="+itoa(other.ID), nil); code != 404 {
		t.Errorf("ics of a non-public event = %d", code)
	}
	if _, reg, _ := pubGet(t, ts.URL+"/uitagenda.ics?regio=utrecht", nil); len(icsEvents(t, reg)) != 1 {
		t.Errorf("utrecht ics: %s", reg)
	}

	// A move: same UID, a higher SEQUENCE, the new start.
	next := time.Now().AddDate(0, 0, 4).Format("2006-01-02")
	if code := put(lars, jam.ID, jamSettings, map[string]any{"day": next, "start": "19:00"}); code != 200 {
		t.Fatalf("move = %d", code)
	}
	_, ics2, _ := pubGet(t, ts.URL+"/uitagenda.ics?regio=utrecht", nil)
	j1 := icsEvents(t, ics2)[0]
	if j1["UID"] != j0["UID"] || j1["SEQUENCE"] <= j0["SEQUENCE"] || j1["DTSTART;TZID=Europe/Amsterdam"] != strings.ReplaceAll(next, "-", "")+"T190000" {
		t.Fatalf("moved: before %v after %v", j0, j1)
	}
	// Cancelled: still in the feed, as cancelled; on the page as Afgelast, without Aanmelden.
	cur, _ := st.Event(ctx, wolven, jam.ID)
	if code := setState(t, lars, sw, &cur, "geschrapt"); code != 200 {
		t.Fatalf("cancel = %d", code)
	}
	_, ics3, _ := pubGet(t, ts.URL+"/uitagenda.ics?regio=utrecht", nil)
	j2 := icsEvents(t, ics3)[0]
	if j2["UID"] != j0["UID"] || j2["STATUS"] != "CANCELLED" || j2["SEQUENCE"] <= j1["SEQUENCE"] {
		t.Fatalf("cancelled: %v", j2)
	}
	if _, body := page("?regio=utrecht"); !strings.Contains(body, "Afgelast") || strings.Contains(body, `#meespelen"`) {
		t.Errorf("cancelled on the page: %s", body)
	}

	// ---- RSS ----
	code, rss, hdr := pubGet(t, ts.URL+"/uitagenda.rss", nil)
	if code != 200 || !strings.HasPrefix(hdr.Get("Content-Type"), "application/rss+xml") {
		t.Fatalf("rss = %d %v", code, hdr)
	}
	var doc struct {
		XMLName xml.Name `xml:"rss"`
		Version string   `xml:"version,attr"`
		Channel struct {
			Title string `xml:"title"`
			Link  string `xml:"link"`
			Items []struct {
				Title string `xml:"title"`
				Link  string `xml:"link"`
				Desc  string `xml:"description"`
				GUID  string `xml:"guid"`
				Date  string `xml:"pubDate"`
			} `xml:"item"`
		} `xml:"channel"`
	}
	if err := xml.Unmarshal([]byte(rss), &doc); err != nil || doc.Version != "2.0" || len(doc.Channel.Items) != 2 {
		t.Fatalf("rss parse: %v %+v", err, doc)
	}
	for _, it := range doc.Channel.Items {
		if it.Title == "" || it.Link == "" || it.GUID == "" {
			t.Errorf("rss item %+v", it)
		}
		if _, err := time.Parse(time.RFC1123Z, it.Date); err != nil {
			t.Errorf("rss pubDate %q", it.Date)
		}
	}
	for _, never := range []string{"Kerkstraat", "Oefenhok", "Café De Kroeg", "Dorpsstraat", "Geheime", "Sanne"} {
		if strings.Contains(rss, never) {
			t.Errorf("rss leaks %q", never)
		}
	}
	if _, reg, _ := pubGet(t, ts.URL+"/uitagenda.rss?regio=amsterdam", nil); strings.Count(reg, "<item>") != 1 || !strings.Contains(reg, "Optreden · De Wolven") {
		t.Errorf("amsterdam rss: %s", reg)
	}

	// ---- the admin switch: 404 everywhere, the tick not offered ----
	if err := st.SetPublicAgenda(ctx, store.CLI, false); err != nil {
		t.Fatal(err)
	}
	for _, p := range []string{"/uitagenda", "/uitagenda.ics", "/uitagenda.rss", "/uitagenda.ics?id=" + itoa(gig.ID)} {
		if code, _, _ := pubGet(t, ts.URL+p, nil); code != 404 {
			t.Errorf("%s with the agenda off = %d", p, code)
		}
	}
	lars.do("GET", "/api/scene/events/"+itoa(gig.ID), nil, &raw)
	if !strings.Contains(string(raw), `"public_agenda":false`) {
		t.Errorf("tick offered while off: %s", raw)
	}
	st.SetPublicAgenda(ctx, store.CLI, true)
	if code, _ := page(""); code != 200 {
		t.Errorf("back on = %d", code)
	}

	// ---- the plan forbids public pages: the band's events are off the agenda ----
	st.DB.Exec(`INSERT INTO plans(key, label, may_public) VALUES ('dicht', 'Dicht', 0) ON CONFLICT(key) DO UPDATE SET may_public = 0`)
	st.DB.Exec(`UPDATE workspaces SET plan = 'dicht' WHERE id = ?`, wolven)
	if _, body := page(""); strings.Contains(body, "De Wolven") {
		t.Errorf("plan without public pages still listed")
	}
}

// -public-pages=false switches the public agenda off with the band pages.
func TestPublicAgendaServerOff(t *testing.T) {
	ts, _ := setupWith(t, WithPublicPages(false))
	for _, p := range []string{"/uitagenda", "/uitagenda.ics", "/uitagenda.rss"} {
		if code, _, _ := pubGet(t, ts.URL+p, nil); code != 404 {
			t.Errorf("%s with -public-pages=false = %d", p, code)
		}
	}
	// The landing page asks too: off, with no events (the block and the link go away).
	if code, body, _ := pubGet(t, ts.URL+"/api/uitagenda", nil); code != 200 || !strings.Contains(body, `"on":false`) || !strings.Contains(body, `"events":[]`) {
		t.Errorf("landing gigs with -public-pages=false = %d %s", code, body)
	}
}

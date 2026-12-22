package server

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The draaiboek: stored with the event, kept by an older client that does not
// send it, band-internal parts (contact, phone, catering, notes) never in the
// calendar feed nor for aanhang.
func TestDraaiboek(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "De Band")
	a := joined(t, ts, st, ws, "Anna")
	g := newClient(t, ts.URL)
	inviteAs(t, a, a, g, "aanhang", "Groupie")

	details := map[string]any{"load_in": "17:30", "soundcheck": "18:15", "doors": "20:00", "set_start": "20:30", "curfew": "23:00",
		"contact": "Joost (zaal)", "phone": "06-12345678", "address": "Grote Markt 1, Utrecht", "parking": "Achter de zaal",
		"catering": "Soep om 19:00", "notes": "Gage contant"}
	var ev store.Event
	want(t, a.do("POST", "/api/planner/events", map[string]any{"day": "2026-12-19", "part": "avond", "kind": "optreden", "start": "20:30", "place": "De Zaal", "details": details}, &ev), 201)
	if ev.Details == nil || ev.Details.LoadIn != "17:30" || ev.Details.Phone != "06-12345678" || ev.Details.Notes != "Gage contant" {
		t.Fatalf("details = %+v", ev.Details)
	}
	// A bad time is refused.
	want(t, a.do("POST", "/api/planner/events", map[string]any{"day": "2026-12-20", "part": "avond", "kind": "optreden", "details": map[string]string{"doors": "8 uur"}}, nil), 400)
	// An update without details keeps them; with details replaces them.
	var up store.Event
	want(t, a.do("PUT", "/api/planner/events/"+itoa(ev.ID), map[string]any{"day": "2026-12-19", "part": "avond", "kind": "optreden", "start": "20:30", "place": "De Zaal", "rev": ev.Rev}, &up), 200)
	if up.Details == nil || up.Details.Contact != "Joost (zaal)" {
		t.Fatalf("details lost by an update without them: %+v", up.Details)
	}

	// Aanhang: times and address, no contact, phone, catering or notes.
	var p store.Planner
	want(t, g.do("GET", "/api/planner?from=2026-12-01&to=2026-12-31", nil, &p), 200)
	if len(p.Events) != 1 || p.Events[0].Details == nil {
		t.Fatalf("aanhang events = %+v", p.Events)
	}
	d := p.Events[0].Details
	if d.LoadIn != "17:30" || d.Address == "" || d.Contact != "" || d.Phone != "" || d.Catering != "" || d.Notes != "" {
		t.Fatalf("aanhang details = %+v", d)
	}

	// The calendar feed: the times, never the phone number or contact.
	var feed struct{ Path string }
	want(t, a.do("POST", "/api/planner/feed", nil, &feed), 200)
	res, err := http.Get(ts.URL + feed.Path)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := io.ReadAll(res.Body)
	res.Body.Close()
	body := strings.ReplaceAll(string(b), "\r\n ", "") // unfold
	for _, w := range []string{`Laden 17:30\nSoundcheck 18:15\nDeuren 20:00\nAanvang set 20:30`, `Adres: Grote Markt 1\, Utrecht`} {
		if !strings.Contains(body, w) {
			t.Fatalf("feed lacks %q:\n%s", w, body)
		}
	}
	for _, no := range []string{"06-12345678", "Joost", "Gage", "Soep"} {
		if strings.Contains(body, no) {
			t.Fatalf("feed leaks %q:\n%s", no, body)
		}
	}
}

// The stage plot: rev-checked saves, a read-only link that shows the plot and
// input list without lyrics or contacts, and revoking it.
func TestStagePlotLink(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "De Band")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	g := newClient(t, ts.URL)
	inviteAs(t, a, a, g, "aanhang", "Groupie")
	mkSong(t, a, "Title: Nachtbus\n\n[Couplet]\nde laatste bus rijdt door de regen\n")
	want(t, a.do("POST", "/api/planner/events", map[string]any{"day": "2026-12-19", "part": "avond", "kind": "optreden",
		"details": map[string]string{"contact": "Joost", "phone": "06-12345678"}}, nil), 201)

	body := map[string]any{
		"items":  []map[string]any{{"k": "zang", "l": "Anna", "x": 50, "y": 70}, {"k": "drums", "x": 50, "y": 20}, {"k": "monitor", "x": 50, "y": 90}},
		"inputs": []map[string]any{{"ch": 1, "src": "Kick", "mic": "Beta 52", "stand": "kort"}, {"ch": 2, "src": "Zang Anna", "mic": "SM58", "stand": "hoog"}},
		"note":   "Graag 2 monitormixen",
	}
	var p struct {
		Rev  int64
		Body struct{ Items []plotItem }
	}
	want(t, a.do("PUT", "/api/stageplot", map[string]any{"body": body, "rev": 0}, &p), 200)
	if p.Rev != 1 || len(p.Body.Items) != 3 {
		t.Fatalf("saved = %+v", p)
	}
	want(t, b.do("PUT", "/api/stageplot", map[string]any{"body": body, "rev": 0}, nil), 409) // stale
	want(t, a.do("PUT", "/api/stageplot", map[string]any{"body": map[string]any{"items": []map[string]any{{"k": "kanon", "x": 1, "y": 1}}}, "rev": 1}, nil), 400)
	want(t, a.do("PUT", "/api/stageplot", map[string]any{"body": map[string]any{"items": []map[string]any{{"k": "zang", "x": 101, "y": 1}}}, "rev": 1}, nil), 400)
	// Aanhang gets none of it.
	want(t, g.do("GET", "/api/stageplot", nil, nil), 403)
	want(t, g.do("POST", "/api/stageplot/links", nil, nil), 403)

	var link struct{ Ref, Path, URL string }
	want(t, b.do("POST", "/api/stageplot/links", nil, &link), 201)
	if !strings.HasPrefix(link.Path, "/optreden/") || !strings.HasSuffix(link.URL, link.Path) || link.Ref == "" {
		t.Fatalf("link = %+v", link)
	}
	get := func(p string) (int, string, http.Header) {
		res, err := http.Get(ts.URL + p) // no session: signed out
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		b, _ := io.ReadAll(res.Body)
		return res.StatusCode, string(b), res.Header
	}
	code, page, h := get(link.Path)
	if code != 200 || !strings.Contains(page, "Podiumplan · De Band") || !strings.Contains(page, "Beta 52") || !strings.Contains(page, "Graag 2 monitormixen") ||
		!strings.Contains(page, "<b>Zang</b>Anna") || !strings.Contains(h.Get("Content-Security-Policy"), "default-src 'none'") {
		t.Fatalf("plot page = %d\n%s", code, page)
	}
	for _, no := range []string{"laatste bus", "Nachtbus", "06-12345678", "Joost", "<script"} {
		if strings.Contains(page, no) {
			t.Fatalf("plot page leaks %q", no)
		}
	}
	var got struct{ Links []store.PlotLink }
	a.do("GET", "/api/stageplot", nil, &got)
	if len(got.Links) != 1 || got.Links[0].Ref != link.Ref || got.Links[0].By != "Bas" {
		t.Fatalf("links = %+v", got.Links)
	}
	want(t, a.do("DELETE", "/api/stageplot/links/"+link.Ref, nil, nil), 204)
	if code, page, _ := get(link.Path); code != 404 || !strings.Contains(page, "werkt niet meer") {
		t.Fatalf("revoked link = %d", code)
	}
	// An old /podiumplan link follows its redirect to the gone page.
	if code, _, _ := get("/podiumplan/nonsense"); code != 404 {
		t.Fatalf("bogus token = %d", code)
	}
}

// PDFs on a song: band-only, PDF only, served inline to the app's own frame.
func TestSongFiles(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Een")
	ws2, _ := st.CreateWorkspace(ctx, "Twee")
	a := joined(t, ts, st, ws, "Anna")
	x := joined(t, ts, st, ws2, "X")
	song, _ := mkSong(t, a, "Title: Uit PDF\n\n[Overtypen]\n")
	post := func(c *client, path string, data []byte) int {
		req, _ := http.NewRequest("POST", ts.URL+path, bytes.NewReader(data))
		req.Header.Set("X-Akkoord", "1")
		res, err := c.c.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		return res.StatusCode
	}
	pdf := []byte("%PDF-1.4\n%test\n")
	base := "/api/songs/" + itoa(song) + "/files"
	want(t, post(a, base+"?name=blad.pdf", []byte("not a pdf")), 400)
	want(t, post(a, base+"?name=blad.pdf", pdf), 201)
	want(t, post(x, base+"?name=blad.pdf", pdf), 404) // another band's song
	var fs []store.SongFile
	want(t, a.do("GET", base, nil, &fs), 200)
	if len(fs) != 1 || fs[0].Name != "blad.pdf" || fs[0].Size != int64(len(pdf)) {
		t.Fatalf("files = %+v", fs)
	}
	req, _ := http.NewRequest("GET", ts.URL+base+"/"+itoa(fs[0].ID), nil)
	res, err := a.c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	got, _ := io.ReadAll(res.Body)
	res.Body.Close()
	if res.StatusCode != 200 || res.Header.Get("Content-Type") != "application/pdf" || !bytes.Equal(got, pdf) || res.Header.Get("X-Frame-Options") != "SAMEORIGIN" {
		t.Fatalf("file = %d %v", res.StatusCode, res.Header)
	}
	want(t, x.do("GET", base+"/"+itoa(fs[0].ID), nil, nil), 404)
	want(t, a.do("DELETE", base+"/"+itoa(fs[0].ID), nil, nil), 204)
	want(t, a.do("GET", base+"/"+itoa(fs[0].ID), nil, nil), 404)
}

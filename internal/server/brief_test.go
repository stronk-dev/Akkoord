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

// An event brief link: a page for one confirmed gig built from an allowlist.
// Marker words in the lyrics, the event note, the draaiboek's notes and the
// member names never appear; contact, catering, stage plot and setlist titles
// only when ticked. Only a lid makes one; a gig that is no longer
// confirmed, is over or whose link was revoked gives 404.
func TestEventBriefLink(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "De Band")
	a := joined(t, ts, st, ws, "Anneloes")
	inv := newClient(t, ts.URL)
	inviteAs(t, a, a, inv, "invaller", "Invalster")
	g := newClient(t, ts.URL)
	inviteAs(t, a, a, g, "aanhang", "Groupie")

	song, _ := mkSong(t, a, "Title: Nachtbus\n\n[Couplet]\nC G\nvlinderkoorts in de stille straat\n")
	var sl struct{ ID int64 }
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Winterset", "items": []any{map[string]any{"song": song, "note": "maanlicht intro"}}}, &sl), 201)
	want(t, a.do("PUT", "/api/stageplot", map[string]any{"body": map[string]any{
		"items":  []map[string]any{{"k": "drums", "x": 50, "y": 20}},
		"inputs": []map[string]any{{"ch": 1, "src": "Kick", "mic": "Beta 52"}},
	}, "rev": 0}, nil), 200)

	day := time.Now().AddDate(0, 0, 10).Format("2006-01-02")
	details := map[string]any{"load_in": "17:30", "doors": "20:00", "set_start": "20:30", "contact": "Joost (zaal)", "phone": "06-12345678",
		"address": "Grote Markt 1, Utrecht", "parking": "Achter de zaal", "catering": "Zilverspoorsoep", "notes": "Gage contant"}
	var ev store.Event
	want(t, a.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "optreden", "start": "20:30", "place": "De Zaal",
		"note": "geheimpje van de band", "setlist": sl.ID, "details": details}, &ev), 201)
	base := "/api/planner/events/" + itoa(ev.ID) + "/briefs"

	// Only a lid: not aanhang, not an invaller.
	want(t, g.do("POST", base, map[string]bool{}, nil), 403)
	want(t, inv.do("POST", base, map[string]bool{}, nil), 403)
	want(t, g.do("GET", base, nil, nil), 403)

	// Only a confirmed gig.
	var reh, opt store.Event
	want(t, a.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "middag", "kind": "repetitie"}, &reh), 201)
	want(t, a.do("POST", "/api/planner/events/"+itoa(reh.ID)+"/briefs", map[string]bool{}, nil), 409)
	want(t, a.do("POST", "/api/planner/events", map[string]any{"day": time.Now().AddDate(0, 0, 11).Format("2006-01-02"), "part": "avond", "kind": "optreden", "state": "optie"}, &opt), 201)
	want(t, a.do("POST", "/api/planner/events/"+itoa(opt.ID)+"/briefs", map[string]bool{}, nil), 409)
	want(t, a.do("POST", "/api/planner/events/999999/briefs", map[string]bool{}, nil), 404)

	type link struct{ Ref, Path, URL, Until string }
	var full, bare link
	want(t, a.do("POST", base, map[string]bool{"contact": true, "catering": true, "plot": true, "setlist": true}, &full), 201)
	want(t, a.do("POST", base, map[string]bool{}, &bare), 201)
	if !strings.HasPrefix(full.Path, "/optreden/") || !strings.HasSuffix(full.URL, full.Path) || full.Ref == "" || full.Until == "" {
		t.Fatalf("link = %+v", full)
	}
	var list struct {
		Links []store.BriefLink
		Until string
	}
	want(t, a.do("GET", base, nil, &list), 200)
	byRef := map[string]store.BriefLink{}
	for _, l := range list.Links {
		byRef[l.Ref] = l
	}
	f, b := byRef[full.Ref], byRef[bare.Ref]
	if len(list.Links) != 2 || !f.Contact || !f.Catering || !f.Plot || !f.Setlist || b.Contact || b.Catering || b.Plot || b.Setlist || f.By != "Anneloes" {
		t.Fatalf("links = %+v", list)
	}

	get := func(p string) (int, string, http.Header) {
		t.Helper()
		res, err := http.Get(ts.URL + p) // no session: signed out
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		b, _ := io.ReadAll(res.Body)
		return res.StatusCode, string(b), res.Header
	}
	never := []string{"vlinderkoorts", "stille straat", "maanlicht", "geheimpje", "Gage", "Anneloes", "Invalster", "Groupie", "Winterset", "<script"}
	code, page, h := get(full.Path)
	if code != 200 || h.Get("X-Robots-Tag") != "noindex" || !strings.Contains(h.Get("Content-Security-Policy"), "default-src 'none'") || h.Get("Cache-Control") != "no-store" {
		t.Fatalf("full page = %d %v", code, h)
	}
	for _, w := range []string{"Optreden · De Band", "De Zaal", "17:30", "20:00", "20:30", "Grote Markt 1, Utrecht", "Achter de zaal",
		"Joost (zaal)", `href="tel:0612345678"`, "Zilverspoorsoep", "Nachtbus", "Beta 52", "Drums", `name="robots" content="noindex"`} {
		if !strings.Contains(page, w) {
			t.Fatalf("full page lacks %q:\n%s", w, page)
		}
	}
	for _, no := range never {
		if strings.Contains(page, no) {
			t.Fatalf("full page leaks %q:\n%s", no, page)
		}
	}
	// The chat preview (a full card: title, line, image, twitter:card) and
	// the calendar entry, as on a personal or a task's link (E14).
	for _, w := range []string{`property="og:title" content="Optreden · De Band · `, `property="og:description" content="`,
		`property="og:image" content="` + ts.URL + `/og/akkoord.jpg"`, `name="twitter:card" content="summary_large_image"`, `href="` + full.Path + `/agenda.ics"`} {
		if !strings.Contains(page, w) {
			t.Fatalf("full page lacks %q:\n%s", w, page)
		}
	}
	if code, ics, _ := get(full.Path + "/agenda.ics"); code != 200 || !strings.Contains(ics, "BEGIN:VEVENT") || !strings.Contains(ics, "De Zaal") ||
		strings.Contains(ics, "Joost") || strings.Contains(ics, "Winterset") || strings.Contains(ics, "geheimpje") {
		t.Fatalf("brief .ics = %d\n%s", code, ics)
	}
	code, page, _ = get(bare.Path)
	if code != 200 || !strings.Contains(page, "17:30") || !strings.Contains(page, "Grote Markt 1") {
		t.Fatalf("bare page = %d\n%s", code, page)
	}
	for _, no := range append(never, "Joost", "06-12345678", "Zilverspoor", "Catering", "Nachtbus", "Beta 52", "Podiumplan") {
		if strings.Contains(page, no) {
			t.Fatalf("bare page shows unticked %q:\n%s", no, page)
		}
	}

	// Revoke: 404, and a ref of another event is not found.
	want(t, a.do("DELETE", "/api/planner/events/"+itoa(opt.ID)+"/briefs/"+bare.Ref, nil, nil), 404)
	want(t, g.do("DELETE", base+"/"+bare.Ref, nil, nil), 403)
	want(t, a.do("DELETE", base+"/"+bare.Ref, nil, nil), 204)
	if code, page, _ := get(bare.Path); code != 404 || !strings.Contains(page, "werkt niet meer") {
		t.Fatalf("revoked = %d", code)
	}
	if code, _, _ := get(full.Path); code != 200 {
		t.Fatalf("the other link = %d", code)
	}

	// Back to optie: the link stops; confirmed again: it works again.
	var cur store.Event
	a.do("GET", "/api/planner/events/"+itoa(ev.ID), nil, &cur)
	want(t, a.do("PUT", "/api/planner/events/"+itoa(ev.ID)+"/state", map[string]any{"state": "optie", "rev": cur.Rev}, &cur), 200)
	if code, _, _ := get(full.Path); code != 404 {
		t.Fatalf("optie = %d", code)
	}
	want(t, a.do("PUT", "/api/planner/events/"+itoa(ev.ID)+"/state", map[string]any{"state": "bevestigd", "rev": cur.Rev}, &cur), 200)
	if code, _, _ := get(full.Path); code != 200 {
		t.Fatalf("confirmed again = %d", code)
	}

	// Deleting the gig removes its links.
	want(t, a.do("DELETE", "/api/planner/events/"+itoa(ev.ID)+"?rev="+itoa(cur.Rev), nil, nil), 204)
	if code, _, _ := get(full.Path); code != 404 {
		t.Fatalf("deleted gig = %d", code)
	}
}

// A brief link expires: it works through the day after the gig.
func TestEventBriefExpiry(t *testing.T) {
	today := "2027-03-10"
	gig := func(day, kind, state string) store.Event { return store.Event{Day: day, Kind: kind, State: state} }
	for _, c := range []struct {
		e        store.Event
		open     bool
		personal bool
	}{
		{gig("2027-03-20", "optreden", "bevestigd"), true, false},
		{gig("2027-03-10", "optreden", "bevestigd"), true, false},
		{gig("2027-03-09", "optreden", "bevestigd"), true, false},
		{gig("2027-03-08", "optreden", "bevestigd"), false, false},
		{gig("2027-03-20", "optreden", "optie"), false, false},
		{gig("2027-03-20", "optreden", "geschrapt"), false, false},
		{gig("2027-03-20", "repetitie", "bevestigd"), false, false},
		{gig("2027-03-20", "repetitie", "bevestigd"), true, true}, // one person's rehearsal briefing (W33)
		{gig("2027-03-20", "repetitie", "voorstel"), false, true},
		{gig("2027-03-08", "repetitie", "bevestigd"), false, true},
		{gig("2027-03-20", "studio", "bevestigd"), false, true},
		{gig("", "optreden", "bevestigd"), false, false},
	} {
		if got := store.BriefOpen(c.e, c.personal, today); got != c.open {
			t.Errorf("%+v open = %v, want %v", c.e, got, c.open)
		}
	}
}

// Guessing tokens is rate limited like the other public links.
func TestEventBriefRateLimited(t *testing.T) {
	ts, _ := setup(t)
	last := 0
	for range perIP + 1 {
		res, err := http.Get(ts.URL + "/optreden/geraden")
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		last = res.StatusCode
	}
	if last != 429 {
		t.Fatalf("after %d misses = %d, want 429", perIP+1, last)
	}
}

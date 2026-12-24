package server

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

// Rehearsals equal to gigs (W33, A1 3F, F18): a new member's Begin hier
// points to the set of the next date that has one, a rehearsal as much as a
// gig; a rehearsal gets the personal briefing (one person's link, never the
// crew or room link); and Leren voor shows the leerlijst of every band, not
// only the band whose tab is open.
func TestRehearsalParity(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	een, _ := st.CreateWorkspace(ctx, "Een")
	twee, _ := st.CreateWorkspace(ctx, "Twee")
	anna := joined(t, ts, st, een, "Anna")
	kees := joined(t, ts, st, twee, "Kees")
	sEen, sTwee := bandSlug(t, anna, "Een"), bandSlug(t, kees, "Twee")

	song, _ := mkSong(t, anna, "Title: Nachtbus\nKey: G\n\n[Couplet]\nG D\nde laatste bus rijdt door de regen\n")
	var rehSet, gigSet struct{ ID int64 }
	want(t, anna.do("POST", "/api/setlists", map[string]any{"name": "Repetitie donderdag", "items": []any{map[string]any{"song": song}}}, &rehSet), 201)
	want(t, anna.do("POST", "/api/setlists", map[string]any{"name": "Kadeset", "items": []any{map[string]any{"song": song}}}, &gigSet), 201)
	rehDay := time.Now().AddDate(0, 0, 2).Format("2006-01-02")
	gigDay := time.Now().AddDate(0, 0, 9).Format("2006-01-02")
	var reh, gig struct{ ID int64 }
	want(t, anna.do("POST", "/api/planner/events", map[string]any{"day": rehDay, "part": "avond", "kind": "repetitie", "state": "bevestigd", "start": "19:30", "place": "Oefenruimte Noord", "setlist": rehSet.ID}, &reh), 201)
	want(t, anna.do("POST", "/api/planner/events", map[string]any{"day": gigDay, "part": "avond", "kind": "optreden", "state": "bevestigd", "place": "De Kade", "setlist": gigSet.ID}, &gig), 201)

	// ---- a new member before the first rehearsal: Begin hier's set row is the rehearsal's ----
	nina := joined(t, ts, st, een, "Nina")
	v, raw := startOf(t, nina, sEen)
	var row *struct{ Kind, Href, Title string }
	for _, w := range v.Widgets {
		if w.ID != "begin" {
			continue
		}
		var d struct{ Rows []struct{ Kind, Href, Title string } }
		json.Unmarshal(w.Data, &d)
		for i := range d.Rows {
			if d.Rows[i].Kind == "begin_set" {
				row = &d.Rows[i]
			}
		}
	}
	if row == nil || row.Href != "/setlijsten/"+itoa(rehSet.ID) {
		t.Fatalf("Begin hier's set row is not the next rehearsal's set (%d): %+v\n%s", rehSet.ID, row, raw)
	}

	// ---- the personal briefing for a rehearsal, from Nina's row ----
	base := "/api/planner/events/" + itoa(reh.ID) + "/briefs"
	var l struct{ Path string }
	want(t, anna.do("POST", base, map[string]any{"person": map[string]any{"member": meID(nina), "role": "bas"}}, &l), 201)
	res, err := http.Get(ts.URL + l.Path)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := io.ReadAll(res.Body)
	res.Body.Close()
	page := string(b)
	if res.StatusCode != 200 {
		t.Fatalf("rehearsal brief = %d", res.StatusCode)
	}
	for _, w := range []string{"Repetitie · Een", "Nachtbus", "Oefenruimte Noord", "19:30", `class="person">Nina`} {
		if !strings.Contains(page, w) {
			t.Fatalf("rehearsal brief lacks %q:\n%s", w, page)
		}
	}
	for _, no := range []string{"Optreden · Een", "regen", "Gage", "Kadeset"} {
		if strings.Contains(page, no) {
			t.Fatalf("rehearsal brief shows %q:\n%s", no, page)
		}
	}
	// The crew and room link stays a gig's: a rehearsal has no room to brief.
	want(t, anna.do("POST", base, map[string]any{"contact": true}, nil), 409)
	// An unconfirmed rehearsal gets no link, like a gig.
	var opt struct{ ID int64 }
	want(t, anna.do("POST", "/api/planner/events", map[string]any{"day": time.Now().AddDate(0, 0, 4).Format("2006-01-02"), "part": "avond", "kind": "repetitie", "state": "voorstel"}, &opt), 201)
	want(t, anna.do("POST", "/api/planner/events/"+itoa(opt.ID)+"/briefs", map[string]any{"person": map[string]any{"member": meID(nina), "role": "bas"}}, nil), 409)

	// ---- Leren voor for every band: Bram plays in Twee, deps in Een ----
	bram := newClient(t, ts.URL)
	inviteAs(t, anna, anna, bram, "invaller", "Bram")
	if code := joinWith(t, bram, st, twee, "Bram"); code != 200 {
		t.Fatalf("second band = %d", code)
	}
	want(t, anna.do("POST", "/api/leerlijsten", map[string]any{"member": meID2(t, bram, sEen)}, nil), 200)
	for _, tab := range []string{sEen, sTwee} {
		v, raw := startOf(t, bram, tab)
		if v.Learn == nil || v.Learn.Slug != sEen || v.Learn.Total != 1 || v.Learn.Band != "Een" {
			t.Fatalf("Leren voor with tab %s: %s", tab, raw)
		}
		if _, ok := v.widget("learn"); !ok {
			t.Fatalf("no Leren voor tile with tab %s: %s", tab, v.ids())
		}
	}
}

// meID2: the member id of c in the band with this slug.
func meID2(t *testing.T, c *client, slug string) int64 {
	t.Helper()
	var m struct{ ID int64 }
	want(t, c.do("GET", "/api/b/"+slug+"/me", nil, &m), 200)
	return m.ID
}

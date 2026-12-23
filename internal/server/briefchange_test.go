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

// Dep, venue and helpers see what changed (S87, A1 proposal 1F). A brief
// link opened after the gig's set or times changed says so on top with the
// day ("Gewijzigd op …: set, tijden"); a link made after the change says
// nothing. A set change tells the band's invallers on that gig (bell, and
// push and mail under Afspraken), once while unread, never the lids, the
// editor or an invaller not on the gig; a rename alone tells nobody. The one
// link for the room carries the room needs when ticked: counts and kinds,
// never a name.
func TestBriefSaysWhatChanged(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Band")
	a := joined(t, ts, st, ws, "Anneloes")
	b := joined(t, ts, st, ws, "Bert")
	inv := newClient(t, ts.URL)
	inviteAs(t, a, a, inv, "invaller", "Invalster")
	other := newClient(t, ts.URL)
	inviteAs(t, a, a, other, "invaller", "Reserve")
	vid := meID(inv)

	s1, _ := mkSong(t, a, "Title: Nachtbus\nKey: G\n\n[Couplet]\nG D\nvlinderkoorts in de stille straat\n")
	s2, _ := mkSong(t, a, "Title: Ochtendtrein\nKey: A\n\n[Intro]\nA\n")
	var sl struct {
		ID  int64
		Rev int64
	}
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Winterset", "items": []any{map[string]any{"song": s1}}}, &sl), 201)
	day := time.Now().AddDate(0, 0, 10).Format("2006-01-02")
	var ev store.Event
	want(t, a.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "optreden", "start": "20:30", "place": "De Zaal",
		"setlist": sl.ID, "details": map[string]any{"load_in": "18:00", "set_start": "20:30"}}, &ev), 201)
	want(t, a.do("PUT", "/api/planner/events/"+itoa(ev.ID)+"/lineup", map[string]any{"slots": []store.LineupSlot{{Role: "bas", Member: vid}, {Role: "gitaar", Member: meID(b)}}}, nil), 200)

	base := "/api/planner/events/" + itoa(ev.ID) + "/briefs"
	type link struct{ Ref, Path string }
	var dep, room, plain link
	want(t, a.do("POST", base, map[string]any{"person": map[string]any{"member": vid, "role": "bas"}}, &dep), 201)
	want(t, a.do("POST", base, map[string]any{"setlist": true, "plot": true, "needs": true}, &room), 201)
	want(t, a.do("POST", base, map[string]any{}, &plain), 201)
	// The links were made an hour ago: what changes now is after them.
	if _, err := st.DB.Exec(`UPDATE event_brief_links SET created_at = created_at - 3600 WHERE event_id = ?`, ev.ID); err != nil {
		t.Fatal(err)
	}
	var list struct{ Links []store.BriefLink }
	want(t, a.do("GET", base, nil, &list), 200)
	needsTicked := false
	for _, l := range list.Links {
		needsTicked = needsTicked || l.Ref == room.Ref && l.Needs
	}
	if !needsTicked {
		t.Fatalf("the room's link does not keep its needs tick: %+v", list.Links)
	}

	get := func(p string) string {
		t.Helper()
		res, err := http.Get(ts.URL + p)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		body, _ := io.ReadAll(res.Body)
		if res.StatusCode != 200 {
			t.Fatalf("%s = %d", p, res.StatusCode)
		}
		return string(body)
	}
	setNotices := func(c *client) int {
		t.Helper()
		var ns []store.Notice
		want(t, c.do("GET", "/api/notices", nil, &ns), 200)
		n := 0
		for _, x := range ns {
			if x.Kind == "event" && x.What == "set" && x.Event == ev.ID && !x.Read {
				n++
			}
		}
		return n
	}
	for _, p := range []string{dep.Path, room.Path, plain.Path} {
		if page := get(p); strings.Contains(page, `class="changed"`) {
			t.Fatalf("%s says changed before anything changed:\n%s", p, page)
		}
	}

	// A rename alone is no set change.
	want(t, a.do("GET", "/api/setlists/"+itoa(sl.ID), nil, &sl), 200)
	want(t, a.do("PUT", "/api/setlists/"+itoa(sl.ID), map[string]any{"name": "Winterset 2", "rev": sl.Rev, "items": []any{map[string]any{"song": s1}}}, &sl), 200)
	if n := setNotices(inv); n != 0 {
		t.Fatalf("a rename told the invaller (%d)", n)
	}
	if page := get(dep.Path); strings.Contains(page, `class="changed"`) {
		t.Fatalf("a rename shows as a change:\n%s", page)
	}

	// The set changes: the invaller on the gig hears it once, nobody else does.
	want(t, a.do("PUT", "/api/setlists/"+itoa(sl.ID), map[string]any{"name": "Winterset 2", "rev": sl.Rev, "items": []any{map[string]any{"song": s2}, map[string]any{"song": s1}}}, &sl), 200)
	want(t, a.do("PUT", "/api/setlists/"+itoa(sl.ID), map[string]any{"name": "Winterset 2", "rev": sl.Rev, "items": []any{map[string]any{"song": s2}, map[string]any{"song": s1, "transpose": 2}}}, &sl), 200)
	if n := setNotices(inv); n != 1 {
		t.Fatalf("the gig's invaller has %d set notices, want 1", n)
	}
	for name, c := range map[string]*client{"the editor": a, "a lid": b, "an invaller not on the gig": other} {
		if n := setNotices(c); n != 0 {
			t.Fatalf("%s was told (%d)", name, n)
		}
	}
	// Push and mail say the gig and that its set changed, never a title.
	var ns []store.Notice
	want(t, inv.do("GET", "/api/notices", nil, &ns), 200)
	for _, n := range ns {
		if n.Kind == "event" && n.What == "set" {
			al := alertOf(store.BandNotice{Notice: n})
			if al == nil || al.Kind != "events" || !strings.Contains(al.Body, "de set is gewijzigd") || strings.Contains(al.Body, "Nachtbus") || strings.Contains(al.Body, "Ochtendtrein") {
				t.Fatalf("alert = %+v", al)
			}
		}
	}

	today := textFor("nl").Long(time.Now().Format("2006-01-02"))
	page := get(dep.Path)
	if !strings.Contains(page, `<p class="changed" role="status"><b>Gewijzigd op `+today+`:</b> set</p>`) {
		t.Fatalf("the dep's page does not say the set changed today:\n%s", page)
	}
	if page := get(room.Path); !strings.Contains(page, `<b>Gewijzigd op `+today+`:</b> set</p>`) {
		t.Fatalf("the room's page (set ticked) does not say the set changed:\n%s", page)
	}
	if page := get(plain.Path); strings.Contains(page, `class="changed"`) {
		t.Fatalf("a link without the set says the set changed:\n%s", page)
	}

	// The times change: every link says so; the set stays on those that show it.
	want(t, a.do("GET", "/api/planner/events/"+itoa(ev.ID), nil, &ev), 200)
	want(t, a.do("PUT", "/api/planner/events/"+itoa(ev.ID), map[string]any{"day": day, "part": "avond", "kind": "optreden", "start": "21:00", "place": "De Zaal",
		"setlist": sl.ID, "rev": ev.Rev, "details": map[string]any{"load_in": "18:30", "set_start": "21:00"}}, &ev), 200)
	if page := get(dep.Path); !strings.Contains(page, `:</b> set, tijden</p>`) {
		t.Fatalf("the dep's page does not say set and times:\n%s", page)
	}
	if page := get(plain.Path); !strings.Contains(page, `:</b> tijden</p>`) {
		t.Fatalf("the plain link does not say the times changed:\n%s", page)
	}
	if page := get(dep.Path + "?lang=en"); !strings.Contains(page, "Changed on ") || !strings.Contains(page, "set, times") {
		t.Fatalf("the English page does not say what changed:\n%s", page)
	}

	// Another set linked to the gig is a set change too; the invaller read the first.
	want(t, inv.do("POST", "/api/notices/seen", nil, nil), 204)
	var sl2 struct{ ID int64 }
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Zomerset", "items": []any{map[string]any{"song": s1}}}, &sl2), 201)
	want(t, a.do("PUT", "/api/planner/events/"+itoa(ev.ID), map[string]any{"day": day, "part": "avond", "kind": "optreden", "start": "21:00", "place": "De Zaal",
		"setlist": sl2.ID, "rev": ev.Rev, "details": map[string]any{"load_in": "18:30", "set_start": "21:00"}}, &ev), 200)
	if n := setNotices(inv); n != 1 {
		t.Fatalf("another set linked: the invaller has %d unread set notices, want 1", n)
	}

	// A link made after the changes says nothing changed.
	var fresh link
	want(t, a.do("POST", base, map[string]any{"setlist": true}, &fresh), 201)
	if page := get(fresh.Path); strings.Contains(page, `class="changed"`) {
		t.Fatalf("a fresh link says changed:\n%s", page)
	}

	// The room needs on the one link: counts and kinds, never a name.
	var nv struct{ Rev int64 }
	want(t, a.do("GET", "/api/planner/events/"+itoa(ev.ID)+"/needs", nil, &nv), 200)
	want(t, a.do("PUT", "/api/planner/events/"+itoa(ev.ID)+"/needs", map[string]any{"rev": nv.Rev, "op": map[string]any{"op": "extra", "item": map[string]any{"k": "monitor", "n": 2}}}, &nv), 200)
	want(t, a.do("PUT", "/api/planner/events/"+itoa(ev.ID)+"/needs", map[string]any{"rev": nv.Rev, "op": map[string]any{"op": "extra", "item": map[string]any{"k": "stroom", "n": 1}, "member": meID(a)}}, &nv), 200)
	page = get(room.Path)
	for _, w := range []string{"<h2>Wat we nodig hebben</h2>", "Graag van de zaal:</b> 2 monitors", "Nemen we zelf mee:</b> stekkerdoos"} {
		if !strings.Contains(page, w) {
			t.Fatalf("the room's page lacks %q:\n%s", w, page)
		}
	}
	for _, no := range []string{"Anneloes", "Bert", "Invalster", "vlinderkoorts"} {
		if strings.Contains(page, no) {
			t.Fatalf("the room's page leaks %q:\n%s", no, page)
		}
	}
	if page := get(plain.Path); strings.Contains(page, "Wat we nodig hebben") {
		t.Fatalf("a link without the needs tick shows them:\n%s", page)
	}
}

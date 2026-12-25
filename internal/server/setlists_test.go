package server

import (
	"context"
	"testing"
)

type setDoc struct {
	ID    int64
	Name  string
	Rev   int64
	Date  string
	Place string
	Items []SetItem
}

func TestSetlistTiming(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	first, _ := st.CreateWorkspace(ctx, "First")
	other, _ := st.CreateWorkspace(ctx, "Other")
	a := joined(t, ts, st, first, "Jo")
	b := joined(t, ts, st, other, "Liz")
	var own, foreign struct{ ID int64 }
	if a.do("POST", "/api/songs", map[string]string{"body": "Title: Wind\nBPM: 82,5\nDuur: 3:10\n[Verse]\nTempo: 222"}, &own) != 201 || b.do("POST", "/api/songs", map[string]string{"body": "Title: Cloud\nTempo: 168"}, &foreign) != 201 {
		t.Fatal("songs")
	}
	for _, name := range []string{"Friday", "Saturday"} {
		if a.do("POST", "/api/setlists", map[string]any{"name": name, "items": []SetItem{{Song: own.ID}, {Song: foreign.ID}, {Song: own.ID}}}, nil) != 201 {
			t.Fatal("set")
		}
	}
	var sets []struct {
		Timing map[int64]setTiming
		Items  []SetItem
	}
	if a.do("GET", "/api/setlists?timing=1", nil, &sets) != 200 || len(sets) != 2 {
		t.Fatal("list")
	}
	for _, set := range sets {
		if len(set.Timing) != 1 || set.Timing[own.ID] != (setTiming{"82,5", "3:10"}) || set.Items[0].BPM != nil {
			t.Fatalf("unexpected timing %+v", set)
		}
	}
}

func TestSetlistPedalSuggestion(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	one, _ := st.CreateWorkspace(ctx, "One")
	two, _ := st.CreateWorkspace(ctx, "Two")
	a, b := joined(t, ts, st, one, "Anna"), joined(t, ts, st, two, "Bas")
	add := func(c *client, date string, item map[string]any) setDoc {
		t.Helper()
		var d setDoc
		if code := c.do("POST", "/api/setlists", map[string]any{"date": date, "items": []any{item}}, &d); code != 201 {
			t.Fatal(code)
		}
		return d
	}
	song := map[string]any{"song": 1}
	add(b, "2027-01-03", song)
	add(a, "2027-01-01", song)
	add(a, "2027-01-03", map[string]any{"break": true})
	want := func(id, rev int64, date string) {
		t.Helper()
		var got *setDoc
		code := a.do("GET", "/api/setlists?upcoming=2027-01-03", nil, &got)
		if code != 200 || (id == 0 && got != nil) || (id != 0 && (got == nil || got.ID != id || got.Rev != rev || got.Date != date || len(got.Items) != 0)) {
			t.Fatalf("want %d/%d on %q, got %d %+v", id, rev, date, code, got)
		}
	}
	want(0, 0, "")
	later := add(a, "2027-01-18", song)
	want(later.ID, later.Rev, later.Date)
	first := add(a, "2027-01-05", song)
	var e struct{ ID, Rev int64 }
	if code := a.do("POST", "/api/planner/events", map[string]any{"day": "2027-01-15", "part": "avond", "kind": "optreden", "setlist": first.ID}, &e); code != 201 {
		t.Fatal(code)
	}
	want(first.ID, first.Rev, "2027-01-15")
	if code := a.do("PUT", "/api/planner/events/"+itoa(e.ID)+"/state", map[string]any{"state": "geschrapt", "rev": e.Rev}, nil); code != 200 {
		t.Fatal(code)
	}
	want(later.ID, later.Rev, later.Date)
	if code := a.do("GET", "/api/setlists?upcoming=never", nil, nil); code != 400 {
		t.Fatal(code)
	}
}

func TestSetlists(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws1, _ := st.CreateWorkspace(ctx, "One")
	ws2, _ := st.CreateWorkspace(ctx, "Two")
	a := joined(t, ts, st, ws1, "Anna")
	b := joined(t, ts, st, ws1, "Bas")
	x := joined(t, ts, st, ws2, "X")

	var d setDoc
	body := map[string]any{"name": "Café de Zon", "date": "2026-12-20", "place": "Utrecht",
		"items": []map[string]any{{"song": 1, "transpose": -1, "note": "90 BPM", "bpm": 118}, {"break": true, "note": "pauze"}, {"song": 2, "capo": 2}}}
	if code := a.do("POST", "/api/setlists", body, &d); code != 201 {
		t.Fatalf("create = %d", code)
	}
	if d.Name != "Café de Zon" || d.Date != "2026-12-20" || len(d.Items) != 3 || d.Items[0].Transpose != -1 || !d.Items[1].Break || d.Items[2].Capo == nil || *d.Items[2].Capo != 2 || d.Items[0].Capo != nil || d.Items[0].BPM == nil || *d.Items[0].BPM != 118 || d.Items[2].BPM != nil {
		t.Fatalf("doc = %+v", d)
	}
	path := "/api/setlists/" + itoa(d.ID)

	if code := x.do("GET", path, nil, nil); code != 404 {
		t.Fatalf("other band GET = %d", code)
	}
	var list []setDoc
	if code := b.do("GET", "/api/setlists", nil, &list); code != 200 || len(list) != 1 {
		t.Fatalf("list = %d %+v", code, list)
	}

	// Edit on the current rev, then a stale edit gets 409 with the current list.
	body["rev"] = d.Rev
	body["name"] = "Café de Zon (zaterdag)"
	var d2 setDoc
	if code := b.do("PUT", path, body, &d2); code != 200 || d2.Rev != d.Rev+1 {
		t.Fatalf("put = %d %+v", code, d2)
	}
	var conflict struct{ Current setDoc }
	if code := a.do("PUT", path, body, &conflict); code != 409 || conflict.Current.Items[0].BPM == nil || *conflict.Current.Items[0].BPM != 118 || conflict.Current.Name != "Café de Zon (zaterdag)" {
		t.Fatalf("stale put = %d %+v", code, conflict)
	}

	// Validation.
	for _, bad := range []map[string]any{
		{"name": "x", "items": []map[string]any{{"song": 1, "break": true}}},
		{"name": "x", "items": []map[string]any{{}}},
		{"name": "x", "items": []map[string]any{{"song": 1, "transpose": 12}}},
		{"name": "x", "items": []map[string]any{{"song": 1, "bpm": 0}}},
		{"name": "x", "items": []map[string]any{{"song": 1, "bpm": 29}}},
		{"name": "x", "items": []map[string]any{{"song": 1, "bpm": 301}}},
		{"name": "x", "items": []map[string]any{{"song": 1, "bpm": 92.5}}},
		{"name": "x", "items": []map[string]any{{"break": true, "bpm": 100}}},
		{"name": "x", "date": "20-12-2026", "items": []map[string]any{}},
	} {
		if code := a.do("POST", "/api/setlists", bad, nil); code != 400 {
			t.Fatalf("bad %v = %d", bad, code)
		}
	}

	if code := a.do("DELETE", path, nil, nil); code != 204 {
		t.Fatalf("delete = %d", code)
	}
	if code := a.do("GET", path, nil, nil); code != 404 {
		t.Fatalf("after delete = %d", code)
	}
}

// S52: a set names the appointments it belongs to, the one home of the gig's
// day and place; cancelled ones and other bands' are left out, and a set's
// own old date and place still come back as stored.
func TestSetlistGigs(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	one, _ := st.CreateWorkspace(ctx, "One")
	two, _ := st.CreateWorkspace(ctx, "Two")
	a, b := joined(t, ts, st, one, "Anna"), joined(t, ts, st, two, "Bas")
	var set, other struct{ ID int64 }
	if a.do("POST", "/api/setlists", map[string]any{"name": "Zaterdag", "date": "2027-01-02", "place": "Oud", "items": []any{}}, &set) != 201 ||
		a.do("POST", "/api/setlists", map[string]any{"name": "Los", "items": []any{}}, &other) != 201 {
		t.Fatal("sets")
	}
	var gig, gone struct {
		ID  int64
		Rev int64
	}
	if a.do("POST", "/api/planner/events", map[string]any{"day": "2027-01-09", "part": "avond", "kind": "optreden", "start": "20:30", "place": "De Kelder", "setlist": set.ID}, &gig) != 201 ||
		a.do("POST", "/api/planner/events", map[string]any{"day": "2027-01-03", "part": "avond", "kind": "repetitie", "setlist": set.ID}, &gone) != 201 {
		t.Fatal("events")
	}
	if code := a.do("PUT", "/api/planner/events/"+itoa(gone.ID)+"/state", map[string]any{"state": "geschrapt", "rev": gone.Rev}, nil); code != 200 {
		t.Fatal("cancel", code)
	}
	b.do("POST", "/api/planner/events", map[string]any{"day": "2027-01-09", "part": "avond", "kind": "optreden", "setlist": set.ID}, nil)
	type doc struct {
		ID     int64
		Date   string
		Place  string
		Events []struct {
			ID    int64
			Day   string
			Kind  string
			Start string
			Place string
		}
	}
	var got doc
	if a.do("GET", "/api/setlists/"+itoa(set.ID), nil, &got) != 200 {
		t.Fatal("get")
	}
	if len(got.Events) != 1 || got.Events[0].ID != gig.ID || got.Events[0].Day != "2027-01-09" || got.Events[0].Place != "De Kelder" || got.Events[0].Start != "20:30" || got.Events[0].Kind != "optreden" {
		t.Fatalf("set events %+v", got.Events)
	}
	if got.Date != "2027-01-02" || got.Place != "Oud" {
		t.Fatalf("the set's own date and place must stay: %+v", got)
	}
	var list []doc
	// One set per gig (M18): the cancelled rehearsal linked its own copy, which lists no live gig.
	if a.do("GET", "/api/setlists", nil, &list) != 200 || len(list) != 3 {
		t.Fatal("list")
	}
	for _, l := range list {
		if (l.ID == set.ID) != (len(l.Events) == 1) {
			t.Fatalf("list events %+v", l)
		}
	}
}

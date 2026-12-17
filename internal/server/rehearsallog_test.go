package server

import (
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestRehearsalReview(t *testing.T) {
	f := newTakeFixture(t)
	a, b := f.a, f.b
	ev := mkEvent(t, a, "2026-12-12", "avond", "repetitie")
	two, _ := mkSong(t, a, "Title: Tweede\n")
	items := []agendaItem{
		{ID: "a", Song: f.song, Done: true}, {ID: "b", Song: two, Done: true, Section: "Brug"},
		{ID: "c", Song: two, Done: true}, {ID: "d", Topic: "Pauze", Done: true},
		{ID: "e", Song: f.song, Moved: 3, Done: true}, {ID: "f", Song: two},
	}
	agenda := "/api/agenda/" + itoa(ev.ID)
	path := "/api/played/rehearsal/" + itoa(ev.ID) + "/review"
	want(t, b.do("PUT", agenda, map[string]any{"items": items}, nil), 200)
	get := func() store.RehearsalReview {
		t.Helper()
		var r store.RehearsalReview
		want(t, b.do("GET", path, nil, &r), 200)
		return r
	}
	add := func(base string, song int64, n, code int) {
		t.Helper()
		want(t, b.do("POST", path, store.RehearsalCorrection{Base: base, Add: map[int64]int{song: n}}, nil), code)
	}
	r := get()
	if r.Existing != nil || len(r.Songs) != 2 || r.Songs[0].Done != 1 || r.Songs[0].Logged != 0 || r.Songs[1].Done != 2 || !eq(r.Songs[1].Sections, "Brug") {
		t.Fatalf("private or incomplete items in review: %+v", r)
	}
	outside, _ := f.st.CreateWorkspace(t.Context(), "Outside")
	x := joined(t, f.ts, f.st, outside, "X")
	want(t, x.do("GET", path, nil, nil), 404)
	want(t, x.do("POST", path, store.RehearsalCorrection{Base: r.Base, Add: map[int64]int{two: 1}}, nil), 404)
	add(r.Base, two, 3, 400)
	add(r.Base, two, -1, 400)
	add(r.Base, 999999, 1, 400)
	// A whole private round contributes nothing. Sharing it after preview
	// invalidates the plan even before the next automatic log read.
	f.edit["chapters"] = []any{
		map[string]any{"start": 0.2, "end": 0.8, "song": f.song},
		map[string]any{"start": 1.0, "end": 1.5, "song": f.song},
		map[string]any{"start": 1.7, "end": 2.2, "title": "Losse titel"}}
	f.edit["skips"] = []any{}
	f.save(t)
	if g := get(); g.Base != r.Base {
		t.Fatal("private round changed the review")
	}
	share(t, a, f.src.ID)
	add(r.Base, two, 1, 409)
	r = get()
	if r.Existing == nil || !r.Existing.Auto || r.Songs[0].Logged != 2 || !eq(names(r.Existing), "Een", "Een", "Losse titel") {
		t.Fatalf("auto review: %+v", r)
	}
	add(r.Base, f.song, 1, 400)
	want(t, a.do("PUT", agenda, map[string]any{"items": items, "rev": 1}, nil), 200)
	add(r.Base, two, 1, 409)
	r = get()
	add(r.Base, two, 1, 204)
	add(r.Base, two, 1, 409)
	p := eventPlayed(t, a, ev.ID)
	if p.Auto || p.ID != r.Existing.ID || !eq(names(p), "Een", "Een", "Losse titel", "Tweede") {
		t.Fatalf("lost repeats or duplicate correction: %+v", p)
	}
	// Keep a deliberate omission, a handwritten note and every frozen row.
	r = get()
	p.Note = "Alleen de tweede"
	p.Items = p.Items[1:]
	want(t, a.do("PUT", "/api/played/"+itoa(p.ID), p, nil), 200)
	add(r.Base, two, 1, 409)
	r = get()
	add(r.Base, two, 1, 204)
	p = eventPlayed(t, b, ev.ID)
	if p.Note != "Alleen de tweede" || !eq(names(p), "Een", "Losse titel", "Tweede", "Tweede") {
		t.Fatal(p)
	}
	add(get().Base, two, 1, 400)
	want(t, a.do("POST", "/api/played/"+itoa(p.ID)+"/reset", nil, nil), 200)
	if p = eventPlayed(t, b, ev.ID); !p.Auto || !eq(names(p), "Een", "Een", "Losse titel") {
		t.Fatal(p)
	}
	setTierDB(t, f.st, b, "aanhang")
	want(t, b.do("GET", path, nil, nil), 403)
	want(t, b.do("POST", path, store.RehearsalCorrection{Base: r.Base, Add: map[int64]int{two: 1}}, nil), 403)
}

func TestRehearsalWithoutRecording(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(t.Context(), "Trio")
	a := joined(t, ts, st, ws, "Anna")
	one, _ := mkSong(t, a, "Title: Rondje\n")
	two, _ := mkSong(t, a, "Title: Tweede\n")
	var sl struct{ ID int64 }
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Set", "items": []SetItem{{Song: one, Transpose: 2}, {Song: two}, {Song: one, Transpose: -1}}}, &sl), 201)
	var ev store.Event
	want(t, a.do("POST", "/api/planner/events", map[string]any{"kind": "repetitie", "day": "2026-11-02", "part": "avond", "setlist": sl.ID}, &ev), 201)
	items := []agendaItem{{ID: "a", Song: one, Done: true}, {ID: "b", Song: two, Done: true}, {ID: "c", Song: one, Done: true}}
	want(t, a.do("PUT", "/api/agenda/"+itoa(ev.ID), map[string]any{"items": items}, nil), 200)
	path := "/api/played/rehearsal/" + itoa(ev.ID) + "/review"
	var r store.RehearsalReview
	want(t, a.do("GET", path, nil, &r), 200)
	if eventPlayed(t, a, ev.ID) != nil {
		t.Fatal("preview created an entry")
	}
	edit := store.RehearsalCorrection{Base: r.Base, Add: map[int64]int{one: 2, two: 1}}
	want(t, a.do("POST", path, edit, nil), 204)
	want(t, a.do("POST", path, edit, nil), 409)
	p := eventPlayed(t, a, ev.ID)
	if p.Auto || p.Setlist != sl.ID || !eq(names(p), "Rondje", "Tweede", "Rondje") || p.Items[0].Transpose != 2 || p.Items[2].Transpose != -1 {
		t.Fatal(p)
	}
}

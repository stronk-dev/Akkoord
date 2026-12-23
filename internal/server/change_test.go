package server

import (
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestChangeDecisions(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ctx := t.Context()
	ws, _ := st.CreateWorkspace(ctx, "Kwartet")
	other, _ := st.CreateWorkspace(ctx, "Elders")
	a, b, c := joined(t, ts, st, ws, "Anna"), joined(t, ts, st, ws, "Bas"), joined(t, ts, st, ws, "Mira")
	inv, out := joined(t, ts, st, ws, "Vic"), joined(t, ts, st, other, "Jo")
	setTierDB(t, st, inv, store.TierInvaller)
	const original = "Title: Zonlicht\nKey: C\nTempo: 90 triolen\nNotes: Zacht\n\n[Intro]\nC    G\nla la\n"
	song, _ := mkSong(t, a, original)
	path := "/api/songs/" + itoa(song)
	get := func() store.SongDoc {
		t.Helper()
		var d store.SongDoc
		want(t, b.do("GET", path, nil, &d), 200)
		return d
	}
	const route = "/api/threads/change"
	proposal := func(kind string) store.ChangeProposal {
		d := get()
		return store.ChangeProposal{Kind: kind, Song: song, Base: d.Rev, Status: d.Status, Deadline: time.Now().Add(time.Hour).UnixMilli()}
	}
	proposer := a
	var p store.Conv
	var root string
	makeChange := func(q store.ChangeProposal) {
		t.Helper()
		p = store.Conv{}
		want(t, proposer.do("POST", route, q, &p), 201)
		if p.Scope != "internal" || p.Decision == nil || p.Decision.Change == nil || p.Decision.Change.Kind != q.Kind || len(p.Waiting) != 3 {
			t.Fatalf("bad proposal %+v", p)
		}
		root = "/api/threads/" + itoa(p.ID)
	}
	read := func() store.Conv {
		t.Helper()
		var v struct{ Thread store.Conv }
		want(t, b.do("GET", root, nil, &v), 200)
		return v.Thread
	}
	due := func(state string) {
		t.Helper()
		if _, err := st.DB.Exec("UPDATE conversations SET decision_due=1 WHERE id=?", p.ID); err != nil {
			t.Fatal(err)
		}
		for range 2 {
			if _, err := st.ResolveDecisions(ctx); err != nil {
				t.Fatal(err)
			}
		}
		if d := read().Decision; d == nil || d.State != state {
			t.Fatalf("expected %s, got %+v", state, d)
		}
	}
	undo := func(code int) {
		t.Helper()
		want(t, b.do("POST", root+"/decision", map[string]string{"action": "undo"}, nil), code)
	}
	q := proposal("key")
	q.Steps = -2
	q.Body = strings.NewReplacer("Key: C", "Key: Bb", "C    G", "Bb   F").Replace(original)
	bad := q
	bad.Body = strings.ReplaceAll(q.Body, "la la", "other words")
	want(t, a.do("POST", route, bad, nil), 400)
	bad.Body = strings.ReplaceAll(q.Body, "Bb   F", "C    G")
	want(t, a.do("POST", route, bad, nil), 400)
	// An invaller offers only a key change, as a guest's proposal (S66, guestchange_test.go).
	tempo := proposal("tempo")
	tempo.BPM = 118
	want(t, inv.do("POST", route, tempo, nil), 403)
	want(t, out.do("POST", route, q, nil), 404)
	makeChange(q)
	want(t, out.do("GET", root, nil, nil), 404)
	want(t, inv.do("GET", root, nil, nil), 404)
	want(t, a.do("POST", route, q, nil), 409)
	want(t, b.do("POST", root+"/decision", map[string]string{"action": "mute"}, nil), 200)
	remind := store.Reminder{Conv: p.ID}
	want(t, a.do("POST", "/api/reminders", remind, nil), 200)
	want(t, b.do("POST", "/api/reminders", remind, nil), 200)
	reminderCount(t, b, 0)
	reminderCount(t, c, 1)
	reminderCount(t, inv, 0)
	want(t, c.do("POST", root+"/vote", map[string]string{"choice": "ja"}, nil), 200)
	reminderCount(t, c, 0)
	if len(read().Waiting) != 2 {
		t.Fatal("did not remove respondent")
	}
	want(t, a.do("POST", root+"/decision", map[string]any{"action": "apply", "review": p.Decision.Review}, nil), 409)
	due("applied")
	want(t, a.do("POST", "/api/reminders", remind, nil), 404)
	if d := get(); d.Body != q.Body || d.Rev == q.Base {
		t.Fatalf("key %+v", d)
	}
	undo(200)
	if d := get(); d.Body != original || d.Rev == q.Base {
		t.Fatalf("undo %+v", d)
	}
	want(t, a.do("POST", route, q, nil), 409)

	q = proposal("tempo")
	q.BPM = 118
	makeChange(q)
	want(t, b.do("POST", root+"/vote", map[string]string{"choice": "nee"}, nil), 200)
	due("blocked")
	if get().Rev != q.Base {
		t.Fatal("objection ignored")
	}
	makeChange(q)
	for _, m := range []*client{a, b, c} {
		want(t, m.do("POST", root+"/vote", map[string]string{"choice": "ja"}, nil), 200)
	}
	if d := get(); !strings.Contains(d.Body, "Tempo: 118 triolen") || read().Decision.Method != "unanimous" {
		t.Fatal(d.Body)
	}
	undo(200)

	q = proposal("stop")
	makeChange(q)
	due("applied")
	if d := get(); d.Status != "nietmeer" || d.Archived == 0 {
		t.Fatal(d)
	}
	undo(200)
	if get().Status != q.Status {
		t.Fatal("status restore")
	}
	makeChange(q)
	for _, s := range []string{"klaar", "oefenen", q.Status} {
		want(t, b.do("PATCH", path, map[string]string{"status": s}, nil), 200)
	}
	due("stale")

	proposer = c
	q = proposal("ending")
	q.Ending = "Samen stoppen op vier"
	makeChange(q)
	due("applied")
	d := get()
	if !strings.Contains(d.Body, "Notes: Einde: Samen stoppen op vier\n") || !strings.Contains(d.Body, "Notes: Zacht") {
		t.Fatal(d.Body)
	}
	want(t, c.do("PUT", path, map[string]any{"body": d.Body + "D\n", "base": d.Rev}, nil), 200)
	undo(409)
	q = proposal("ending")
	q.Ending = "Uit laten klinken"
	makeChange(q)
	want(t, b.do("PUT", path, map[string]any{"body": original, "base": q.Base}, nil), 200)
	due("stale")
	if get().Body != original {
		t.Fatal("overwrote a concurrent edit")
	}

	var set struct {
		ID, Rev int64
		Items   []SetItem
	}
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Kade", "items": []SetItem{{Song: song, Transpose: 2}, {Break: true}}}, &set), 201)
	sl := "/api/setlists/" + itoa(set.ID)
	q = store.ChangeProposal{Kind: "setlist", Setlist: set.ID, Base: set.Rev, From: 1, To: 2, Deadline: q.Deadline}
	makeChange(q)
	due("applied")
	want(t, b.do("GET", sl, nil, &set), 200)
	if set.Items[1].Transpose != 2 || set.Rev != q.Base+1 {
		t.Fatal(set)
	}
	undo(200)
	set.Items = nil
	want(t, b.do("GET", sl, nil, &set), 200)
	if set.Items[0].Transpose != 2 || set.Rev != q.Base+2 {
		t.Fatal(set)
	}
	q.Base = set.Rev
	makeChange(q)
	want(t, b.do("PUT", sl, map[string]any{"rev": set.Rev, "name": "Nieuw", "items": []SetItem{}}, nil), 200)
	due("stale")

	var rec recDoc
	want(t, a.do("POST", "/api/recordings", map[string]any{"day": "2026-12-12", "size": 1000}, &rec), 201)
	rpath := "/api/recordings/" + itoa(rec.ID)
	chunk(a, rec.ID, 0, fakeMP3(1000))
	want(t, a.do("POST", rpath+"/complete", nil, &rec), 200)
	want(t, a.do("PUT", rpath, map[string]any{"name": "Concert", "day": "2026-12-12", "state": "published", "duration": 120, "rev": rec.Rev,
		"chapters": []any{map[string]any{"start": 10, "end": 80, "title": "Zonlicht", "song": song}}}, &rec), 200)
	q = proposal("reference")
	q.Recording, q.RecordingRev, q.Chapter = rec.ID, rec.Rev, rec.Chapters[0].ID
	want(t, c.do("POST", route, q, nil), 404)
	share(t, a, rec.ID)
	want(t, a.do("GET", rpath, nil, &rec), 200)
	q.RecordingRev = rec.Rev
	makeChange(q)
	due("applied")
	refs := func() int64 {
		var n int64
		if err := st.DB.QueryRow("SELECT count(*) FROM song_refs WHERE song_id=? AND chapter=?", song, q.Chapter).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	if refs() != 1 {
		t.Fatal("no reference")
	}
	undo(200)
	if refs() != 0 {
		t.Fatal("reference not cleared")
	}
	makeChange(q)
	if _, err := st.DB.Exec("UPDATE recordings SET visibility='private' WHERE id=?", rec.ID); err != nil {
		t.Fatal(err)
	}
	if d := read().Decision.Change; d.Recording != 0 || strings.Contains(d.After, "Concert") {
		t.Fatal("private take disclosed", d)
	}
	due("stale")
	if refs() != 0 {
		t.Fatal("private take applied")
	}
}

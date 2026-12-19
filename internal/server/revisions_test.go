package server

import (
	"context"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Decision 3 (docs/UX.md §4b3 (edit model)): grips in revisions, kinds and labels,
// restore with the grips. The song's text and grips are one revision.

type gripDoc struct {
	ID    int64
	Rev   int64
	Body  string
	Sheet *struct {
		ID     int64
		Rev    int64
		Chords []map[string]any
	}
	GripsKnown *bool `json:"grips_known"`
}

type revDoc struct {
	Body   string
	Chords []map[string]any
	Kind   string
	Label  string
}

func chordsOf(d gripDoc) []string {
	if d.Sheet == nil {
		return nil
	}
	out := []string{}
	for _, c := range d.Sheet.Chords {
		out = append(out, c["n"].(string))
	}
	return out
}

func newRevSong(t *testing.T, c *client, body string) (gripDoc, string) {
	t.Helper()
	var d gripDoc
	want(t, c.do("POST", "/api/songs", map[string]string{"body": body}, &d), 201)
	return d, "/api/songs/" + itoa(d.ID)
}

func TestSongTextAndGripsSaveAtomically(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Band")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	d, path := newRevSong(t, a, "Title: S\n[V]\nC\nla\n")
	first := d.Rev

	// Text and grips in one call; the sheet is created (id 0) with the revision.
	want(t, a.do("PUT", path, map[string]any{"body": "Title: S\n[V]\nD\nla\n", "base": first, "kind": "transpose", "label": "Getransponeerd +2",
		"sheet": map[string]any{"id": 0, "rev": 0, "chords": []any{grip("D")}}}, &d), 200)
	if d.Sheet == nil || len(d.Sheet.Chords) != 1 || d.Rev == first {
		t.Fatalf("atomic save = %+v", d)
	}
	var r revDoc
	a.do("GET", path+"/revisions/"+itoa(d.Rev), nil, &r)
	if r.Kind != "transpose" || r.Label != "Getransponeerd +2" || len(r.Chords) != 1 || r.Chords[0]["n"] != "D" {
		t.Fatalf("revision = %+v", r)
	}
	// The first revision has the grips of its time: none.
	a.do("GET", path+"/revisions/"+itoa(first), nil, &r)
	if r.Chords == nil || len(r.Chords) != 0 {
		t.Fatalf("first revision grips = %+v", r.Chords)
	}

	// A stale grips rev aborts the text too: nothing is written.
	head, sheet := d.Rev, d.Sheet
	var conflict struct{ Current gripDoc }
	want(t, b.do("PUT", path, map[string]any{"body": "Title: S\n[V]\nE\nla\n", "base": head,
		"sheet": map[string]any{"id": sheet.ID, "rev": sheet.Rev - 1, "chords": []any{grip("E")}}}, &conflict), 409)
	a.do("GET", path, nil, &d)
	if d.Rev != head || d.Body != "Title: S\n[V]\nD\nla\n" || chordsOf(d)[0] != "D" {
		t.Fatalf("stale sheet wrote something: %+v", d)
	}
	// So does a stale base, even with a current sheet rev.
	want(t, b.do("PUT", path, map[string]any{"body": "Title: S\n[V]\nE\nla\n", "base": first,
		"sheet": map[string]any{"id": sheet.ID, "rev": sheet.Rev, "chords": []any{grip("E")}}}, &conflict), 409)
	if conflict.Current.Rev != head || chordsOf(conflict.Current)[0] != "D" {
		t.Fatalf("stale base = %+v", conflict.Current)
	}
	a.do("GET", path, nil, &d)
	if d.Sheet.Rev != sheet.Rev || d.Rev != head {
		t.Fatalf("stale base wrote the grips: %+v", d)
	}
	// Creating a sheet that exists meanwhile is stale too.
	want(t, b.do("PUT", path, map[string]any{"body": d.Body, "base": head, "sheet": map[string]any{"id": 0, "chords": []any{}}}, nil), 409)
	// An unknown kind is refused.
	want(t, b.do("PUT", path, map[string]any{"body": d.Body, "base": head, "kind": "nope"}, nil), 400)
}

func TestGripsOnlyChangeIsARevision(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Band")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	d, path := newRevSong(t, a, "Title: S\n[V]\nC\nla\n")
	body := d.Body

	// Through the song: same text, new grips → a "grips" revision.
	want(t, a.do("PUT", path, map[string]any{"body": body, "base": d.Rev, "sheet": map[string]any{"id": 0, "chords": []any{grip("C")}}}, &d), 200)
	var revs []store.Revision
	a.do("GET", path+"/revisions", nil, &revs)
	if len(revs) != 2 || revs[0].Kind != "grips" || !revs[0].Grips || revs[1].Kind != "text" {
		t.Fatalf("revisions = %+v", revs)
	}
	// Same text, same grips: no revision.
	before := d.Rev
	want(t, a.do("PUT", path, map[string]any{"body": body, "base": d.Rev, "sheet": map[string]any{"id": d.Sheet.ID, "rev": d.Sheet.Rev, "chords": []any{grip("C")}}}, &d), 200)
	if d.Rev != before {
		t.Fatalf("no-op grips save made a revision")
	}

	// Through the old sheet API: still a revision, by Bas, and it says which head it built on.
	var sh struct {
		Rev      int64
		SongBase int64 `json:"song_base"`
		SongRev  int64 `json:"song_rev"`
	}
	want(t, b.do("PUT", "/api/sheets/"+itoa(d.Sheet.ID), map[string]any{"name": "", "chords": []any{grip("C"), grip("G")}, "rev": d.Sheet.Rev}, &sh), 200)
	a.do("GET", path, nil, &d)
	if sh.SongBase != before || sh.SongRev != d.Rev || d.Rev == before {
		t.Fatalf("sheet API revision: %+v, head %d", sh, d.Rev)
	}
	a.do("GET", path+"/revisions", nil, &revs)
	if len(revs) != 3 || revs[0].Kind != "grips" || revs[0].Author != "Bas" {
		t.Fatalf("revisions after sheet API = %+v", revs)
	}
	var r revDoc
	a.do("GET", path+"/revisions/"+itoa(revs[0].ID), nil, &r)
	if len(r.Chords) != 2 || r.Body != body {
		t.Fatalf("sheet API revision = %+v", r)
	}

	// A new song's first pick through POST /sheet is a revision too.
	d2, path2 := newRevSong(t, a, "Title: T\n[V]\nAm\n")
	var created struct {
		SongBase int64 `json:"song_base"`
		SongRev  int64 `json:"song_rev"`
	}
	want(t, a.do("POST", path2+"/sheet", map[string]any{"chords": []any{grip("Am")}}, &created), 201)
	if created.SongBase != d2.Rev || created.SongRev == 0 {
		t.Fatalf("POST sheet revision = %+v", created)
	}
}

func TestRevisionMergeRuleKindsAndLabels(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Band")
	a := joined(t, ts, st, ws, "Anna")
	d, path := newRevSong(t, a, "Title: S\n[V]\nC\n")
	count := func() int {
		var revs []store.Revision
		a.do("GET", path+"/revisions", nil, &revs)
		return len(revs)
	}
	save := func(body, kind, label string) {
		t.Helper()
		want(t, a.do("PUT", path, map[string]any{"body": body, "base": d.Rev, "kind": kind, "label": label}, &d), 200)
	}
	save("Title: S\n[V]\nC\nx\n", "", "") // 2: never merged into the first
	save("Title: S\n[V]\nC\nxy\n", "", "")
	if n := count(); n != 2 {
		t.Fatalf("text after text: %d revisions, want 2 (merged)", n)
	}
	save("Title: S\n[V]\nD\nxy\n", "transpose", "") // another kind: its own revision
	if n := count(); n != 3 {
		t.Fatalf("transpose after text: %d, want 3", n)
	}
	save("Title: S\n[V]\nE\nxy\n", "transpose", "") // same kind, no label: merged
	if n := count(); n != 3 {
		t.Fatalf("transpose after transpose: %d, want 3", n)
	}
	save("Title: S\n[V]\nF\nxy\n", "transpose", "Getransponeerd +1") // a label: never merged
	if n := count(); n != 4 {
		t.Fatalf("labelled: %d, want 4", n)
	}
	save("Title: S\n[V]\nG\nxy\n", "transpose", "") // onto a labelled head: never merged
	if n := count(); n != 5 {
		t.Fatalf("after labelled: %d, want 5", n)
	}
	save("Title: S\n[V]\nG\nxyz\n", "text", "")
	if n := count(); n != 6 {
		t.Fatalf("text after transpose: %d, want 6", n)
	}
	var revs []store.Revision
	a.do("GET", path+"/revisions", nil, &revs)
	if revs[2].Label != "Getransponeerd +1" || revs[2].Kind != "transpose" || revs[0].Kind != "text" {
		t.Fatalf("history = %+v", revs)
	}
}

func TestRestoreBringsBackGrips(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Band")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	d, path := newRevSong(t, a, "Title: S\n[V]\nC\n")
	want(t, a.do("PUT", path, map[string]any{"body": d.Body, "base": d.Rev, "sheet": map[string]any{"id": 0, "chords": []any{grip("C")}}}, &d), 200)
	withC := d.Rev
	want(t, b.do("PUT", path, map[string]any{"body": "Title: S\n[V]\nD\n", "base": d.Rev, "kind": "transpose",
		"sheet": map[string]any{"id": d.Sheet.ID, "rev": d.Sheet.Rev, "chords": []any{grip("D")}}}, &d), 200)

	// A stale base is refused.
	want(t, a.do("POST", path+"/revisions/"+itoa(withC)+"/restore", map[string]any{"base": withC}, nil), 409)
	// Restoring brings back the text and the grips, as a labelled revision.
	want(t, a.do("POST", path+"/revisions/"+itoa(withC)+"/restore", map[string]any{"base": d.Rev, "label": "Teruggezet naar 16 dec"}, &d), 200)
	if d.Body != "Title: S\n[V]\nC\n" || len(chordsOf(d)) != 1 || chordsOf(d)[0] != "C" || d.GripsKnown == nil || !*d.GripsKnown {
		t.Fatalf("restore = %+v", d)
	}
	var revs []store.Revision
	a.do("GET", path+"/revisions", nil, &revs)
	if revs[0].Kind != "restore" || revs[0].Label != "Teruggezet naar 16 dec" || revs[0].ID != d.Rev {
		t.Fatalf("restore revision = %+v", revs[0])
	}
	// Another band cannot restore it.
	ws2, _ := st.CreateWorkspace(context.Background(), "Two")
	x := joined(t, ts, st, ws2, "X")
	want(t, x.do("POST", path+"/revisions/"+itoa(withC)+"/restore", map[string]any{"base": d.Rev}, nil), 404)

	// A revision from before grips were kept (NULL): the text comes back, the
	// current grips stay, and the answer says the grips were unknown.
	var first int64
	st.DB.QueryRow(`SELECT min(id) FROM revisions WHERE song_id = ?`, d.ID).Scan(&first)
	st.DB.Exec(`UPDATE revisions SET sheet_json = NULL, body = 'Title: Oud' WHERE id = ?`, first)
	var r revDoc
	a.do("GET", path+"/revisions/"+itoa(first), nil, &r)
	if r.Chords != nil {
		t.Fatalf("unknown grips should be null: %+v", r)
	}
	want(t, a.do("POST", path+"/revisions/"+itoa(first)+"/restore", map[string]any{"base": d.Rev}, &d), 200)
	if d.Body != "Title: Oud" || len(chordsOf(d)) != 1 || chordsOf(d)[0] != "C" || d.GripsKnown == nil || *d.GripsKnown {
		t.Fatalf("restore without grips = %+v", d)
	}
	a.do("GET", path+"/revisions", nil, &revs)
	if revs[0].Label != "Teruggezet" || !revs[0].Grips {
		t.Fatalf("default label / snapshot = %+v", revs[0])
	}
}

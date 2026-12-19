package server

import (
	"context"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

type songDoc struct {
	ID        int64
	Title     string
	Artist    string
	Key       string
	Capo      int
	Rev       int64
	Body      string
	UpdatedBy string `json:"updated_by"`
}

func TestSongsRevisions(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws1, _ := st.CreateWorkspace(ctx, "One")
	ws2, _ := st.CreateWorkspace(ctx, "Two")
	a := joined(t, ts, st, ws1, "Anna")
	b := joined(t, ts, st, ws1, "Bas")
	x := joined(t, ts, st, ws2, "X")

	var d songDoc
	if code := a.do("POST", "/api/songs", map[string]string{"body": "De Testband - Zomerregen\nKey: Am\nCapo: 2\n\n[Verse]\nAm\nla\n"}, &d); code != 201 {
		t.Fatalf("create = %d", code)
	}
	if d.Title != "Zomerregen" || d.Artist != "De Testband" || d.Key != "Am" || d.Capo != 2 || d.UpdatedBy != "Anna" {
		t.Fatalf("meta = %+v", d)
	}
	path := "/api/songs/" + itoa(d.ID)
	first := d.Rev

	// Other band can't see it.
	if code := x.do("GET", path, nil, nil); code != 404 {
		t.Fatalf("cross-workspace = %d", code)
	}

	// Anna's next save is a new revision (the first one is never coalesced)...
	a.do("PUT", path, map[string]any{"body": "Title: Z2\n[V]\nC\n", "base": first}, &d)
	second := d.Rev
	if second == first || d.Title != "Z2" {
		t.Fatalf("second save = %+v", d)
	}
	// ...and further saves in the same session replace that revision: history
	// stays compact, but the version id changes, so a holder of the old id
	// cannot overwrite the edit.
	var before []map[string]any
	a.do("GET", path+"/revisions", nil, &before)
	a.do("PUT", path, map[string]any{"body": "Title: Z3\n[V]\nC\n", "base": second}, &d)
	if d.Rev == second || d.Title != "Z3" {
		t.Fatalf("coalesced save = %+v", d)
	}
	var after []map[string]any
	a.do("GET", path+"/revisions", nil, &after)
	if len(after) != len(before) {
		t.Fatalf("coalesced save added history: %d -> %d", len(before), len(after))
	}
	if code := b.do("PUT", path, map[string]any{"body": "lost?", "base": second}, nil); code != 409 {
		t.Fatalf("save on the replaced id = %d, want 409", code)
	}
	second = d.Rev
	// Unchanged body: no new revision.
	a.do("PUT", path, map[string]any{"body": "Title: Z3\n[V]\nC\n", "base": second}, &d)
	if d.Rev != second {
		t.Fatalf("no-op save made a revision")
	}

	// Bas saves on a stale base: 409 with the current text, nothing overwritten.
	var conflict struct {
		Error   string
		Current songDoc
	}
	if code := b.do("PUT", path, map[string]any{"body": "mine", "base": first}, &conflict); code != 409 || conflict.Current.Title != "Z3" {
		t.Fatalf("stale = %+v", conflict)
	}
	// On the current base, Bas gets his own revision (different author).
	b.do("PUT", path, map[string]any{"body": "Title: Bas\n", "base": second}, &d)
	if d.Rev == second || d.UpdatedBy != "Bas" {
		t.Fatalf("bas save = %+v", d)
	}

	var revs []store.Revision
	a.do("GET", path+"/revisions", nil, &revs)
	if len(revs) != 3 || revs[0].Author != "Bas" || *revs[0].ParentID != second {
		t.Fatalf("revisions = %+v", revs)
	}
	var old struct{ Body string }
	a.do("GET", path+"/revisions/"+itoa(first), nil, &old)
	if old.Body[:11] != "De Testband" {
		t.Fatalf("first revision body = %q", old.Body)
	}

	var list []songDoc
	b.do("GET", "/api/songs", nil, &list)
	if len(list) != 1 || list[0].Title != "Bas" {
		t.Fatalf("list = %+v", list)
	}
	if code := b.do("DELETE", path, nil, nil); code != 204 {
		t.Fatalf("delete = %d", code)
	}
	b.do("GET", "/api/songs", nil, &list)
	if len(list) != 0 {
		t.Fatalf("list after delete = %+v", list)
	}
}

func TestExtractMeta(t *testing.T) {
	for in, want := range map[string]store.SongMeta{
		"Hotel California chords by Eagles\nTuning: E A D G B E\nKey: Bm\n[Verse]\n": {Title: "Hotel California", Artist: "Eagles", Key: "Bm"},
		"-----\n   Eels - Rags to Rags\n-----\nTempo: 80\n[Intro]\n":                 {Title: "Rags to Rags", Artist: "Eels"},
		"Bm7 = x24232\nTitle: X\nCapo: 3\n":                                          {Title: "X", Capo: 3},
		"Am  + B3\nAm  x02210  + G0\nLied - Band\n[Verse]\n":                         {Title: "Band", Artist: "Lied"},
		"": {},
	} {
		if got := store.ExtractMeta(in); got != want {
			t.Errorf("ExtractMeta(%q) = %+v, want %+v", in, got, want)
		}
	}
}

func TestSongSheetAndStatus(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Band")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")

	var d struct {
		ID     int64
		Status string
		Sheet  *struct {
			ID     int64
			Rev    int64
			Chords []map[string]any
		}
	}
	a.do("POST", "/api/songs", map[string]string{"body": "Title: S\n[Verse]\nF#m\nla\n[Chorus]\nF#m\nla\n"}, &d)
	if d.Status != "uitzoeken" || d.Sheet != nil {
		t.Fatalf("new song = %+v", d)
	}
	path := "/api/songs/" + itoa(d.ID)

	// First pick creates the song's grepenset: one song-wide grip, one chorus override.
	open := grip("F#m")
	barre := grip("F#m")
	barre["f"] = []int{2, 4, 4, 2, 2, 2}
	barre["s"] = "Chorus"
	if code := a.do("POST", path+"/sheet", map[string]any{"chords": []any{open, barre}}, nil); code != 201 {
		t.Fatalf("create song sheet = %d", code)
	}
	// Bas races to create it too: 409 with Anna's sheet.
	var conflict struct{ Current struct{ ID int64 } }
	if code := b.do("POST", path+"/sheet", map[string]any{"chords": []any{}}, &conflict); code != 409 || conflict.Current.ID == 0 {
		t.Fatalf("second create = %+v", conflict)
	}
	a.do("GET", path, nil, &d)
	if d.Sheet == nil || len(d.Sheet.Chords) != 2 || d.Sheet.Chords[1]["s"] != "Chorus" || d.Sheet.Chords[0]["s"] != nil {
		t.Fatalf("song sheet = %+v", d.Sheet)
	}
	// Song sheets are not loose collections.
	var sheets []any
	a.do("GET", "/api/sheets", nil, &sheets)
	if len(sheets) != 0 {
		t.Fatalf("song sheet leaked into collections: %v", sheets)
	}
	// Updating it goes through the normal sheet API with rev checks.
	if code := b.do("PUT", "/api/sheets/"+itoa(d.Sheet.ID), map[string]any{"name": "", "chords": []any{open}, "rev": d.Sheet.Rev}, nil); code != 200 {
		t.Fatalf("update song sheet = %d", code)
	}

	// Status.
	if code := a.do("PATCH", path, map[string]string{"status": "oefenen"}, &d); code != 200 || d.Status != "oefenen" {
		t.Fatalf("status = %d %+v", code, d)
	}
	if code := a.do("PATCH", path, map[string]string{"status": "nope"}, nil); code != 400 {
		t.Fatalf("bad status = %d", code)
	}
	var list []struct{ Status string }
	a.do("GET", "/api/songs", nil, &list)
	if list[0].Status != "oefenen" {
		t.Fatalf("list status = %+v", list)
	}
}

func TestImportCheckpoint(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Band")
	a := joined(t, ts, st, ws, "Anna")
	var d songDoc
	want(t, a.do("POST", "/api/songs", map[string]string{"body": "Title: Eerste"}, &d), 201)
	path := "/api/songs/" + itoa(d.ID)
	want(t, a.do("PUT", path, map[string]any{"body": "Title: Tweede", "base": d.Rev}, &d), 200)
	edit := d.Rev
	change := map[string]any{"body": "Title: Derde", "base": edit, "checkpoint": true}
	want(t, a.do("PUT", path, change, &d), 200)
	want(t, a.do("PUT", path, change, nil), 409)
	var parent int64
	if err := st.DB.QueryRow("SELECT parent_id FROM revisions WHERE id=?", d.Rev).Scan(&parent); err != nil || parent != edit {
		t.Fatalf("import parent %d, want %d: %v", parent, edit, err)
	}
}

// Bekijken: a member's view of a song is theirs only, and a labelled save
// (Toepassen voor de band) is one revision of its own with that label.
func TestSongMyViewAndLabel(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws1, _ := st.CreateWorkspace(ctx, "One")
	ws2, _ := st.CreateWorkspace(ctx, "Two")
	a := joined(t, ts, st, ws1, "Anna")
	b := joined(t, ts, st, ws1, "Bas")
	x := joined(t, ts, st, ws2, "X")
	var d songDoc
	a.do("POST", "/api/songs", map[string]string{"body": "Title: Z\nKey: E\n[V]\nE\nla\n"}, &d)
	path := "/api/songs/" + itoa(d.ID)

	var v struct {
		Semis int
		Capo  *int
	}
	if code := a.do("PUT", path+"/myview", map[string]any{"semis": -2}, &v); code != 200 || v.Semis != -2 {
		t.Fatalf("put myview = %d %+v", code, v)
	}
	if code := a.do("PUT", path+"/myview", map[string]any{"semis": 12}, nil); code != 400 {
		t.Fatalf("semis 12 = %d", code)
	}
	a.do("GET", path+"/myview", nil, &v)
	if v.Semis != -2 {
		t.Fatalf("my view = %+v", v)
	}
	b.do("GET", path+"/myview", nil, &v)
	if v.Semis != 0 {
		t.Fatalf("other member sees my view: %+v", v)
	}
	if code := x.do("GET", path+"/myview", nil, nil); code != 404 {
		t.Fatalf("other band = %d", code)
	}
	if code := x.do("PUT", path+"/myview", map[string]any{"semis": 1}, nil); code != 404 {
		t.Fatalf("other band put = %d", code)
	}
	var all []struct{ Song, Semis int64 }
	a.do("GET", "/api/myviews", nil, &all)
	if len(all) != 1 || all[0].Song != d.ID || all[0].Semis != -2 {
		t.Fatalf("my views = %+v", all)
	}
	a.do("PUT", path+"/myview", map[string]any{"semis": 0}, nil)
	a.do("GET", "/api/myviews", nil, &all)
	if len(all) != 0 {
		t.Fatalf("cleared view still listed: %+v", all)
	}

	// Typing, then a labelled save, then typing: three revisions on top of the first.
	a.do("PUT", path, map[string]any{"body": "Title: Z\nKey: E\n[V]\nE\nla la\n", "base": d.Rev}, &d)
	a.do("PUT", path, map[string]any{"body": "Title: Z\nKey: D\n[V]\nD\nla la\n", "base": d.Rev, "label": "Getransponeerd −2"}, &d)
	a.do("PUT", path, map[string]any{"body": "Title: Z\nKey: D\n[V]\nD\nla la la\n", "base": d.Rev}, &d)
	var revs []struct{ Label string }
	a.do("GET", path+"/revisions", nil, &revs)
	if len(revs) != 4 || revs[1].Label != "Getransponeerd −2" || revs[0].Label != "" {
		t.Fatalf("revisions = %+v", revs)
	}
}

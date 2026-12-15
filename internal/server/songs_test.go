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
	// ...and further saves in the same session update that revision in place.
	a.do("PUT", path, map[string]any{"body": "Title: Z3\n[V]\nC\n", "base": second}, &d)
	if d.Rev != second || d.Title != "Z3" {
		t.Fatalf("coalesced save = %+v", d)
	}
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
		"":                                                                           {},
	} {
		if got := store.ExtractMeta(in); got != want {
			t.Errorf("ExtractMeta(%q) = %+v, want %+v", in, got, want)
		}
	}
}

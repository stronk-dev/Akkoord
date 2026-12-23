package server

import (
	"context"
	"strconv"
	"testing"
)

// Set lengths (E89): a setlist keeps one target in minutes per set of the
// evening (sets split by breaks); 0 is the default of 45, trailing defaults
// are dropped, and a target outside 5 to 300 minutes or a list longer than 20
// is refused. Saving without targets keeps none.
func TestSetlistTargets(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Kade")
	a := joined(t, ts, st, ws, "Sanne")
	var s struct{ ID int64 }
	if a.do("POST", "/api/songs", map[string]string{"body": "Title: Kade\nKey: G\n[Verse]\nG C"}, &s) != 201 {
		t.Fatal("song")
	}
	items := []map[string]any{{"song": s.ID}, {"break": true}, {"song": s.ID}}
	var d struct {
		ID      int64
		Rev     int64
		Targets []int
	}
	if c := a.do("POST", "/api/setlists", map[string]any{"name": "Vrijdag", "items": items, "targets": []int{0, 60, 0, 0}}, &d); c != 201 {
		t.Fatal(c)
	}
	path := "/api/setlists/" + strconv.FormatInt(d.ID, 10)
	var got struct {
		Rev     int64
		Targets []int
	}
	if a.do("GET", path, nil, &got) != 200 || len(got.Targets) != 2 || got.Targets[0] != 0 || got.Targets[1] != 60 {
		t.Fatalf("targets kept without trailing defaults: %+v", got)
	}
	for _, bad := range [][]int{{4}, {301}, make([]int, 21)} {
		if c := a.do("PUT", path, map[string]any{"name": "Vrijdag", "items": items, "targets": bad, "rev": got.Rev}, nil); c != 400 {
			t.Fatalf("targets %v: got %d, want 400", bad, c)
		}
	}
	if c := a.do("PUT", path, map[string]any{"name": "Vrijdag", "items": items, "rev": got.Rev}, nil); c != 200 {
		t.Fatal(c)
	}
	var none map[string]any
	if a.do("GET", path, nil, &none) != 200 || none["targets"] != nil {
		t.Fatalf("no targets after a save without them: %v", none["targets"])
	}
}

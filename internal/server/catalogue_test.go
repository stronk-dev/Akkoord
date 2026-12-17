package server

import (
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/catalogue"
)

func TestCatalogueAccess(t *testing.T) {
	ts, st := setup(t)
	ctx := t.Context()
	ws, _ := st.CreateWorkspace(ctx, "Test")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Ben")
	makeAdmin(t, st, a)
	out := newClient(t, ts.URL)
	const route = "/api/admin/catalogue"
	const search = "/api/catalogue/search"
	for _, c := range []*client{b, out} {
		want(t, c.do("GET", route, nil, nil), 404)
		want(t, c.do("PUT", route, map[string]any{}, nil), 404)
		want(t, c.do("POST", route+"/refresh", map[string]any{}, nil), 404)
	}
	var status struct {
		Config   catalogue.Config
		Datasets []catalogue.Dataset
	}
	want(t, a.do("GET", route, nil, &status), 200)
	q := status.Config
	if !q.Valid() || q.NonCommercial || q.MusicBrainz || q.ChoCo || q.Chordonomicon || len(status.Datasets) != 3 {
		t.Fatal(status)
	}
	want(t, a.do("POST", route+"/refresh", map[string]any{}, nil), 400)
	q.Chordonomicon = true
	want(t, a.do("PUT", route, q, nil), 400)
	q.NonCommercial = true
	want(t, a.do("PUT", route, q, &status), 200)
	if status.Config.Rev != 1 || !st.CatalogueNonCommercial(ctx) {
		t.Fatal(status)
	}
	want(t, a.do("PUT", route, q, nil), 409)
	q = status.Config
	q.Chordonomicon = false
	q.NonCommercial = false
	want(t, a.do("PUT", route, q, nil), 200)
	if st.CatalogueNonCommercial(ctx) {
		t.Fatal("noncommercial flag retained")
	}
	req := map[string]any{"artist": "Band", "title": "Licht"}
	want(t, out.do("POST", search, req, nil), 401)
	want(t, b.do("POST", search, req, nil), 200)
	want(t, b.do("POST", search, map[string]string{"spotify": "https://invalid/track"}, nil), 400)
	_, _, body := get(t, ts.URL+"/licenties")
	for _, text := range []string{"MusicBrainz", "Chordonomicon", "ChoCo", "CC BY-NC 4.0"} {
		if !strings.Contains(body, text) {
			t.Fatal("missing", text)
		}
	}
}

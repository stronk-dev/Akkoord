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
	if !q.Valid() || q.MusicBrainz || q.ChoCo || q.Chordonomicon || len(status.Datasets) != 3 {
		t.Fatal(status)
	}
	// Each dataset carries the disk a refresh waits for, so Beheer can
	// propose a download without starting one.
	for _, d := range status.Datasets {
		if d.Need < 2<<30 || d.Running || d.Rows != 0 {
			t.Fatal("disk check", d)
		}
	}
	if catalogue.Required("musicbrainz", "all", 0) <= catalogue.Required("musicbrainz", "links", 0) ||
		catalogue.Required("choco", "", 10<<30) != 30<<30 {
		t.Fatal("admission floor")
	}
	want(t, a.do("POST", route+"/refresh", map[string]any{}, nil), 400)
	// Chord search is free in every plan: Chordonomicon needs no server declaration.
	q.Chordonomicon = true
	want(t, a.do("PUT", route, q, &status), 200)
	if status.Config.Rev != 1 || !status.Config.Enabled("chordonomicon") {
		t.Fatal(status)
	}
	want(t, a.do("PUT", route, q, nil), 409)
	q = status.Config
	q.Chordonomicon = false
	want(t, a.do("PUT", route, q, nil), 200)
	// A setting saved by an older version still loads.
	if _, err := st.DB.Exec(`UPDATE server_settings SET value=json_set(value,'$.noncommercial',json('false'),'$.chordonomicon',json('true')) WHERE key='catalogue_config'`); err != nil {
		t.Fatal(err)
	}
	if c, err := st.Catalogue(ctx); err != nil || !c.Enabled("chordonomicon") {
		t.Fatal(c, err)
	}
	req := map[string]any{"artist": "Band", "title": "Licht"}
	want(t, out.do("POST", search, req, nil), 401)
	// An empty answer says why: here no link, no MusicBrainz index and no
	// Spotify search; a server without chord sets says that instead.
	var found struct {
		Charts []catalogue.Chart
		Note   string `json:"chart_note"`
	}
	want(t, b.do("POST", search, map[string]any{"artist": "Band", "title": "Licht", "wide": true}, &found), 200)
	if len(found.Charts) != 0 || !strings.Contains(found.Note, "geen Spotify-link") || !strings.Contains(found.Note, "MusicBrainz-index staat uit") || !strings.Contains(found.Note, "Spotify staat niet aan") {
		t.Fatal(found)
	}
	q, _ = st.Catalogue(ctx)
	q.Chordonomicon = false
	want(t, a.do("PUT", route, q, nil), 200)
	want(t, b.do("POST", search, req, &found), 200)
	if !strings.Contains(found.Note, "geen akkoordencatalogus") {
		t.Fatal(found.Note)
	}
	want(t, b.do("POST", search, map[string]string{"spotify": "https://invalid/track"}, nil), 400)
	_, _, body := get(t, ts.URL+"/licenties")
	for _, text := range []string{"MusicBrainz", "Chordonomicon", "ChoCo", "CC BY-NC 4.0"} {
		if !strings.Contains(body, text) {
			t.Fatal("missing", text)
		}
	}
}

package server

import (
	"context"
	"reflect"
	"strconv"
	"testing"
)

// Band labels on songs (E87): a lid or invaller sets them without a
// revision; the list returns them with tempo and length; aanhang never
// reaches them; another band's song is not found.
func TestSongTagsAPI(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Kermisband")
	other, _ := st.CreateWorkspace(ctx, "Buren")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	o := joined(t, ts, st, other, "Olle")

	var song struct {
		ID  int64 `json:"id"`
		Rev int64 `json:"rev"`
	}
	want(t, a.do("POST", "/api/songs", map[string]string{"body": "Title: Dansvloer\nKey: E\nTempo: 128\nDuur: 3:41\n"}, &song), 201)
	path := "/api/songs/" + strconv.FormatInt(song.ID, 10) + "/tags"

	var out struct {
		Tags []string `json:"tags"`
	}
	want(t, a.do("PUT", path, map[string]any{"tags": []string{"vloervuller", " jaren 80 "}}, &out), 200)
	if !reflect.DeepEqual(out.Tags, []string{"jaren 80", "vloervuller"}) {
		t.Fatalf("tags = %q", out.Tags)
	}
	want(t, a.do("PUT", path, map[string]any{"tags": []string{"een label dat echt veel te lang is"}}, nil), 400)

	var list []struct {
		ID       int64    `json:"id"`
		Rev      int64    `json:"rev"`
		Tempo    int      `json:"tempo"`
		Duration int      `json:"duration"`
		Tags     []string `json:"tags"`
	}
	want(t, b.do("GET", "/api/songs?all=1", nil, &list), 200)
	if len(list) != 1 || list[0].Tempo != 128 || list[0].Duration != 221 || list[0].Rev != song.Rev || !reflect.DeepEqual(list[0].Tags, []string{"jaren 80", "vloervuller"}) {
		t.Fatalf("list = %+v", list)
	}

	// Bulk and rename for the band.
	want(t, b.do("POST", "/api/songs/tags", map[string]any{"tag": "Feest", "add": []int64{song.ID}}, nil), 204)
	var renamed struct {
		Songs int `json:"songs"`
	}
	want(t, b.do("POST", "/api/songs/tags/rename", map[string]any{"from": "feest", "to": "Bruiloft"}, &renamed), 200)
	if renamed.Songs != 1 {
		t.Fatalf("renamed = %+v", renamed)
	}
	want(t, b.do("GET", "/api/songs?all=1", nil, &list), 200)
	if !reflect.DeepEqual(list[0].Tags, []string{"Bruiloft", "jaren 80", "vloervuller"}) {
		t.Fatalf("after rename = %q", list[0].Tags)
	}

	// Another band: not found, and its list carries none of these labels.
	want(t, o.do("PUT", path, map[string]any{"tags": []string{"x"}}, nil), 404)
	want(t, o.do("POST", "/api/songs/tags", map[string]any{"tag": "x", "add": []int64{song.ID}}, nil), 404)

	// Aanhang: no song routes at all (rule 1 by construction).
	if _, err := st.DB.Exec("UPDATE members SET tier='aanhang' WHERE id=?", meID(b)); err != nil {
		t.Fatal(err)
	}
	want(t, b.do("PUT", path, map[string]any{"tags": []string{"x"}}, nil), 403)
	want(t, b.do("POST", "/api/songs/tags/rename", map[string]any{"from": "jaren 80", "to": ""}, nil), 403)
}

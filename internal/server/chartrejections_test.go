package server

import (
	"context"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// "Klopt niet" on a suggested chord chart holds for the whole band: another
// member sees it, another band does not, and it can be taken back.
func TestChartRejectionsBandWide(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "Wolven")
	kraaien, _ := st.CreateWorkspace(ctx, "Kraaien")
	a := joined(t, ts, st, wolven, "Anna")
	b := joined(t, ts, st, wolven, "Bas")
	k := joined(t, ts, st, kraaien, "Kees")
	var song struct {
		ID int64 `json:"id"`
	}
	want(t, a.do("POST", "/api/songs", map[string]string{"body": "Title: Zon\n\n[Couplet]\nC\nla"}, &song), 201)
	path := "/api/songs/" + itoa(song.ID) + "/chart-rejections"

	var list []store.ChartRejection
	want(t, b.do("GET", path, nil, &list), 200)
	if len(list) != 0 {
		t.Fatalf("fresh song = %+v", list)
	}
	want(t, a.do("POST", path, map[string]string{"chart": "not a chart id"}, nil), 400)
	want(t, a.do("POST", path, map[string]string{"chart": ""}, nil), 400)
	want(t, a.do("POST", path, map[string]string{"chart": "232052"}, &list), 200)
	want(t, a.do("POST", path, map[string]string{"chart": "232052"}, nil), 200) // twice is once
	want(t, b.do("POST", path, map[string]string{"chart": "uspop2002_148"}, nil), 200)

	want(t, b.do("GET", path, nil, &list), 200)
	got := map[string]string{}
	for _, r := range list {
		got[r.Chart] = r.By
	}
	if len(list) != 2 || got["232052"] != "Anna" || got["uspop2002_148"] != "Bas" {
		t.Fatalf("band list = %+v", list)
	}
	// Another band cannot read or add to this song's list.
	want(t, k.do("GET", path, nil, nil), 404)
	want(t, k.do("POST", path, map[string]string{"chart": "1"}, nil), 404)

	// Undo takes one back for everyone.
	want(t, b.do("DELETE", path, map[string]string{"chart": "232052"}, &list), 200)
	want(t, a.do("GET", path, nil, &list), 200)
	if len(list) != 1 || list[0].Chart != "uspop2002_148" {
		t.Fatalf("after undo = %+v", list)
	}
	// Deleting the song removes its rejections.
	want(t, a.do("DELETE", "/api/songs/"+itoa(song.ID), nil, nil), 204)
	want(t, a.do("GET", path, nil, nil), 404)
}

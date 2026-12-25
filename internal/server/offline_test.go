package server

import (
	"context"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestOfflineIndex(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Een")
	other, _ := st.CreateWorkspace(ctx, "Twee")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, other, "Bas")
	id, rev := mkSong(t, a, "Title: Dans\n\n[Couplet]\nla la\n")
	mkSong(t, b, "Title: Ander\n\n[Couplet]\ntra la\n")
	v, g := newClient(t, ts.URL), newClient(t, ts.URL)
	inviteAs(t, a, a, v, "invaller", "Vera")
	inviteAs(t, a, a, g, "aanhang", "Ger")
	path := "/api/offline?from=2026-12-01"
	var idx struct{ Songs []store.OfflineHead }
	want(t, g.do("GET", path, nil, nil), 403)
	want(t, v.do("GET", path, nil, &idx), 200)
	if len(idx.Songs) != 1 || idx.Songs[0].ID != id || idx.Songs[0].Rev != rev {
		t.Fatalf("wrong band or revision: %+v", idx)
	}
	want(t, a.do("GET", "/api/offline", nil, nil), 400)

	// A remark on the song's sheet changes its stamp, so a device reads the
	// remark layer again (W99); settling it changes it once more.
	if idx.Songs[0].Remarks != "" {
		t.Fatalf("a song without remarks has a stamp: %+v", idx.Songs[0])
	}
	var r struct{ ID int64 }
	want(t, a.do("POST", "/api/songs/"+itoa(id)+"/comments", map[string]any{"text": "langer"}, &r), 201)
	want(t, v.do("GET", path, nil, &idx), 200)
	first := idx.Songs[0].Remarks
	if first == "" {
		t.Fatalf("no remark stamp after a remark: %+v", idx.Songs[0])
	}
	want(t, a.do("POST", "/api/comments/"+itoa(r.ID)+"/done", map[string]any{"done": true}, nil), 200)
	want(t, v.do("GET", path, nil, &idx), 200)
	if idx.Songs[0].Remarks == first {
		t.Fatalf("settling a remark keeps the stamp %q", first)
	}
}

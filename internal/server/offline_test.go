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
}

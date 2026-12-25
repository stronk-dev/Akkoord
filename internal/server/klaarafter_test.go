package server

import (
	"context"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Klaar na repetities (M24, leader 25 Dec "Programma telt mee"): a lid sets
// how many rehearsal evenings make a song Klaar; an invaller does not; the
// song list says the rule on every derived line and follows the change.
func TestKlaarAfterSetting(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Band")
	a := joined(t, ts, st, ws, "Anneloes")
	inv := newClient(t, ts.URL)
	inviteAs(t, a, a, inv, "invaller", "Invalster")
	song, _ := mkSong(t, a, "Title: Nachtbus\n\n[Couplet]\nG D\nla\n")
	for i, day := range []string{"2026-11-03", "2026-11-10"} {
		if _, err := st.DB.Exec(`INSERT INTO played(id, workspace_id, day, kind) VALUES(?, ?, ?, 'repetitie')`, 100+i, ws, day); err != nil {
			t.Fatal(err)
		}
		if _, err := st.DB.Exec(`INSERT INTO played_songs(played_id, pos, song_id, title) VALUES(?, 0, ?, 'Nachtbus')`, 100+i, song); err != nil {
			t.Fatal(err)
		}
	}
	type row struct {
		ID         int64
		Status     string
		StatusFrom *store.StatusWhy `json:"status_from"`
	}
	list := func() row {
		t.Helper()
		var rows []row
		want(t, a.do("GET", "/api/songs", nil, &rows), 200)
		for _, r := range rows {
			if r.ID == song {
				return r
			}
		}
		t.Fatalf("song not listed: %+v", rows)
		return row{}
	}
	if r := list(); r.Status == "klaar" || r.StatusFrom == nil || r.StatusFrom.Need != 3 || r.StatusFrom.Count != 2 {
		t.Fatalf("two of three: %+v %+v", r, r.StatusFrom)
	}
	want(t, inv.do("PUT", "/api/band/klaar-na", map[string]int{"n": 2}, nil), 403)
	want(t, a.do("PUT", "/api/band/klaar-na", map[string]int{"n": 11}, nil), 400)
	want(t, a.do("PUT", "/api/band/klaar-na", map[string]any{}, nil), 400)
	want(t, a.do("PUT", "/api/band/klaar-na", map[string]int{"n": 2}, nil), 200)
	if r := list(); r.Status != "klaar" || r.StatusFrom.Kind != "rehearsals" || r.StatusFrom.Count != 2 || r.StatusFrom.Day != "2026-11-10" || r.StatusFrom.Need != 2 {
		t.Fatalf("two is enough: %+v %+v", r, r.StatusFrom)
	}
}

package server

import (
	"github.com/stronk-dev/akkoord/internal/store"
	"testing"
)

func TestSongRoles(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(t.Context(), "Trio")
	other, _ := st.CreateWorkspace(t.Context(), "Elsewhere")
	a, b, c := joined(t, ts, st, ws, "Anna"), joined(t, ts, st, ws, "Pim"), joined(t, ts, st, ws, "Jules")
	x := joined(t, ts, st, other, "Kim")
	anna, pim, jules := meID(a), meID(b), meID(c)
	song, _ := mkSong(t, a, "Title: Avondlicht\n\n[Vers]\nC\n")
	root := "/api/songroles/" + itoa(song)
	get := func(path string) store.SongRoles {
		t.Helper()
		var r store.SongRoles
		want(t, a.do("GET", path, nil, &r), 200)
		return r
	}
	want(t, a.do("PUT", "/api/planner/roles", map[string]any{"roles": []string{"Bas", "Zang"}}, nil), 200)
	want(t, b.do("PUT", "/api/planner/roles", map[string]any{"roles": []string{"Zang"}}, nil), 200)
	first := get(root)
	if len(first.Parts) != 2 || len(first.Parts[1].Players) != 2 || first.Parts[0].Source != "lineup" {
		t.Fatal(first)
	}
	var n int
	if err := st.DB.QueryRow("SELECT count(*) FROM song_role_revisions").Scan(&n); err != nil || n != 0 {
		t.Fatal(n, err)
	}
	bass := first.Parts[0]
	bass.Players = []store.SongPlayer{{ID: anna, Offer: true}}
	q := store.RoleEdit{Key: bass.Key, Base: first.Base, Part: &bass}
	want(t, a.do("PUT", root, q, nil), 200)
	want(t, b.do("PUT", root, q, nil), 409)
	want(t, x.do("GET", root, nil, nil), 404)
	want(t, x.do("PUT", root, q, nil), 404)
	q.Base = get(root).Base
	bass.Players = []store.SongPlayer{{ID: meID(x)}}
	want(t, a.do("PUT", root, q, nil), 400)
	bass.Players = []store.SongPlayer{{ID: pim}}
	want(t, b.do("PUT", root, q, nil), 200)
	r := get(root)
	if len(r.History) != 2 || r.History[0].Author != pim || !r.History[0].Before.Players[0].Offer {
		t.Fatal(r)
	}
	role := store.SongPart{State: "open", Label: "Tweede stem", Instrument: "Zang", Cue: "Laatste refrein"}
	want(t, a.do("PUT", root, store.RoleEdit{Base: r.Base, Part: &role}, nil), 200)
	r = get(root)
	k := r.Parts[2].Key
	role.Label = "Tweede stem hoog"
	want(t, b.do("PUT", root, store.RoleEdit{Base: r.Base, Key: k, Part: &role}, nil), 200)
	r = get(root)
	if r.Parts[2].Key != k || r.Parts[2].Label != role.Label {
		t.Fatal(r)
	}
	want(t, a.do("PUT", root, store.RoleEdit{Key: k, Base: r.Base}, nil), 200)
	if len(get(root).Parts) != 2 {
		t.Fatal("reset failed")
	}
	var sl store.Setlist
	set := map[string]any{"name": "Vrijdag", "items": []SetItem{{Song: song}, {Song: song}}}
	want(t, a.do("POST", "/api/setlists", set, &sl), 201)
	setPath := root + "?set=" + itoa(sl.ID)
	evening := func(day string) store.Event {
		var ev store.Event
		want(t, a.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "repetitie", "setlist": sl.ID}, &ev), 201)
		return ev
	}
	ev1, ev2 := evening("2030-07-12"), evening("2030-07-13")
	night := setPath + "&event=" + itoa(ev1.ID)
	want(t, a.do("PUT", "/api/planner/availability", map[string]any{"day": ev1.Day, "part": "avond", "answer": "kan"}, nil), 204)
	want(t, b.do("PUT", "/api/planner/availability", map[string]any{"day": ev1.Day, "part": "avond", "answer": "niet"}, nil), 204)
	if _, err := st.DB.Exec("UPDATE availability SET confirmed_at=0 WHERE member_id=?", anna); err != nil {
		t.Fatal(err)
	}
	var rows []store.SongRoles
	want(t, b.do("GET", "/api/songroles?event="+itoa(ev1.ID), nil, &rows), 200)
	if len(rows) != 1 || rows[0].Members[0].Answer != "misschien" || rows[0].Members[1].Answer != "niet" || rows[0].Members[2].Answer != "" {
		t.Fatal(rows)
	}
	if _, err := st.DB.Exec("UPDATE members SET tier='invaller' WHERE id=?", jules); err != nil {
		t.Fatal(err)
	}
	q.Base = get(root).Base
	want(t, c.do("PUT", root, q, nil), 403)
	q.Base = get(night).Base
	bass.Players = []store.SongPlayer{{ID: jules}}
	want(t, c.do("PUT", night, q, nil), 403)
	bass.Players = []store.SongPlayer{{ID: pim}, {ID: jules, Offer: true}}
	want(t, c.do("PUT", night, q, nil), 200)
	if len(get(night).Parts[0].Players) != 2 || len(get(setPath + "&event=" + itoa(ev2.ID)).Parts[0].Players) != 1 {
		t.Fatal("substitute outside the chosen night")
	}
	q.Base = get(setPath).Base
	want(t, a.do("PUT", setPath, q, nil), 200)
	set["items"] = []SetItem{}
	set["rev"] = 1
	want(t, a.do("PUT", "/api/setlists/"+itoa(sl.ID), set, nil), 200)
	want(t, a.do("GET", night, nil, nil), 404)
	set["items"] = []SetItem{{Song: song}}
	set["rev"] = 2
	want(t, a.do("PUT", "/api/setlists/"+itoa(sl.ID), set, nil), 200)
	if len(get(night).Parts[0].Players) != 1 {
		t.Fatal("stale substitute after re-adding song")
	}
	if _, err := st.DB.Exec("UPDATE members SET tier='aanhang' WHERE id=?", pim); err != nil {
		t.Fatal(err)
	}
	want(t, b.do("GET", root, nil, nil), 403)
	r = get(root)
	if !r.Parts[0].Review || r.Parts[0].State != "open" {
		t.Fatal("departed player still counts", r)
	}
}

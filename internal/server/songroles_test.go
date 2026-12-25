package server

import (
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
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
	// One set per gig (M18): the second rehearsal links its own copy of the set.
	night := setPath + "&event=" + itoa(ev1.ID)
	want(t, a.do("PUT", "/api/planner/availability", map[string]any{"day": ev1.Day, "part": "avond", "answer": "kan"}, nil), 204)
	want(t, b.do("PUT", "/api/planner/availability", map[string]any{"day": ev1.Day, "part": "avond", "answer": "niet"}, nil), 204)
	if _, err := st.DB.Exec("UPDATE availability SET confirmed_at=0 WHERE member_id=?", anna); err != nil {
		t.Fatal(err)
	}
	var rows []store.SongRoles
	want(t, b.do("GET", "/api/songroles?event="+itoa(ev1.ID), nil, &rows), 200)
	if len(rows) != 1 || rows[0].SetRev != sl.Rev || sl.Rev == 0 {
		t.Fatal(rows)
	}
	scoped := "/api/songroles?event=" + itoa(ev1.ID) + "&set="
	want(t, x.do("GET", scoped+itoa(sl.ID), nil, nil), 404)
	want(t, b.do("GET", scoped+itoa(sl.ID+1), nil, nil), 404)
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
	if len(get(night).Parts[0].Players) != 2 || len(get(root + "?set=" + itoa(ev2.Setlist) + "&event=" + itoa(ev2.ID)).Parts[0].Players) != 1 {
		t.Fatal("substitute outside the chosen night")
	}
	// A second player volunteers. Only the prior player is confirmed,
	// and neither volunteer displaces them without another edit.
	q.Base = get(night).Base
	bass.Players = append(bass.Players, store.SongPlayer{ID: anna, Offer: true})
	want(t, a.do("PUT", night, q, nil), 200)
	want(t, a.do("GET", scoped+itoa(sl.ID), nil, &rows), 200)
	if len(rows) != 1 || len(rows[0].Parts[0].Players) != 3 || !rows[0].Parts[0].Players[1].Offer || !rows[0].Parts[0].Players[2].Offer || rows[0].Parts[0].Players[0].Offer {
		t.Fatal(rows)
	}
	bass.Players = bass.Players[:2]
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

func TestSongRolesFarewell(t *testing.T) {
	for choice, label := range map[string]string{"keep": "Vera", "oud-lid": "Oud-lid"} {
		t.Run(choice, func(t *testing.T) {
			ts, st := setup(t)
			ws, _ := st.CreateWorkspace(t.Context(), "Trio")
			a, b := joined(t, ts, st, ws, "Vera"), joined(t, ts, st, ws, "Pim")
			song, _ := mkSong(t, a, "Title: Avondlicht\n\n[Vers]\nC\n")
			root := "/api/songroles/" + itoa(song)
			var before, after store.SongRoles
			want(t, a.do("GET", root, nil, &before), 200)
			part := store.SongPart{Label: "Tweede stem", Instrument: "zang", State: "assigned", Players: []store.SongPlayer{{ID: meID(a)}}}
			want(t, a.do("PUT", root, store.RoleEdit{Base: before.Base, Part: &part}, nil), 200)
			bands := map[string]any{itoa(ws): map[string]string{"name": choice}}
			want(t, a.do("POST", "/api/account/delete", map[string]any{"confirm": "verwijderen", "bands": bands}, nil), 200)
			want(t, b.do("GET", root, nil, &after), 200)
			if len(after.Parts) != 1 || after.Parts[0].State != "open" || !after.Parts[0].Review || len(after.Parts[0].Players) != 0 || len(after.Members) != 1 || len(after.History) != 1 {
				t.Fatal(after)
			}
			h := after.History[0]
			if h.Author != 0 || h.AuthorName != label || h.After == nil || len(h.After.Players) != 1 || h.After.Players[0].ID != 0 || h.After.Players[0].FormerName != label {
				t.Fatal(h, h.After)
			}
		})
	}
}

func TestSongRolesArrangements(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(t.Context(), "Trio")
	a := joined(t, ts, st, ws, "Anna")
	into, _ := mkSong(t, a, "Title: Avondlicht\n\n[Vers]\nC\n")
	from, _ := mkSong(t, a, "Title: Morgenlicht\n\n[Vers]\nAm\n")
	get := func(path string) store.SongRoles {
		t.Helper()
		var r store.SongRoles
		want(t, a.do("GET", path, nil, &r), 200)
		return r
	}
	role := store.SongPart{State: "open", Label: "Trompet"}
	fromPath := "/api/songroles/" + itoa(from)
	intoPath := "/api/songroles/" + itoa(into)
	want(t, a.do("PUT", fromPath, store.RoleEdit{Base: get(fromPath).Base, Part: &role}, nil), 200)
	var sl store.Setlist
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Vrijdag", "items": []SetItem{{Song: from}, {Song: into}}}, &sl), 201)
	setPath := fromPath + "?set=" + itoa(sl.ID)
	override := get(setPath)
	role.Label = "Bugel"
	want(t, a.do("PUT", setPath, store.RoleEdit{Key: override.Parts[0].Key, Base: override.Base, Part: &role}, nil), 200)
	var merged store.MergeResult
	want(t, a.do("POST", "/api/songs/"+itoa(into)+"/merge", map[string]any{"with": from}, &merged), 200)
	ver := intoPath + "?version=" + itoa(from)
	if len(get(intoPath).Parts) > 0 || get(ver).Parts[0].Label != "Trompet" || get(ver + "&set=" + itoa(sl.ID)).Parts[0].Label != "Bugel" {
		t.Fatal("merge failed to preserve exceptions")
	}
	want(t, a.do("POST", "/api/merges/"+itoa(merged.ID)+"/undo", nil, nil), 200)
	if get(fromPath).Parts[0].Label != "Trompet" || get(setPath).Parts[0].Label != "Bugel" {
		t.Fatal("undo lost exceptions")
	}
	// Fork twice, carrying the arrangement decision without copying it to the song.
	songPath := "/api/songs/" + itoa(from)
	var v store.Version
	want(t, a.do("POST", songPath+"/versions", map[string]any{"base": getVerSong(t, a, from).Rev, "name": "Klein"}, &v), 201)
	scoped := fromPath + "?version=" + itoa(v.ID)
	cur := get(scoped)
	role.Label = "Fluit"
	want(t, a.do("PUT", scoped, store.RoleEdit{Base: cur.Base, Key: cur.Parts[0].Key, Part: &role}, nil), 200)
	var fork store.Version
	want(t, a.do("POST", songPath+"/versions", map[string]any{"base": getVerSong(t, a, v.ID).Rev, "from": v.ID, "name": "Trio"}, &fork), 201)
	if get(fromPath + "?version=" + itoa(fork.ID)).Parts[0].Label != "Fluit" || get(fromPath).Parts[0].Label != "Trompet" {
		t.Fatal("fork lost arrangement or rewrote song")
	}
	var practiceSet store.Setlist
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Repeated", "items": []SetItem{{Song: from}, {Song: from, Version: v.ID}, {Song: from, Version: v.ID}}}, &practiceSet), 201)
	var rows []store.SongRoles
	want(t, a.do("GET", "/api/songroles?set="+itoa(practiceSet.ID), nil, &rows), 200)
	if len(rows) != 2 || rows[1].VersionName != "Klein" || rows[1].VersionMissing || rows[1].Parts[0].Label != "Fluit" || rows[0].Version != 0 {
		t.Fatal(rows)
	}
}

func TestSongRolesStaleTargets(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(t.Context(), "Trio")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Jules")
	song, _ := mkSong(t, a, "Title: Avondlicht\n\n[Vers]\nC\n")
	get := func(path string) store.SongRoles {
		t.Helper()
		var r store.SongRoles
		want(t, a.do("GET", path, nil, &r), 200)
		return r
	}
	root := "/api/songroles/" + itoa(song)
	role := store.SongPart{State: "open", Label: "Tweede stem"}
	initial := get(root)
	want(t, b.do("PUT", "/api/planner/roles", map[string]any{"roles": []string{"zang"}}, nil), 200)
	want(t, a.do("PUT", root, store.RoleEdit{Base: initial.Base, Part: &role}, nil), 409)

	event := mkEvent(t, a, "2030-07-12", "avond", "repetitie")
	agenda := "/api/agenda/" + itoa(event.ID)
	items := []agendaItem{{ID: "a1", Song: song}, {ID: "b2", Topic: "Volgende maand"}}
	want(t, b.do("PUT", agenda, map[string]any{"rev": 0, "items": items, "current": "a1"}, nil), 200)
	night := root + "?event=" + itoa(event.ID)
	eventEdit := store.RoleEdit{Base: get(night).Base, Part: &role}
	want(t, b.do("PUT", agenda, map[string]any{"rev": 1, "items": items, "current": "b2"}, nil), 200)
	want(t, a.do("PUT", night, eventEdit, nil), 200)
	if len(get(night).Parts) != 2 || len(get(root).Parts) != 1 {
		t.Fatal("agenda move retargeted the change")
	}
	want(t, b.do("PUT", agenda, map[string]any{"rev": 2, "items": items[1:]}, nil), 200)
	want(t, a.do("GET", night, nil, nil), 404)
	want(t, b.do("PUT", agenda, map[string]any{"rev": 3, "items": items}, nil), 200)
	if len(get(night).Parts) != 1 {
		t.Fatal("removed agenda item revived an old substitution")
	}

	var sl store.Setlist
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Vrijdag", "items": []SetItem{{Song: song}}}, &sl), 201)
	setPath := root + "?set=" + itoa(sl.ID)
	previous := get(setPath)
	for i, items := range [][]SetItem{{}, {{Song: song}}} {
		want(t, a.do("PUT", "/api/setlists/"+itoa(sl.ID), map[string]any{"rev": i + 1, "name": "Vrijdag", "items": items}, nil), 200)
	}
	want(t, a.do("PUT", setPath, store.RoleEdit{Base: previous.Base, Part: &role}, nil), 409)
}

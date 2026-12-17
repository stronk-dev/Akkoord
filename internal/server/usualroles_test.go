package server

import (
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestUsualRoles(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(t.Context(), "Trio")
	a := joined(t, ts, st, ws, "Anna")
	anna := meID(a)
	song, _ := mkSong(t, a, "Title: Avondlicht\n\n[Vers]\nC\n")
	root := "/api/songroles/" + itoa(song)
	lineup := func() store.SongRoles {
		t.Helper()
		var result store.SongRoles
		want(t, a.do("GET", root, nil, &result), 200)
		return result
	}
	const path = "/api/planner/roles"
	all := []string{"zang", "bas", "drums"}
	legacy := map[string]any{"roles": all}
	want(t, a.do("PUT", path, legacy, nil), 200)
	var m store.Member
	want(t, a.do("GET", "/api/me", nil, &m), 200)
	if !eq(m.Roles, "bas", "drums", "zang") || !eq(m.Usual, "bas", "drums", "zang") || len(lineup().Parts) != 3 {
		t.Fatal(m)
	}
	want(t, a.do("PUT", path, map[string]any{"roles": all, "usual": []string{"gitaar"}}, nil), 400)
	// An explicit empty subset removes every automatic assignment.
	confirm := map[string]any{"roles": all, "usual": []string{}, "base_roles": all, "base_usual": all}
	var saved store.MemberRoles
	want(t, a.do("PUT", path, confirm, &saved), 200)
	if len(saved.Usual) != 0 {
		t.Fatal(saved)
	}
	want(t, a.do("PUT", path, confirm, nil), 409)
	save := map[string]any{"roles": all, "usual": []string{" Zang "}, "base_roles": all, "base_usual": []string{}}
	want(t, a.do("PUT", path, save, &saved), 200)
	if !eq(saved.Usual, "zang") {
		t.Fatal(saved)
	}
	var conflict struct{ Current store.MemberRoles }
	want(t, a.do("PUT", path, save, &conflict), 409)
	if !eq(conflict.Current.Usual, "zang") {
		t.Fatal(conflict)
	}
	want(t, a.do("PUT", path, legacy, &saved), 200)
	if !eq(saved.Usual, "zang") {
		t.Fatal("old client lost occasional roles", saved)
	}
	var members []store.Member
	want(t, a.do("GET", "/api/members", nil, &members), 200)
	if len(members) != 1 || !eq(members[0].Roles, "bas", "drums", "zang") || !eq(members[0].Usual, "zang") {
		t.Fatal(members)
	}
	var p plan
	want(t, a.do("GET", dec, nil, &p), 200)
	if len(p.Members) != 1 || !eq(p.Members[0].Roles, "zang") || !eq(p.Members[0].AllRoles, "bas", "drums", "zang") {
		t.Fatal(p.Members)
	}
	before := lineup()
	if len(before.Parts) != 1 || before.Parts[0].Instrument != "zang" || len(before.Members) != 1 || !eq(before.Members[0].Roles, "bas", "drums", "zang") {
		t.Fatal(before)
	}
	part := before.Parts[0]
	part.Cue = "Refrein"
	edit := store.RoleEdit{Key: part.Key, Base: before.Base, Part: &part}
	want(t, a.do("PUT", root, edit, nil), 200)
	edit.Base = lineup().Base
	want(t, a.do("PUT", path, map[string]any{"roles": all, "usual": []string{"bas"}}, nil), 200)
	want(t, a.do("PUT", root, edit, nil), 409)
	after := lineup()
	if len(after.Parts) != 2 || after.Parts[0].Instrument != "bas" || after.Parts[1].Cue != part.Cue || len(after.Parts[1].Players) != 1 || after.Parts[1].Players[0].ID != anna {
		t.Fatal(after)
	}
}

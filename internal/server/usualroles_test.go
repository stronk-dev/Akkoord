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
	if _, err := st.DB.Exec("UPDATE member_roles SET usual=NULL WHERE member_id=?", anna); err != nil {
		t.Fatal(err)
	}
	var m store.Member
	want(t, a.do("GET", "/api/me", nil, &m), 200)
	if !m.RolesPending || !eq(m.Roles, "bas", "drums", "zang") || m.Usual == nil || len(m.Usual) > 0 || len(lineup().Parts) > 0 {
		t.Fatal(m)
	}
	want(t, a.do("PUT", path, map[string]any{"roles": all, "usual": []string{"gitaar"}}, nil), 400)
	// Confirming no defaults is a real change, even though both lists stay the same.
	confirm := map[string]any{"roles": all, "usual": []string{}, "base_roles": all, "base_usual": []string{}, "base_pending": true}
	var saved store.MemberRoles
	want(t, a.do("PUT", path, confirm, &saved), 200)
	if saved.RolesPending || len(saved.Usual) != 0 {
		t.Fatal(saved)
	}
	want(t, a.do("PUT", path, confirm, nil), 409)
	save := map[string]any{"roles": all, "usual": []string{" Zang "}, "base_roles": all, "base_usual": []string{}}
	want(t, a.do("PUT", path, save, &saved), 200)
	if !eq(saved.Usual, "zang") || saved.RolesPending {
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
	if len(members) != 1 || !eq(members[0].Roles, "bas", "drums", "zang") || !eq(members[0].Usual, "zang") || members[0].RolesPending {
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

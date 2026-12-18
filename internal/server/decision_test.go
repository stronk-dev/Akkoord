package server

import (
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestDecision(t *testing.T) {
	ts, st := setup(t)
	ctx := t.Context()
	ws, _ := st.CreateWorkspace(ctx, "Trio")
	other, _ := st.CreateWorkspace(ctx, "Elsewhere")
	a, b, c := joined(t, ts, st, ws, "Anna"), joined(t, ts, st, ws, "Pim"), joined(t, ts, st, ws, "Tijn")
	x := joined(t, ts, st, other, "Mira")
	pim := meID(b)
	song, _ := mkSong(t, a, "Title: Avondlicht\n\n[Vers]\nC\n")
	root := "/api/songroles/" + itoa(song)
	get := func() store.SongRoles {
		t.Helper()
		var r store.SongRoles
		want(t, a.do("GET", root, nil, &r), 200)
		return r
	}
	part := store.SongPart{Label: "Tweede stem", State: "assigned", Instrument: "Zang", Cue: "Vanaf het refrein", Players: []store.SongPlayer{{ID: pim}}}
	q := store.PartProposal{Target: store.SongRoleTarget{Song: song}, Edit: store.RoleEdit{Base: get().Base, Part: &part}}
	const create = "/api/threads/part"
	want(t, a.do("POST", create, q, nil), 400)
	q.Deadline = time.Now().Add(time.Hour).UnixMilli()
	want(t, x.do("POST", create, q, nil), 404)
	newProposal := func() store.Conv {
		t.Helper()
		q.Edit.Base = get().Base
		var p store.Conv
		want(t, a.do("POST", create, q, &p), 201)
		if p.Scope != "internal" || p.Decision == nil || p.Decision.Names[pim] != "Pim" || p.Decision.State != "pending" || get().Base != q.Edit.Base {
			t.Fatalf("bad proposal %+v", p)
		}
		return p
	}
	p := newProposal()
	path := func() string { return "/api/threads/" + itoa(p.ID) }
	action := func(who *client, name string, status int) {
		t.Helper()
		want(t, who.do("POST", path()+"/decision", map[string]string{"action": name}, nil), status)
	}
	vote := func(who *client, choice string, status int) {
		t.Helper()
		want(t, who.do("POST", path()+"/vote", map[string]string{"choice": choice}, nil), status)
	}
	due := func(state string) {
		t.Helper()
		_, err := st.DB.Exec("UPDATE conversations SET decision_due=1 WHERE id=?", p.ID)
		if err != nil {
			t.Fatal(err)
		}
		vote(a, "nee", 409)
		for range 2 {
			if _, err = st.ResolveDecisions(ctx); err != nil {
				t.Fatal(err)
			}
		}
		var r struct {
			Thread store.Conv `json:"thread"`
		}
		want(t, a.do("GET", path(), nil, &r), 200)
		if r.Thread.ClosedAt == 0 || r.Thread.Decision == nil || r.Thread.Decision.State != state {
			t.Fatalf("state want %s, got %+v", state, r.Thread.Decision)
		}
	}
	want(t, a.do("POST", create, q, nil), 409)
	want(t, x.do("GET", path(), nil, nil), 404)
	want(t, x.do("POST", path()+"/decision", map[string]string{"action": "undo"}, nil), 404)
	want(t, a.do("DELETE", path(), nil, nil), 403)
	want(t, a.do("PUT", path(), map[string]string{"title": "other"}, nil), 403)
	want(t, a.do("POST", path()+"/apply", nil, nil), 400)
	want(t, a.do("POST", path()+"/close", nil, nil), 400)
	action(b, "withdraw", 403)
	action(a, "withdraw", 200)
	vote(b, "nee", 409)

	p = newProposal()
	vote(a, "ja", 200)
	vote(c, "ja", 200)
	vote(b, "nee", 200)
	action(b, "mute", 200)
	var list []store.Conv
	want(t, b.do("GET", "/api/threads", nil, &list), 200)
	if len(list) == 0 || list[0].Decision == nil || !list[0].Decision.Muted || list[0].Unread != 0 {
		t.Fatal("mute not scoped")
	}
	due("blocked")
	if len(get().History) != 0 {
		t.Fatal("a majority bypassed an objection")
	}

	p = newProposal()
	vote(b, "nee", 200)
	vote(b, "neutraal", 200)
	due("applied")
	r := get()
	if len(r.History) != 1 || len(r.Parts) != 1 || r.Parts[0].Players[0].ID != pim {
		t.Fatalf("did not apply once %+v", r)
	}
	action(c, "undo", 200)
	action(c, "undo", 409)
	if r = get(); len(r.History) != 2 || len(r.Parts) != 0 {
		t.Fatal("undo must be a revision")
	}

	p = newProposal()
	want(t, b.do("PUT", root, store.RoleEdit{Base: get().Base, Part: &part}, nil), 200)
	due("stale")
	if len(get().History) != 3 {
		t.Fatal("stale proposal overwrote manual edit")
	}

	r = get()
	q.Edit.Key = r.Parts[0].Key
	part.Cue = "Laatste refrein"
	p = newProposal()
	due("applied")
	action(b, "undo", 200)
	if get().Parts[0].Cue != "Vanaf het refrein" {
		t.Fatal("undo must restore existing part")
	}
	p = newProposal()
	due("applied")
	part.Cue = "Alleen intro"
	want(t, b.do("PUT", root, store.RoleEdit{Base: get().Base, Key: q.Edit.Key, Part: &part}, nil), 200)
	action(a, "undo", 409)
	if get().Parts[0].Cue != "Alleen intro" {
		t.Fatal("stale undo")
	}

	p = newProposal()
	if _, err := st.DB.Exec("UPDATE members SET tier='invaller' WHERE id=?", pim); err != nil {
		t.Fatal(err)
	}
	want(t, b.do("GET", path(), nil, nil), 404)
	want(t, b.do("POST", create, q, nil), 403)
	due("stale")
}

func TestDecisionResolution(t *testing.T) {
	ts, st := setup(t)
	ctx := t.Context()
	ws, _ := st.CreateWorkspace(ctx, "Trio")
	a, b, c := joined(t, ts, st, ws, "Anna"), joined(t, ts, st, ws, "Pim"), joined(t, ts, st, ws, "Jo")
	guest := joined(t, ts, st, ws, "Gast")
	if _, err := st.DB.Exec("UPDATE members SET tier='invaller' WHERE id=?", meID(guest)); err != nil {
		t.Fatal(err)
	}
	song, _ := mkSong(t, a, "Title: Test\n\n[Vers]\nC\n")
	root := "/api/songroles/" + itoa(song)
	roles := func() store.SongRoles {
		var r store.SongRoles
		want(t, a.do("GET", root, nil, &r), 200)
		return r
	}
	var path string
	create := func() store.Conv {
		var p store.Conv
		part := store.SongPart{Label: "Solo", Instrument: "Gitaar", Cue: "Vanaf het refrein", State: "open"}
		want(t, a.do("POST", "/api/threads/part", store.PartProposal{Target: store.SongRoleTarget{Song: song}, Edit: store.RoleEdit{Base: roles().Base, Part: &part}, Deadline: time.Now().Add(time.Hour).UnixMilli()}, &p), 201)
		path = "/api/threads/" + itoa(p.ID)
		return p
	}
	act := func(m *client, action string, review int64, status int) store.Conv {
		var out store.Conv
		want(t, m.do("POST", path+"/decision", map[string]any{"action": action, "review": review}, &out), status)
		return out
	}
	vote := func(m *client, choice string, status int) store.Conv {
		var out store.Conv
		want(t, m.do("POST", path+"/vote", map[string]string{"choice": choice}, &out), status)
		return out
	}
	p := create()
	first := p.Decision.Review
	act(guest, "apply", first, 403)
	act(a, "apply", 0, 409)
	p = act(b, "volunteer", first, 200)
	if len(p.Decision.Volunteers) != 1 || p.Decision.Volunteers[0] != meID(b) || len(p.Votes) != 0 || len(p.Decision.After.Players) != 0 {
		t.Fatal("volunteering changed the vote or the assignment")
	}
	p = act(b, "retract", p.Decision.Review, 200)
	if len(p.Decision.Volunteers) != 0 {
		t.Fatal("could not retract")
	}
	vote(a, "ja", 200)
	p = vote(b, "ja", 200)
	if p.Decision.State != "pending" || len(roles().Parts) > 0 {
		t.Fatal("majority prematurely applied")
	}
	p = vote(c, "ja", 200)
	if p.Decision.State != "applied" || p.Decision.Method != "unanimous" || len(roles().Parts) != 1 || len(roles().History) != 1 {
		t.Fatal("unanimity did not apply once")
	}
	act(b, "apply", first, 409)
	vote(b, "nee", 409)
	act(c, "undo", 0, 200)
	p = create()
	before := p.Decision.Review
	p = vote(b, "nee", 200)
	act(c, "apply", before, 409)
	act(c, "reject", before, 409)
	p = act(c, "apply", p.Decision.Review, 200)
	if p.Decision.Method != "apply" || p.Decision.DecidedBy != meID(c) || p.Decision.Names[meID(c)] != "Jo" || len(p.Votes) != 1 || p.Votes[0].Choice != "nee" || roles().History[0].Author != meID(c) {
		t.Fatal("override did not preserve objection and actor")
	}
	act(a, "reject", before, 409)
	p = act(a, "undo", 0, 200)
	if p.Decision.DecidedBy != meID(c) || len(roles().Parts) > 0 {
		t.Fatal("lost original decision after undo")
	}
	p = create()
	p = act(b, "reject", p.Decision.Review, 200)
	if p.Decision.Method != "reject" || p.Decision.State != "blocked" || p.Decision.DecidedBy != meID(b) || len(roles().Parts) > 0 {
		t.Fatal("rejection changed roster")
	}
	p = create()
	r := roles()
	want(t, a.do("PUT", root, store.RoleEdit{Base: r.Base, Part: &store.SongPart{Label: "Bas", State: "open"}}, nil), 200)
	p = act(b, "apply", p.Decision.Review, 200)
	if r = roles(); p.Decision.State != "applied" || len(r.Parts) != 2 || r.Parts[0].Label != "Bas" || r.Parts[1].Label != "Solo" {
		t.Fatal("independent addition blocked or lost")
	}
	act(a, "undo", 0, 200)
	if r = roles(); len(r.Parts) != 1 || r.Parts[0].Label != "Bas" {
		t.Fatal("undo removed a concurrent part")
	}
	p = create()
	if _, err := st.DB.Exec("UPDATE conversations SET decision_due=1 WHERE id=?", p.ID); err != nil {
		t.Fatal(err)
	}
	for _, action := range []string{"apply", "reject", "volunteer"} {
		act(b, action, p.Decision.Review, 409)
	}
}

// A version inherits the song's parts. While a new part is under discussion
// the band can still assign the other players on that version.
func TestDecisionVersionAssignments(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(t.Context(), "Trio")
	a, b := joined(t, ts, st, ws, "Anna"), joined(t, ts, st, ws, "Pim")
	song, _ := mkSong(t, a, "Title: Avondlicht\n\n[Vers]\nC\n")
	root := "/api/songroles/" + itoa(song)
	get := func(path string) store.SongRoles {
		t.Helper()
		var r store.SongRoles
		want(t, a.do("GET", path, nil, &r), 200)
		return r
	}
	put := func(path, key string, part store.SongPart) {
		t.Helper()
		want(t, b.do("PUT", path, store.RoleEdit{Base: get(path).Base, Key: key, Part: &part}, nil), 200)
	}
	var v store.Version
	want(t, a.do("POST", "/api/songs/"+itoa(song)+"/versions", map[string]any{"base": getVerSong(t, a, song).Rev, "name": "Trio"}, &v), 201)
	ver := root + "?version=" + itoa(v.ID)
	for _, label := range []string{"Drums", "Zang", "Gitaar"} {
		put(root, "", store.SongPart{Label: label, State: "open"})
	}
	propose := func(key string, part store.SongPart) string {
		t.Helper()
		var p store.Conv
		want(t, a.do("POST", "/api/threads/part", store.PartProposal{Target: store.SongRoleTarget{Song: song, Version: v.ID}, Edit: store.RoleEdit{Base: get(ver).Base, Key: key, Part: &part}, Deadline: time.Now().Add(time.Hour).UnixMilli()}, &p), 201)
		return "/api/threads/" + itoa(p.ID)
	}
	solo := store.SongPart{Label: "Hoge gitaar", Instrument: "gitaar", State: "open"}
	path := propose("", solo)
	assigned := get(ver).Parts
	for i, part := range assigned {
		part.State = "assigned"
		part.Players = []store.SongPlayer{{ID: meID(b)}}
		put(ver, part.Key, part)
		assigned[i] = part
	}
	latest := get(ver)
	var out store.Conv
	for _, who := range []*client{a, b} {
		want(t, who.do("POST", path+"/vote", map[string]string{"choice": "ja"}, &out), 200)
	}
	r := get(ver)
	if out.Decision.State != "applied" || len(r.Parts) != 4 || r.Parts[3].State != "open" || len(get(root).Parts) != 3 {
		t.Fatalf("unrelated assignments blocked a version proposal: %+v", r)
	}
	var base string
	if err := st.DB.QueryRow("SELECT base FROM song_role_revisions WHERE song_id=? ORDER BY id DESC LIMIT 1", song).Scan(&base); err != nil || base != latest.Base {
		t.Fatal("merged revision must descend from the current snapshot", err)
	}
	for i, p := range assigned {
		if r.Parts[i].Key != p.Key || len(r.Parts[i].Players) != 1 || r.Parts[i].Players[0].ID != meID(b) {
			t.Fatalf("lost assignment %+v", p)
		}
	}
	// Editing an existing part also tolerates unrelated assignments.
	solo.Cue = "Refrein"
	path = propose(r.Parts[3].Key, solo)
	assigned[1].Cue = "Intro"
	put(ver, assigned[1].Key, assigned[1])
	apply := func(state string) {
		t.Helper()
		want(t, b.do("POST", path+"/decision", map[string]any{"action": "apply", "review": 1}, &out), 200)
		if out.Decision.State != state {
			t.Fatalf("want %s, got %+v", state, out.Decision)
		}
	}
	apply("applied")
	r = get(ver)
	if r.Parts[3].Cue != "Refrein" || r.Parts[1].Cue != "Intro" {
		t.Fatal("lost unrelated edits")
	}
	// A competing edit to that same part must still win.
	solo.Cue = "Bridge"
	path = propose(r.Parts[3].Key, solo)
	solo.Cue = "Outro"
	put(ver, r.Parts[3].Key, solo)
	apply("stale")
	if get(ver).Parts[3].Cue != "Outro" {
		t.Fatal("overwrote a newer part")
	}
}

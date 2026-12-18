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

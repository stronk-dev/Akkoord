package server

import (
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// An invaller or coach offers a key change from the Proberen bar as a
// proposal (J11, approved 23 Dec 2026): only a key change of a song, never
// another kind or a set. It never applies by itself: silence counts nothing
// (band leader's decision, 23 Dec 2026), so at the deadline it goes through
// only with at least one lid's Akkoord and no Bezwaar, or when a lid applies
// it. Only the members and its author see it; the author may withdraw it and
// never votes on it.
func TestGuestChangeProposal(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ctx := t.Context()
	ws, _ := st.CreateWorkspace(ctx, "Kwartet")
	other, _ := st.CreateWorkspace(ctx, "Elders")
	a, b := joined(t, ts, st, ws, "Anna"), joined(t, ts, st, ws, "Bas")
	vera, dirk, ivo, fan := joined(t, ts, st, ws, "Vera"), joined(t, ts, st, ws, "Dirk"), joined(t, ts, st, ws, "Ivo"), joined(t, ts, st, ws, "Fenna")
	out := joined(t, ts, st, other, "Jo")
	setTierDB(t, st, vera, store.TierInvaller)
	setTierDB(t, st, ivo, store.TierInvaller)
	setTierDB(t, st, fan, store.TierAanhang)
	if _, err := st.DB.Exec(`UPDATE members SET tier = 'invaller', coach = 1 WHERE id = ?`, memberID(t, dirk)); err != nil {
		t.Fatal(err)
	}
	const original = "Title: Zonlicht\nKey: C\nTempo: 90\n\n[Intro]\nC    G\nla la\n"
	lower := strings.NewReplacer("Key: C", "Key: Bb", "C    G", "Bb   F").Replace(original)
	const route = "/api/threads/change"
	song, _ := mkSong(t, a, original)
	path := "/api/songs/" + itoa(song)
	get := func() store.SongDoc {
		t.Helper()
		var d store.SongDoc
		want(t, b.do("GET", path, nil, &d), 200)
		return d
	}
	key := func() store.ChangeProposal {
		d := get()
		return store.ChangeProposal{Kind: "key", Song: song, Base: d.Rev, Steps: -2, Body: lower, Deadline: time.Now().Add(time.Hour).UnixMilli()}
	}
	var p store.Conv
	var root string
	propose := func(by *client) {
		t.Helper()
		p = store.Conv{}
		want(t, by.do("POST", route, key(), &p), 201)
		if p.Scope != "internal" || p.Decision == nil || !p.Decision.Guest || p.Decision.Change == nil || p.Decision.Change.Kind != "key" {
			t.Fatalf("a guest proposal: %+v", p)
		}
		root = "/api/threads/" + itoa(p.ID)
	}
	state := func() string {
		t.Helper()
		var v struct{ Thread store.Conv }
		want(t, a.do("GET", root, nil, &v), 200)
		return v.Thread.Decision.State
	}
	readMethod := func() string {
		t.Helper()
		var v struct{ Thread store.Conv }
		want(t, vera.do("GET", root, nil, &v), 200)
		return v.Thread.Decision.Method
	}
	due := func(want string) {
		t.Helper()
		if _, err := st.DB.Exec("UPDATE conversations SET decision_due=1 WHERE id=?", p.ID); err != nil {
			t.Fatal(err)
		}
		for range 2 {
			if _, err := st.ResolveDecisions(ctx); err != nil {
				t.Fatal(err)
			}
		}
		if got := state(); got != want {
			t.Fatalf("at the deadline: %s, want %s", got, want)
		}
	}

	// Only a key change of a song: no tempo, ending, stop or set.
	for _, kind := range []string{"tempo", "ending", "stop"} {
		q := key()
		q.Kind, q.BPM, q.Ending, q.Status = kind, 118, "Samen stoppen", get().Status
		want(t, vera.do("POST", route, q, nil), 403)
		want(t, dirk.do("POST", route, q, nil), 403)
	}
	var set struct{ ID, Rev int64 }
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Kade", "items": []SetItem{{Song: song}, {Break: true}}}, &set), 201)
	want(t, vera.do("POST", route, store.ChangeProposal{Kind: "setlist", Setlist: set.ID, Base: set.Rev, From: 1, To: 2, Deadline: key().Deadline}, nil), 403)
	want(t, fan.do("POST", route, key(), nil), 403)
	want(t, out.do("POST", route, key(), nil), 404)

	// Silence counts nothing: nobody answered, nothing changes.
	propose(vera)
	if p.CreatedBy != memberID(t, vera) {
		t.Fatalf("author %d", p.CreatedBy)
	}
	want(t, vera.do("GET", root, nil, nil), 200)
	for _, c := range []*client{ivo, dirk, out} {
		want(t, c.do("GET", root, nil, nil), 404)
	}
	want(t, fan.do("GET", root, nil, nil), 403) // aanhang: no Overleg about songs at all
	var mine []store.Conv
	want(t, vera.do("GET", "/api/threads?song="+itoa(song), nil, &mine), 200)
	if len(mine) != 1 || mine[0].ID != p.ID {
		t.Fatalf("the author's list: %+v", mine)
	}
	var theirs []store.Conv
	want(t, ivo.do("GET", "/api/threads?song="+itoa(song), nil, &theirs), 200)
	if len(theirs) != 0 {
		t.Fatalf("another invaller sees it: %+v", theirs)
	}
	want(t, vera.do("POST", root+"/vote", map[string]string{"choice": "ja"}, nil), 403)
	want(t, vera.do("POST", root+"/decision", map[string]any{"action": "apply", "review": p.Decision.Review}, nil), 403)
	want(t, vera.do("POST", route, key(), nil), 409)
	due("blocked")
	if m := readMethod(); m != "unanswered" {
		t.Fatalf("method %q, want unanswered", m)
	}
	if get().Body != original {
		t.Fatal("a proposal nobody answered changed the song")
	}

	// One lid's Akkoord and no Bezwaar: it goes through at the deadline.
	propose(dirk)
	want(t, dirk.do("GET", root, nil, nil), 200)
	want(t, vera.do("GET", root, nil, nil), 404)
	want(t, b.do("POST", root+"/vote", map[string]string{"choice": "ja"}, nil), 200)
	due("applied")
	if get().Body != lower {
		t.Fatalf("not applied: %q", get().Body)
	}
	want(t, a.do("POST", root+"/decision", map[string]string{"action": "undo"}, nil), 200)
	if get().Body != original {
		t.Fatal("undo")
	}

	// Akkoord and Bezwaar: not applied.
	propose(vera)
	want(t, a.do("POST", root+"/vote", map[string]string{"choice": "ja"}, nil), 200)
	want(t, b.do("POST", root+"/vote", map[string]string{"choice": "nee"}, nil), 200)
	due("blocked")
	if readMethod() != "deadline" || get().Body != original {
		t.Fatal("applied over an objection")
	}

	// The author withdraws their own; a bandmate's they cannot.
	propose(vera)
	want(t, ivo.do("POST", root+"/decision", map[string]string{"action": "withdraw"}, nil), 404)
	want(t, vera.do("POST", root+"/decision", map[string]string{"action": "withdraw"}, nil), 200)
	if state() != "withdrawn" {
		t.Fatal("withdraw")
	}

	// A lid applies it at once.
	propose(vera)
	want(t, a.do("POST", root+"/decision", map[string]any{"action": "apply", "review": p.Decision.Review}, nil), 200)
	if state() != "applied" || get().Body != lower {
		t.Fatal("a lid's Nu toepassen")
	}

	// A lid's own proposal keeps the consent rule: silence lets it through.
	want(t, a.do("PUT", path, map[string]any{"body": original, "base": get().Rev}, nil), 200)
	p = store.Conv{}
	want(t, a.do("POST", route, key(), &p), 201)
	root = "/api/threads/" + itoa(p.ID)
	if p.Decision.Guest {
		t.Fatal("a lid's proposal is not a guest's")
	}
	want(t, vera.do("GET", root, nil, nil), 404)
	due("applied")
}

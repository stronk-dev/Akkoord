package server

import (
	"context"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
	"github.com/stronk-dev/akkoord/internal/store"
)

// A restart (an update from Beheer or a crash) drops every Samen session from
// memory. The leader's next beat carries its session over with the same
// identity, the place it shows and its return point; followers hear
// "restarted" until then and follow the same session again afterwards. The
// sequence and takeover rules hold across it.
func TestBandSessionSurvivesRestart(t *testing.T) {
	ctx := context.Background()
	file := filepath.Join(t.TempDir(), "t.db")
	open := func() (Handler, func()) {
		conn, err := dbtest.Open(ctx, file)
		if err != nil {
			t.Fatal(err)
		}
		h := New(conn).(Handler)
		return h, func() { h.Close(); conn.Close() }
	}
	var running atomic.Value
	h, stop := open()
	running.Store(http.Handler(h))
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		running.Load().(http.Handler).ServeHTTP(w, r)
	}))
	defer ts.Close()
	conn, err := dbtest.Open(ctx, file)
	if err != nil {
		t.Fatal(err)
	}
	st := &store.Store{DB: conn}
	ws, _ := st.CreateWorkspace(ctx, "One")
	a := joined(t, ts, st, ws, "A")
	f, c := newClient(t, ts.URL), newClient(t, ts.URL)
	inviteAs(t, a, a, f, "lid", "F")
	inviteAs(t, a, a, c, "lid", "C")
	conn.Close()

	const path = "/api/live/sessions?client=tab"
	var song struct{ ID int64 }
	want(t, a.do("POST", "/api/songs", map[string]any{"body": "Title: Havenlicht\n\n[Intro]\nG D\n"}, &song), 201)
	var set struct{ ID, Rev int64 }
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Set", "items": []any{map[string]any{"song": song.ID}, map[string]any{"break": true}}}, &set), 201)
	slot := destination{View: "slot", ID: set.ID, Rev: set.Rev, Index: 0, Page: 1}
	var list []sessionView
	want(t, a.do("POST", path, sessionCommand{Action: "start", Target: &slot}, &list), 200)
	s := list[0]
	place := destination{View: "song", ID: song.ID, Podium: true, Page: 2, Section: 1}
	want(t, a.do("POST", path, sessionCommand{Action: "beat", Session: s.Session, Base: s.Seq, Target: &place}, &list), 200)
	s = list[0]
	if s.Return == nil || *s.Return != slot {
		t.Fatalf("no return point before the restart: %+v", s)
	}
	want(t, f.do("POST", path, sessionCommand{Action: "follow", Session: s.Session}, &list), 200)

	// The server restarts: a new process over the same database.
	stop()
	h, stop = open()
	defer func() { stop() }()
	running.Store(http.Handler(h))

	read := path + "&session=" + itoa(s.Session)
	var problem map[string]string
	if code := f.do("GET", read, nil, &problem); code != 409 || problem["error"] != "restarted" {
		t.Fatalf("follower read before the leader is back = %d %v", code, problem)
	}
	problem = nil
	if code := f.do("POST", path, sessionCommand{Action: "follow", Session: s.Session}, &problem); code != 409 || problem["error"] != "restarted" {
		t.Fatalf("follow before the leader is back = %d %v", code, problem)
	}
	// Nobody else can take a session that is not back yet, nor carry it over.
	want(t, c.do("POST", path, sessionCommand{Action: "take", Session: s.Session, Base: s.Seq, Target: &destination{View: "liedjes"}}, nil), 409)

	events, closeStream := stream(t, f, "tablet")
	defer closeStream()
	// The leader's device beats as before, with its last target and return point.
	list = nil
	want(t, a.do("POST", path, sessionCommand{Action: "beat", Session: s.Session, Base: s.Seq, Target: &place, Return: &slot}, &list), 200)
	if len(list) != 1 {
		t.Fatalf("carried over: %+v", list)
	}
	r := list[0]
	if r.Session != s.Session || r.Leader != s.Leader || r.Seq <= s.Seq || r.Resumed != r.Seq {
		t.Fatalf("identity or sequence after the restart: before %+v, after %+v", s, r)
	}
	if r.Target == nil || *r.Target != place || r.Return == nil || *r.Return != slot {
		t.Fatalf("place after the restart: %+v", r)
	}
	if _, ok := next(t, events, "session"); !ok {
		t.Fatal("followers were not told the session is back")
	}
	// The tablet follows the same session again, at the leader's place.
	list = nil
	want(t, f.do("POST", path, sessionCommand{Action: "follow", Session: s.Session}, &list), 200)
	if len(list) != 1 || list[0].Session != s.Session || list[0].Target == nil || *list[0].Target != place || list[0].Resumed != r.Seq || list[0].Return != nil || len(list[0].Followers) != 1 {
		t.Fatalf("follower after the restart: %+v", list)
	}
	// The ordinary sequence rule holds again: a stale base is refused.
	want(t, a.do("POST", path, sessionCommand{Action: "beat", Session: s.Session, Base: s.Seq, Target: &slot}, nil), 409)
	list = nil
	want(t, a.do("POST", path, sessionCommand{Action: "beat", Session: s.Session, Base: r.Seq}, &list), 200)
	if list[0].Seq != r.Seq {
		t.Fatal("a renewal changed the sequence")
	}
	// Takeover still needs the observed sequence and makes a new identity;
	// the old leader cannot carry the session over a second time.
	want(t, c.do("POST", path, sessionCommand{Action: "take", Session: s.Session, Base: s.Seq, Target: &destination{View: "liedjes"}}, nil), 409)
	list = nil
	want(t, c.do("POST", path, sessionCommand{Action: "take", Session: s.Session, Base: r.Seq, Target: &destination{View: "liedjes"}}, &list), 200)
	if list[0].Session == s.Session || list[0].Resumed != 0 {
		t.Fatalf("takeover after the restart: %+v", list)
	}
	problem = nil
	if code := a.do("POST", path, sessionCommand{Action: "beat", Session: s.Session, Base: r.Seq, Target: &place}, &problem); code != 409 || problem["error"] != "session" {
		t.Fatalf("second carry-over = %d %v", code, problem)
	}
}

// A carried-over session keeps one lease per leader per band, and only a
// set position can be its return point.
func TestBandSessionCarryOverRules(t *testing.T) {
	var before, l bandSessions // two processes
	now := time.Now()
	list, _, _ := before.update(now, 1, 1, "a", sessionCommand{Action: "start", Target: &destination{View: "planner"}})
	old := list[0]
	later := now.Add(30 * time.Second)
	// The leader already leads something else here: no second lease.
	list, _, _ = l.update(later, 1, 1, "a", sessionCommand{Action: "start", Target: &destination{View: "liedjes"}})
	if _, _, why := l.apply(later, 1, 1, "a", sessionCommand{Action: "beat", Session: old.Session, Base: old.Seq}); why != "session" {
		t.Fatalf("second lease = %q", why)
	}
	// Another band never follows it.
	if _, _, why := l.apply(later, 2, 9, "x", sessionCommand{Action: "follow", Session: old.Session}); why != "restarted" {
		t.Fatalf("follow before carry-over = %q", why)
	}
	// Starting a session while naming the earlier one is not blocked.
	if _, _, why := l.apply(later, 1, 2, "b", sessionCommand{Action: "start", Session: old.Session, Target: &destination{View: "band"}}); why != "" {
		t.Fatalf("start = %q", why)
	}
	l.update(later, 1, 1, "a", sessionCommand{Action: "stop", Session: list[0].Session, Base: list[0].Seq})
	// Not a set position: dropped. No target: private until the next cue.
	list, _, why := l.apply(later, 1, 1, "a", sessionCommand{Action: "beat", Session: old.Session, Base: old.Seq, Return: &destination{View: "planner"}})
	if why != "" || len(list) != 2 {
		t.Fatalf("carry-over without a target: %q %+v", why, list)
	}
	r := list[0]
	if r.Session != old.Session || r.Return != nil || r.Target != nil || r.Resumed == 0 {
		t.Fatalf("carried over: %+v", r)
	}
	if _, _, why := l.apply(later, 2, 9, "x", sessionCommand{Action: "follow", Session: old.Session}); why != "session" {
		t.Fatalf("cross-band follow = %q", why)
	}
}

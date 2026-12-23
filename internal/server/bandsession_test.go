package server

import (
	"context"
	"testing"
	"time"
)

func TestBandSession(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	other, _ := st.CreateWorkspace(ctx, "Two")
	a := joined(t, ts, st, ws, "A")
	x := joined(t, ts, st, other, "X")
	b, v := newClient(t, ts.URL), newClient(t, ts.URL)
	inviteAs(t, a, a, b, "aanhang", "B")
	inviteAs(t, a, a, v, "invaller", "V")
	const path = "/api/live/sessions?client=tab"
	start := sessionCommand{Action: "start", Target: &destination{View: "planner", Month: "2026-12"}}
	want(t, b.do("GET", path, nil, nil), 403)
	want(t, b.do("POST", path, start, nil), 403)
	ch, closeStream := stream(t, v, "listener")
	defer closeStream()
	var list []sessionView
	want(t, a.do("POST", path, start, &list), 200)
	s := list[0]
	if s.Session == 0 || s.Target == nil || s.Target.Month != "2026-12" {
		t.Fatal(s)
	}
	ev, ok := next(t, ch, "session")
	if !ok || len(ev.Data) != 0 || liveFor("aanhang", ev) || liveFor("wacht", ev) {
		t.Fatal(ev)
	}
	read := path + "&session=" + itoa(s.Session)
	want(t, x.do("GET", read, nil, &list), 200)
	if len(list) != 0 {
		t.Fatal("cross-band session")
	}
	want(t, v.do("GET", path, nil, &list), 200)
	if len(list) != 1 || list[0].Target != nil {
		t.Fatal("summary exposed destination")
	}
	follow := sessionCommand{Action: "follow", Session: s.Session}
	list = nil
	want(t, v.do("POST", path, follow, &list), 200)
	if len(list[0].Followers) != 1 || list[0].Target == nil {
		t.Fatal(list)
	}
	beat := sessionCommand{Action: "beat", Base: s.Seq, Session: s.Session}
	want(t, a.do("POST", path+"2", beat, nil), 409)
	want(t, v.do("POST", path, beat, nil), 409)
	want(t, x.do("POST", path, follow, nil), 409)
	for _, d := range []destination{{View: "ik"}, {View: "overleg"}, {View: "/planner?password=..."}, {View: "planner", Night: "secret"}, {View: "song", ID: 999}, {View: "opnames", ID: 1}, {View: "planner", Month: "2026-13"}} {
		beat.Target = &d
		want(t, a.do("POST", path, beat, nil), 404)
	}
	var song struct{ ID int64 }
	want(t, a.do("POST", "/api/songs", map[string]any{"body": "Title: Havenlicht\n\n[Intro]\nG D\n"}, &song), 201)
	for _, d := range []destination{
		{View: "song", ID: song.ID, Panel: "editor"},
		{View: "song", ID: song.ID, Panel: "sources", Podium: true},
		{View: "song", ID: song.ID, Library: "#sList"},
		{View: "song", ID: song.ID, Library: "closed", Side: 1},
		{View: "song", ID: song.ID, PanelScroll: 50},
		{View: "song", ID: song.ID, Panel: "actions", PanelScroll: 10001},
		{View: "liedjes", Side: -1}, {View: "sessies", Scroll: 10001},
		{View: "planner", Part: "agenda"}, {View: "band", Panel: "actions"},
	} {
		beat.Target = &d
		want(t, a.do("POST", path, beat, nil), 404)
	}
	for _, d := range []destination{
		{View: "sessies", Scroll: 10000},
		{View: "song", ID: song.ID, Section: 0, Scroll: 234, Library: "open", Side: 4000, Panel: "actions", PanelScroll: 10000},
		{View: "song", ID: song.ID, Panel: "sources", Library: "closed"},
	} {
		beat.Target = &d
		list = nil
		want(t, a.do("POST", path, beat, &list), 200)
		beat.Base = list[0].Seq
		list = nil
		want(t, v.do("GET", read, nil, &list), 200)
		if list[0].Target == nil || *list[0].Target != d {
			t.Fatalf("read cue changed: got %+v, want %+v", list[0].Target, d)
		}
	}
	data := fakeMP3(5000)
	var rec recDoc
	want(t, a.do("POST", "/api/recordings", map[string]any{"name": "Private", "day": "2026-12-12", "part": "avond", "size": len(data), "type": "audio/mpeg"}, &rec), 201)
	code, _ := chunk(a, rec.ID, 0, data)
	want(t, code, 200)
	rp := "/api/recordings/" + itoa(rec.ID)
	want(t, a.do("POST", rp+"/complete", nil, nil), 200)
	beat.Target = &destination{View: "night", Night: "n2026-12-12_avond_0"}
	want(t, a.do("POST", path, beat, nil), 404)
	beat.Target = &destination{View: "recording", ID: rec.ID}
	want(t, a.do("POST", path, beat, nil), 404)
	share(t, a, rec.ID)
	want(t, a.do("POST", path, beat, &list), 200)
	beat.Base = list[0].Seq
	want(t, v.do("GET", read, nil, &list), 200)
	if list[0].Target.ID != rec.ID {
		t.Fatal("shared take")
	}
	if _, err := st.DB.Exec("UPDATE recordings SET visibility='private' WHERE id=?", rec.ID); err != nil {
		t.Fatal(err)
	}
	list = nil
	want(t, v.do("GET", read, nil, &list), 200)
	if len(list) != 1 || list[0].Target != nil {
		t.Fatal("withheld recording leaked")
	}
	var set struct{ ID, Rev int64 }
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Set", "items": []any{map[string]any{"break": true}}}, &set), 201)
	beat.Target = &destination{View: "set", ID: set.ID, Rev: set.Rev, Index: 1}
	want(t, a.do("POST", path, beat, nil), 404)
	beat.Target.Index = 0
	want(t, a.do("POST", path, beat, &list), 200)
	if list[0].Target == nil || *list[0].Target != *beat.Target {
		t.Fatal("lost set row")
	}
	beat.Base = list[0].Seq
	beat.Target.Rev++
	want(t, a.do("POST", path, beat, nil), 404)
	beat.Target = &destination{View: "slot", ID: set.ID, Rev: set.Rev, Index: 1}
	want(t, a.do("POST", path, beat, nil), 404)
	beat.Target.Index = 0
	want(t, a.do("POST", path, beat, &list), 200)
	beat.Target.Rev++
	want(t, a.do("POST", path, beat, nil), 404)
	beat.Base = list[0].Seq
	beat.Target = &destination{View: "planner"}
	list = nil
	want(t, a.do("POST", path, beat, &list), 200)
	if list[0].Return == nil || list[0].Return.ID != set.ID || list[0].Return.Rev != set.Rev {
		t.Fatal("lost set return")
	}
	list = nil
	want(t, v.do("GET", read, nil, &list), 200)
	if list[0].Return != nil || list[0].Review != 0 {
		t.Fatal("return shared with follower")
	}
	if _, err := st.UpdateSetlist(ctx, ws, set.ID, set.Rev, "Changed", []byte(`{"items":[{"break":true}]}`)); err != nil {
		t.Fatal(err)
	}
	list = nil
	want(t, a.do("GET", read, nil, &list), 200)
	if list[0].Return != nil || list[0].Review != set.ID {
		t.Fatal("stale return should offer review")
	}
	take := sessionCommand{Action: "take", Base: s.Seq, Session: s.Session, Target: &destination{View: "liedjes"}}
	want(t, v.do("POST", path, take, nil), 409)
	take.Base = list[0].Seq
	want(t, v.do("POST", path, take, &list), 200)
	if list[0].Session == s.Session || list[0].Leader != memberID(t, v) {
		t.Fatal("takeover identity")
	}
	want(t, a.do("POST", path, follow, nil), 409)
	want(t, a.do("POST", path, start, &list), 200)
	if len(list) != 2 {
		t.Fatal("parallel sessions")
	}
}
func TestBandSessionLease(t *testing.T) {
	var l bandSessions
	now := time.Now()
	list, _, _ := l.update(now, 1, 1, "a", sessionCommand{Action: "start", Target: &destination{View: "planner"}})
	s := list[0]
	beat := sessionCommand{Action: "beat", Base: s.Seq, Session: s.Session}
	list, changed, ok := l.update(now.Add(50*time.Second), 1, 1, "a", beat)
	if !ok || changed || list[0].Target.View != "planner" {
		t.Fatal("private detour")
	}
	if _, _, ok = l.update(now.Add(2*time.Minute), 1, 1, "a", beat); ok {
		t.Fatal("expired lease")
	}
}

func TestLiveSongImport(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "One")
	a := joined(t, ts, st, ws, "A")
	b := joined(t, ts, st, ws, "B")
	const path = "/api/songs"
	body := map[string]any{"body": "Title: Los zand\nArtist: Voorbeeld\n\n[Intro]\nC F Am G\n", "if_new": true}
	var chart struct{ ID int64 }
	want(t, a.do("POST", path, body, &chart), 201)
	var conflict struct{ Existing int64 }
	body["body"] = "Title: LOS   zand\nArtist: voorbeeld\n\n[Intro]\nD\n"
	want(t, b.do("POST", path, body, &conflict), 409)
	if conflict.Existing != chart.ID || chart.ID == 0 {
		t.Fatal("missing existing chart")
	}
	var list []sessionView
	lead := "/api/live/sessions?client=first"
	song := destination{View: "song", ID: chart.ID, Podium: true, Page: 2, Section: 7}
	want(t, a.do("POST", lead, sessionCommand{Action: "start", Target: &song}, &list), 200)
	s := list[0]
	if s.Target == nil || *s.Target != song {
		t.Fatal("stage state lost")
	}
	want(t, b.do("POST", lead, sessionCommand{Action: "take", Base: s.Seq, Session: s.Session, Target: &destination{View: "planner"}}, nil), 200)
	body["body"] = "Title: Een late inval\n\n[Intro]\nAm\n"
	want(t, a.do("POST", path, body, &chart), 201)
	song.ID = chart.ID
	want(t, a.do("POST", lead, sessionCommand{Action: "beat", Session: s.Session, Base: s.Seq, Target: &song}, nil), 409)
	var charts []struct{ ID int64 }
	want(t, a.do("GET", path, nil, &charts), 200)
	if len(charts) != 2 {
		t.Fatal("duplicate or lost chart", charts)
	}
	delete(body, "if_new")
	want(t, b.do("POST", path, body, nil), 201)
}

// Chunks: a follower's screen reaches only the leader's tab, and a Podium cue
// carries only the shared break form.
func TestBandSessionChunks(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	a := joined(t, ts, st, ws, "A")
	v := newClient(t, ts.URL)
	inviteAs(t, a, a, v, "invaller", "V")
	var song struct{ ID int64 }
	want(t, a.do("POST", "/api/songs", map[string]any{"body": "Title: Havenlicht\n\n[Intro]\nG D\n"}, &song), 201)
	const path = "/api/live/sessions?client=tab"
	cue := destination{View: "song", ID: song.ID, Podium: true, Chunks: "0-9,8-17,17-30", Chunk: 1}
	var list []sessionView
	want(t, a.do("POST", path, sessionCommand{Action: "start", Target: &cue}, &list), 200)
	s := list[0]
	if s.Target == nil || *s.Target != cue {
		t.Fatalf("chunk cue: %+v", s.Target)
	}
	follow := sessionCommand{Action: "follow", Session: s.Session, Screen: &sessionScreen{Member: 999, W: 390, H: 707, K: 1, M: 18, CW: 0.6, D: 1}}
	want(t, v.do("POST", path, follow, &list), 200)
	if len(list[0].Screens) != 0 {
		t.Fatal("screens shown to a follower")
	}
	read := path + "&session=" + itoa(s.Session)
	want(t, a.do("GET", read, nil, &list), 200)
	if len(list[0].Screens) != 1 || list[0].Screens[0].W != 390 || list[0].Screens[0].Member != memberID(t, v) {
		t.Fatalf("leader screens: %+v", list[0].Screens)
	}
	// Same member, two devices: both ranges matter, including a device
	// reading ahead locally. Only the leading tab sees either range.
	follow.Screen.Seq, follow.Screen.Visible = s.Seq, "0-9"
	want(t, v.do("POST", path, follow, nil), 200)
	follow.Screen.Visible = "8-10,12-17"
	want(t, v.do("POST", "/api/live/sessions?client=other", follow, nil), 200)
	list = nil
	want(t, a.do("GET", read, nil, &list), 200)
	if len(list[0].Screens) != 2 || len(list[0].Followers) != 1 || list[0].Screens[0].Visible == list[0].Screens[1].Visible || list[0].Seq != s.Seq {
		t.Fatalf("both devices, no cue change: %+v", list[0])
	}
	for _, tab := range []*client{a, v} {
		list = nil
		want(t, tab.do("GET", "/api/live/sessions?client=other&session="+itoa(s.Session), nil, &list), 200)
		if len(list[0].Screens) != 0 {
			t.Fatal("another tab sees the ranges")
		}
	}
	want(t, v.do("POST", "/api/live/sessions?client=other", sessionCommand{Action: "leave", Session: s.Session}, nil), 200)
	for _, bad := range []string{"-1-2", "0-31", "2-2", "0-4,2-6", "3-6,1-2", "a-9", "0-5,+7-9"} {
		follow.Screen.Visible = bad
		want(t, v.do("POST", path, follow, nil), 200)
		list = nil
		want(t, a.do("GET", read, nil, &list), 200)
		if got := list[0].Screens; len(got) != 1 || got[0].Seq != 0 || got[0].Visible != "" {
			t.Fatalf("invalid range %q: %+v", bad, got)
		}
	}
	follow.Screen.Visible = "0-9"
	want(t, v.do("POST", path, follow, nil), 200)
	cue.Chunk = 2
	list = nil
	want(t, a.do("POST", path, sessionCommand{Action: "beat", Session: s.Session, Base: s.Seq, Target: &cue}, &list), 200)
	if list[0].Screens[0].Visible != "" {
		t.Fatal("old frame survived a turn")
	}
	want(t, v.do("POST", path, follow, nil), 200)
	list = nil
	want(t, a.do("GET", read, nil, &list), 200)
	if list[0].Screens[0].Seq != 0 {
		t.Fatal("late old frame restored")
	}
	// A nonsense screen is dropped, the follower stays.
	follow.Screen = &sessionScreen{W: 5, H: 99999, K: 9, CW: 3, D: 0}
	want(t, v.do("POST", path, follow, nil), 200)
	list = nil
	want(t, a.do("GET", read, nil, &list), 200)
	if len(list[0].Screens) != 0 || len(list[0].Followers) != 1 {
		t.Fatalf("invalid screen kept: %+v", list[0])
	}
	beat := sessionCommand{Action: "beat", Base: list[0].Seq, Session: s.Session}
	for _, bad := range []destination{
		{View: "song", ID: song.ID, Podium: true, Chunks: "0-9,20-30"},
		{View: "song", ID: song.ID, Podium: true, Chunks: "9-3"},
		{View: "song", ID: song.ID, Podium: true, Chunks: "0-9;x"},
		{View: "song", ID: song.ID, Podium: true, Chunk: 3},
		{View: "song", ID: song.ID, Chunks: "0-9"},
		{View: "song", ID: song.ID, Podium: true, Chunks: "0-9", Chunk: -1},
	} {
		beat.Target = &bad
		want(t, a.do("POST", path, beat, nil), 404)
	}
}

func TestDrawingCue(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ws, _ := st.CreateWorkspace(context.Background(), "Harbour")
	a := joined(t, ts, st, ws, "A")
	b := newClient(t, ts.URL)
	inviteAs(t, a, a, b, "invaller", "B")
	var song struct{ ID int64 }
	want(t, a.do("POST", "/api/songs", map[string]any{"body": "Title: Berken\n\n[Intro]\nG D\n"}, &song), 201)
	var sessions []sessionView
	const ep = "/api/live/sessions?client=sheet"
	want(t, a.do("POST", ep, sessionCommand{Action: "start", Target: &destination{View: "song", ID: song.ID}}, &sessions), 200)
	s := sessions[0]
	want(t, b.do("POST", ep, sessionCommand{Action: "follow", Session: s.Session, Screen: &sessionScreen{W: 390, H: 740, K: 1, M: 12, CW: .6, D: 1, Seq: s.Seq, Visible: "0-2"}}, nil), 200)
	want(t, a.do("GET", ep+"&session="+itoa(s.Session), nil, &sessions), 200)
	if len(sessions[0].Screens) != 1 || sessions[0].Screens[0].Visible != "0-2" {
		t.Fatalf("sheet visibility: %+v", sessions)
	}
	type obj = map[string]any
	point := obj{"kind": "ink-look", "seq": s.Seq, "session": s.Session, "song": song.ID, "unit": 0, "other": "not relayed"}
	body := obj{"data": point}
	const path = "/api/live?client=sheet"
	want(t, b.do("POST", path, body, nil), 409)
	want(t, a.do("POST", "/api/live?client=another", body, nil), 409)
	point["unit"] = -1
	want(t, a.do("POST", path, body, nil), 400)
	point["unit"] = 0
	point["seq"] = s.Seq + 1
	want(t, a.do("POST", path, body, nil), 409)
	point["seq"] = s.Seq
	point["song"] = song.ID + 1
	want(t, a.do("POST", path, body, nil), 409)
	point["song"] = song.ID
	want(t, a.do("POST", path, body, nil), 204)
}

// Overslaan on Podium skips a song for tonight only (E90, S43): the cue carries
// the skipped entries; only ascending indices inside the set pass.
func TestSessionSkipList(t *testing.T) {
	for s, ok := range map[string]bool{"": true, "1": true, "1,4": true, "4,1": false, "1,1": false, "-1": false, "+1": false, "9": false, "a": false, "1,": false} {
		if got := validSkip(s, 5); got != ok {
			t.Errorf("validSkip(%q, 5) = %v, want %v", s, got, ok)
		}
	}
}

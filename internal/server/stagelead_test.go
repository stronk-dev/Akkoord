package server

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"
)

func TestSetLeadership(t *testing.T) {
	s := &server{hub: newHub()}
	k := stageKey{7, 9}
	now := time.Now()
	step := func(who int64, client, action string, base int64, good bool) stageCue {
		c, ok := s.lead(k, 3, who, client, stageAction{Action: action, Rev: 3, Base: base}, now)
		if ok != good {
			t.Fatalf("%s by %d: %+v ok=%v", action, who, c, ok)
		}
		return c
	}
	first := step(1, "a", "lead", 0, true)
	advanced, ok := s.lead(k, 3, 1, "a", stageAction{Action: "beat", Base: first.Seq, Rev: 3, stagePoint: stagePoint{Page: 1}}, now)
	if !ok || first.Session == 0 || advanced.Session != first.Session || advanced.Seq <= first.Seq || s.leading(k.band, now)[0].Session != first.Session {
		t.Fatal("cue changed the live session", first, advanced)
	}
	first = advanced
	step(1, "second-device", "beat", first.Seq, false)
	step(2, "b", "lead", 0, false)
	other, ok := s.lead(stageKey{8, k.set}, 3, 5, "other", stageAction{Action: "lead", Rev: 3}, now)
	if !ok || other.Leader != 5 || step(1, "a", "", 0, true).Leader != 1 {
		t.Fatal("bands must have independent sessions")
	}
	if v, ok := s.lead(stageKey{8, k.set}, 4, 5, "other", stageAction{Action: "beat", Rev: 3, Base: other.Seq}, now); ok || v.Leader != 0 {
		t.Fatal("old position survived a setlist revision")
	}
	step(2, "b", "take", 0, false)
	next := step(2, "b", "take", first.Seq, true)
	if next.Session == first.Session {
		t.Fatal("takeover reused the session")
	}
	step(1, "a", "stop", first.Seq, false)
	now = now.Add(50 * time.Second)
	step(2, "b", "beat", next.Seq, true)
	now = now.Add(59 * time.Second)
	if step(1, "a", "", 0, true).Leader != 2 {
		t.Fatal("heartbeat did not extend lease")
	}
	now = now.Add(time.Second)
	if step(1, "a", "", 0, true).Leader != 0 {
		t.Fatal("expired leader")
	}
	step(2, "b", "beat", next.Seq, false)
	end := step(1, "a", "lead", 0, true)
	if step(1, "a", "stop", end.Seq, true).Leader != 0 {
		t.Fatal("stop")
	}
}
func TestStageAudience(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "One")
	two, _ := st.CreateWorkspace(context.Background(), "Two")
	a := joined(t, ts, st, ws, "A")
	x := joined(t, ts, st, two, "X")
	b, v := newClient(t, ts.URL), newClient(t, ts.URL)
	inviteAs(t, a, a, b, "aanhang", "B")
	inviteAs(t, a, a, v, "invaller", "V")
	var list struct{ ID, Rev int64 }
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Private title", "items": []any{map[string]any{"break": true, "note": "Private interlude"}}}, &list), 201)
	route := "/api/live/set/" + itoa(list.ID) + "?client=page"
	payload := map[string]any{"action": "lead", "rev": list.Rev, "index": 0, "page": 0, "section": 0}
	for _, method := range []string{"GET", "POST"} {
		var body any
		if method == "POST" {
			body = payload
		}
		want(t, b.do(method, route, body, nil), 403)
		want(t, x.do(method, route, body, nil), 404)
	}
	ch, closeStream := stream(t, a, "watch")
	defer closeStream()
	var cue stageCue
	want(t, v.do("POST", route, payload, &cue), 200)
	if cue.Leader != memberID(t, v) {
		t.Fatal(cue)
	}
	ev, ok := next(t, ch, "stage")
	if !ok || liveFor("aanhang", ev) || liveFor("wacht", ev) || ev.By != "" || strings.Contains(string(ev.Data), "Private") {
		t.Fatal("wrong audience or payload", ev)
	}
	var fields map[string]int64
	if json.Unmarshal(ev.Data, &fields) != nil || len(fields) != 8 || fields["session"] == 0 || fields["set"] != list.ID || fields["seq"] != cue.Seq {
		t.Fatalf("expected numeric positions only: %s", ev.Data)
	}
	want(t, a.do("GET", route, nil, &cue), 200)
	want(t, a.do("POST", route, payload, nil), 409)
	payload["action"] = "take"
	payload["base"] = cue.Seq
	want(t, a.do("POST", route, payload, &cue), 200)
	payload["index"] = 10
	want(t, a.do("POST", route, payload, nil), 400)
}

func TestLeadingListsOnlyThisBandsLiveLeads(t *testing.T) {
	s := &server{hub: newHub()}
	now := time.Now()
	s.lead(stageKey{7, 9}, 3, 1, "a", stageAction{Action: "lead", Rev: 3}, now)
	s.lead(stageKey{8, 4}, 2, 5, "b", stageAction{Action: "lead", Rev: 2}, now)
	got := s.leading(7, now)
	if len(got) != 1 || got[0].Set != 9 || got[0].Leader != 1 || got[0].Index != 0 {
		t.Fatalf("band 7: %+v", got)
	}
	if len(s.leading(7, now.Add(2*time.Minute))) != 0 {
		t.Fatal("an expired lease is still listed")
	}
}

package server

import (
	"strings"
	"testing"
)

func TestWatchPlan(t *testing.T) {
	f := broadcastSetup(t)
	id := itoa(f.event)
	poster := "/kijken/agenda/" + id
	path := "/api" + poster + "/status"
	want(t, f.guest.do("GET", path, nil, nil), 404)
	want(t, f.host.do("PUT", "/api/band/page", map[string]any{"region": "utrecht", "public": map[string]bool{"on": true, "gigs": true}}, nil), 200)
	want(t, f.host.do("PUT", "/api/scene/events/"+id, map[string]any{"visibility": "hub", "kind": "jam", "region": "utrecht", "address": "Kerkstraat 12", "blurb": "Open podium", "instruments": map[string]int{"gitaar": 2}, "public": true}, nil), 200)
	want(t, f.guest.do("GET", path, nil, nil), 404)
	want(t, f.host.do("PUT", "/api/live/events/"+id, map[string]any{"enabled": true, "audience": "public"}, nil), 200)
	code, body, _ := pubGet(t, f.ts.URL+poster, nil)
	if code != 200 || !strings.Contains(body, "data-countdown") || strings.Contains(body, "Kerkstraat") || strings.Contains(body, "fwjwt") || strings.Contains(body, "data-follow ") {
		t.Fatalf("public poster: %d %v", code, body)
	}
	f.exec("INSERT INTO person_blocks(account_id,blocked_account,created_at) VALUES(?,?,unixepoch())", account(f.host), account(f.visitor))
	want(t, f.visitor.do("GET", path, nil, nil), 404)
	want(t, f.guest.do("GET", path, nil, nil), 200)
	f.exec("UPDATE live_settings SET audience='band' WHERE event_id=?", f.event)
	want(t, f.guest.do("GET", path, nil, nil), 404)
}
func TestWatchPlanReplay(t *testing.T) {
	f, p, key := publicJam(t)
	path := "/api/kijken/agenda/" + itoa(f.event) + "/status"
	var state struct{ Path string }
	want(t, f.guest.do("GET", path, nil, &state), 200)
	if state.Path != "/kijken/"+key {
		t.Fatal("missing performance")
	}
	var detail map[string]any
	want(t, f.member.do("GET", p.path(), nil, &detail), 200)
	if detail["follow"] != nil {
		t.Fatal("band member offered follow")
	}
	want(t, f.host.do("POST", p.path()+"/stop", nil, nil), 200)
	f.s.fwTick(t.Context())
	want(t, f.visitor.do("GET", p.path(), nil, &detail), 200)
	if detail["watch"] != state.Path || detail["until"] == nil || detail["follow"] == nil {
		t.Fatalf("missing replay metadata: %+v", detail)
	}
	f.exec("UPDATE live_streams SET replay_until=1 WHERE id=?", p.ID)
	want(t, f.guest.do("GET", path, nil, nil), 404)
}

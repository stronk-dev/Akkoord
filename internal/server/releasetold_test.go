package server

import "testing"

func TestReleaseTold(t *testing.T) {
	f := newReleaseFixture(t)
	for _, c := range []*client{f.fan, f.other, f.banned, f.personal, f.c} {
		want(t, c.do("PUT", "/api/scene/follow/"+itoa(f.ws), map[string]bool{"on": true}, nil), 200)
	}
	code, x := f.release(map[string]any{"recording": f.take, "audience": "aanhang"})
	want(t, code, 201)
	if x["told_count"] != float64(1) || x["told_at"] == nil {
		t.Fatalf("immediate confirmation: %v", x)
	}
	id := relID(x)
	view := "/api/releases/" + id
	for _, aud := range []string{"scene", "scene"} {
		var edit map[string]any
		want(t, f.a.do("PUT", "/api/band/releases/"+id, map[string]any{"audience": aud}, &edit), 200)
		if edit["told_count"] != float64(2) {
			t.Fatalf("wider audience only counted once: %v", edit)
		}
	}
	for _, c := range []*client{f.fan, f.other} {
		var listener map[string]any
		want(t, c.do("GET", view, nil, &listener), 200)
		if listener["told_count"] != nil || listener["told_at"] != nil || listener["listeners"] != nil {
			t.Fatalf("listener sees counts: %v", listener)
		}
	}
	var status map[string]any
	want(t, f.b.do("GET", view, nil, &status), 200)
	if status["told_count"] != float64(2) || status["told_at"] != x["told_at"] {
		t.Fatalf("status: %v", status)
	}
	want(t, f.b.do("PUT", "/api/band/releases/"+id, map[string]string{"audience": "aanhang"}, nil), 200)
	if len(followNotices(t, f.other)) != 0 {
		t.Fatal("notice disclosed a release outside the current audience")
	}
	// A new release adds to a daily bell entry rather than creating a second
	// one. That still counts as a successful notification for this release.
	want(t, f.b.do("PUT", "/api/band/releases/"+id, map[string]string{"state": "withdrawn"}, nil), 200)
	code, y := f.release(map[string]any{"recording": f.take, "audience": "aanhang", "include_followers": true})
	want(t, code, 201)
	if y["told_count"] != float64(2) {
		t.Fatal(y)
	}
}

func TestReleaseToldNobody(t *testing.T) {
	f := newReleaseFixture(t)
	want(t, f.fan.do("PUT", "/api/scene/follow/"+itoa(f.ws), map[string]bool{"on": false}, nil), 200)
	code, x := f.release(map[string]any{"recording": f.take, "audience": "aanhang"})
	want(t, code, 201)
	if x["told_count"] != float64(0) || x["told_at"] == nil {
		t.Fatalf("no followers is different from an unknown count: %v", x)
	}
}

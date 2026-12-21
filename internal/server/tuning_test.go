package server

import (
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestRecordingTuning(t *testing.T) {
	f := newTakeFixture(t)
	url := f.path + "/tuning"
	var now store.Tuning
	want(t, f.b.do("GET", url, nil, nil), 404)
	want(t, f.c.do("GET", url, nil, &now), 200)
	if !now.Writable || now.Cents != 0 || now.Rev != 0 {
		t.Fatal(now)
	}
	body := func(rev int64, cents int) map[string]any {
		return map[string]any{"rev": rev, "audio_rev": now.AudioRev, "cents": cents}
	}
	want(t, f.c.do("PUT", url, body(0, -27), &now), 200)
	if now.Cents != -27 || now.Rev != 1 || now.Author == "" || now.Updated <= 0 {
		t.Fatal(now)
	}
	want(t, f.a.do("PUT", url, body(0, 40), &now), 409)
	if now.Cents != -27 || now.Rev != 1 {
		t.Fatal("stale edit replaced correction", now)
	}
	want(t, f.a.do("PUT", url, body(1, 1201), nil), 400)
	want(t, f.a.do("PUT", url, body(1, -1201), nil), 400)
	// A semitone and 30 cents low, and an octave: one stored total each.
	want(t, f.a.do("PUT", url, body(1, -130), &now), 200)
	if now.Cents != -130 || now.Rev != 2 {
		t.Fatal(now)
	}
	want(t, f.a.do("PUT", url, body(2, 1200), &now), 200)
	want(t, f.a.do("PUT", url, body(3, -27), &now), 200)
	if now.Cents != -27 || now.Rev != 4 {
		t.Fatal(now)
	}
	wrong := body(4, -30)
	wrong["audio_rev"] = now.AudioRev + 1
	want(t, f.a.do("PUT", url, wrong, &now), 409)
	want(t, f.a.do("PUT", f.path+"/helpers", map[string]any{"members": []int64{}}, nil), 200)
	want(t, f.c.do("PUT", url, body(4, 0), nil), 404)
	want(t, f.a.do("POST", f.path+"/share", map[string]bool{"band": true}, nil), 200)
	want(t, f.b.do("GET", url, nil, &now), 200)
	if now.Writable || now.Cents != -27 {
		t.Fatal(now)
	}
	want(t, f.b.do("PUT", url, body(4, 0), nil), 403)
	want(t, f.a.do("PUT", url, body(4, 0), &now), 200)
	if now.Cents != 0 || now.Rev != 5 {
		t.Fatal(now)
	}
}

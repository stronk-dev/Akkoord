package server

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestPracticeTakes(t *testing.T) {
	f := newTakeFixture(t)
	f.chapter(2)["song"] = f.song
	f.save(t)
	url := "/api/songs/" + itoa(f.song) + "/tracks?practice=1"
	get := func(c *client, count int) []store.PracticeTake {
		t.Helper()
		var result struct{ Takes []store.PracticeTake }
		want(t, c.do("GET", url, nil, &result), 200)
		if len(result.Takes) != count {
			t.Fatalf("want %d takes got %+v", count, result.Takes)
		}
		return result.Takes
	}
	owned := get(f.a, 2)
	if owned[0].Kind != "session" || !owned[0].Private || owned[0].Helping || owned[0].Reference || owned[0].Good || len(owned[0].Skips) != 1 || len(owned[1].Skips) != 0 {
		t.Fatal(owned)
	}
	if !get(f.c, 2)[0].Helping {
		t.Fatal("missing explicit helper context")
	}
	get(f.b, 0)
	want(t, f.a.do("PUT", f.path+"/helpers", map[string]any{"members": []int64{}}, nil), 200)
	get(f.c, 0)
	f.publish(t)
	rendered := get(f.b, 1)[0]
	if rendered.Kind != "take" || rendered.Recording == f.src.ID || rendered.Start != 0 || rendered.Private || rendered.End < 0.7 {
		t.Fatal(rendered)
	}
	var raw json.RawMessage
	want(t, f.b.do("GET", url, nil, &raw), 200)
	for _, s := range []string{"source", "Geheim", "Repetitie", f.src.Chapters[1].ID, "judge_origin", "take_key", "votes"} {
		if strings.Contains(string(raw), s) {
			t.Fatalf("private information %q in %s", s, raw)
		}
	}
	for _, suffix := range []string{"", "/audio", "/parts", "/audio?v=part:no-bass"} {
		want(t, f.b.do("GET", f.path+suffix, nil, nil), 404)
	}
	want(t, f.a.do("POST", f.path+"/share", map[string]bool{"band": true}, nil), 200)
	q := readJudge(t, f.b, 2)
	var key string
	for _, v := range q.Takes {
		if v.Chapter == owned[0].Chapter {
			key = v.Key
		}
	}
	want(t, f.b.do("PUT", judgeURL, map[string]any{"key": key, "rating": 1, "rev": 0}, nil), 200)
	want(t, f.a.do("PUT", "/api/recordings/refs", map[string]any{"song": f.song, "recording": f.src.ID, "chapter": owned[0].Chapter}, nil), 200)
	for _, v := range get(f.b, 3) {
		if v.Good != (v.Chapter == owned[0].Chapter) || v.Reference != v.Good {
			t.Fatalf("wrong chapter %+v", v)
		}
	}
	for _, v := range get(f.a, 3) {
		if v.Good {
			t.Fatalf("another member's rating %+v", v)
		}
	}
	want(t, f.b.do("PUT", judgeURL, map[string]any{"key": key, "rating": 2, "rev": 1}, nil), 200)
	for _, v := range get(f.b, 3) {
		if v.Good {
			t.Fatalf("outdated rating %+v", v)
		}
	}
	// The band reference keeps its recording in the song's lists. The
	// separate rendered take on the same archived night is shelved.
	archive := func(on bool) {
		want(t, f.a.do("PUT", "/api/recordings/archive", map[string]any{"night": "n2026-12-12__0", "archived": on}, nil), 200)
	}
	archive(true)
	for _, v := range get(f.b, 2) {
		if v.Recording != f.src.ID || v.Kind != "session" {
			t.Fatalf("shelved take leaked %+v", v)
		}
	}
	archive(false)
	want(t, f.a.do("POST", f.path+"/share", map[string]bool{"band": false}, nil), 200)
	get(f.b, 1)
}

package server

import (
	"strings"
	"testing"
)

// A take is named by its song (live) with the chapter's own title as its
// subtitle; an unlinked chapter by its own title. Never "Een: Een".
func TestTakeNaming(t *testing.T) {
	f := newTakeFixture(t)
	a, b := f.a, f.b
	f.chapter(0)["title"] = "warmup"
	f.chapter(2)["title"], f.chapter(2)["omit"] = "Superstition", false
	f.save(t)
	f.publish(t)
	pubs := f.takes(t)
	warm, sup := pubs[f.src.Chapters[0].ID].Take, pubs[f.src.Chapters[2].ID].Take
	type tv struct {
		Name, Subtitle string
		Song           int64
		SongTitle      string `json:"song_title"`
	}
	get := func(id int64) tv {
		var v tv
		if code := b.do("GET", "/api/recordings/"+itoa(id), nil, &v); code != 200 {
			t.Fatalf("get take = %d", code)
		}
		return v
	}
	if v := get(warm); v.Name != "Een" || v.Subtitle != "warmup" || v.Song != f.song || v.SongTitle != "Een" {
		t.Fatalf("mapped take %+v", v)
	}
	if v := get(sup); v.Name != "Superstition" || v.Subtitle != "" || v.Song != 0 {
		t.Fatalf("unmapped take %+v", v)
	}
	// The list and search say the same; search carries the context pills.
	var list []tv
	b.do("GET", "/api/recordings", nil, &list)
	n := 0
	for _, r := range list {
		if r.Name == "Een" && r.Subtitle == "warmup" {
			n++
		}
	}
	if n != 1 {
		t.Fatalf("list %+v", list)
	}
	_, body := searchFor(t, b, "warmup")
	if !strings.Contains(body, `"title":"Een"`) || !strings.Contains(body, `"subtitle":"warmup"`) || !strings.Contains(body, `"song_title":"Een"`) {
		t.Fatalf("search %s", body)
	}
	if strings.Contains(body, "Repetitie") && strings.Contains(body, `"source`) {
		t.Fatalf("search names the source: %s", body)
	}
	// A rename of the song renames the take.
	var s struct{ Rev int64 }
	a.do("GET", "/api/songs/"+itoa(f.song), nil, &s)
	if code := a.do("PUT", "/api/songs/"+itoa(f.song), map[string]any{"body": "Title: Eén keer\n\n[Intro]\nC\n", "base": s.Rev}, nil); code != 200 {
		t.Fatalf("rename = %d", code)
	}
	if v := get(warm); v.Name != "Eén keer" || v.Subtitle != "warmup" {
		t.Fatalf("after rename %+v", v)
	}
	// Older data: a chapter titled like its song has no subtitle.
	f.chapter(0)["title"] = "Eén keer"
	f.save(t)
	f.publish(t)
	if v := get(warm); v.Name != "Eén keer" || v.Subtitle != "" {
		t.Fatalf("title equal to the song %+v", v)
	}
}

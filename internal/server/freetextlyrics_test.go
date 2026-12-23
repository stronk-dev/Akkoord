package server

import (
	"context"
	"testing"
)

type lyricObj = map[string]any

// S89 (AGENTS rule 1): the band bio and a take's name are free text that
// reaches the public band page and releases, so saving either refuses a
// line of any of the band's songs, as posts and captions do.
func TestBioRefusesLyrics(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Adel")
	want(t, a.do("POST", "/api/songs", lyricObj{"body": "Title: Nacht\n\n[Couplet]\nAm      F       C\n" + lyricLine + "\n"}, nil), 201)
	var refused map[string]any
	if code := a.do("PATCH", "/api/band", lyricObj{"bio": "Wij zingen: " + lyricLine}, &refused); code != 400 || refused["lyrics"] != true {
		t.Fatalf("a bio with a song line: %d %v", code, refused)
	}
	want(t, a.do("PATCH", "/api/band", lyricObj{"bio": "Een folkband uit de polder."}, nil), 200)
	var page struct {
		Rev  int64 `json:"profile_rev"`
		Band struct{ Bio string }
	}
	want(t, a.do("GET", "/api/band/page", nil, &page), 200)
	if page.Band.Bio != "Een folkband uit de polder." {
		t.Fatalf("bio = %q", page.Band.Bio)
	}
	refused = nil
	if code := a.do("PUT", "/api/band/page", lyricObj{"profile_rev": page.Rev, "bio": lyricLine}, &refused); code != 400 || refused["lyrics"] != true {
		t.Fatalf("the band page's bio with a song line: %d %v", code, refused)
	}
	want(t, a.do("GET", "/api/band/page", nil, &page), 200)
	if page.Band.Bio != "Een folkband uit de polder." {
		t.Fatalf("a refused bio was saved: %q", page.Band.Bio)
	}
}

func TestTakeNameRefusesLyrics(t *testing.T) {
	f := newTakeFixture(t)
	want(t, f.a.do("POST", "/api/songs", lyricObj{"body": "Title: Nacht\n\n[Couplet]\nAm      F       C\n" + lyricLine + "\n"}, nil), 201)
	var made map[string]any
	if code := f.a.do("POST", "/api/recordings", lyricObj{"name": lyricLine, "day": "2026-12-12", "size": 1000}, &made); code != 400 || made["lyrics"] != true {
		t.Fatalf("a new recording named with a song line: %d %v", code, made)
	}
	put := func() (int, map[string]any) {
		f.edit["rev"] = f.src.Rev
		for i, c := range f.edit["chapters"].([]any) {
			c.(map[string]any)["id"] = f.src.Chapters[i].ID
		}
		var out map[string]any
		return f.a.do("PUT", f.path, f.edit, &out), out
	}
	f.edit["name"] = lyricLine
	if code, out := put(); code != 400 || out["lyrics"] != true {
		t.Fatalf("a recording named with a song line: %d %v", code, out)
	}
	f.edit["name"] = "Repetitie"
	f.chapter(1)["title"] = lyricLine
	if code, out := put(); code != 400 || out["lyrics"] != true {
		t.Fatalf("a chapter (a take's name) with a song line: %d %v", code, out)
	}
	f.chapter(1)["title"] = "Geheim"
	f.edit["name"] = "Repetitie dinsdag"
	f.save(t)
	if f.src.Name != "Repetitie dinsdag" {
		t.Fatalf("an ordinary rename: %q", f.src.Name)
	}
}

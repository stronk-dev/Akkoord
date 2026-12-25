package server

import (
	"context"
	"strings"
	"testing"
)

// W80: the band's keys cue stays in the song text; a player's own patch is
// theirs alone, kept apart from the song and its revisions.
func TestOwnSoundsArePersonal(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws1, _ := st.CreateWorkspace(ctx, "One")
	ws2, _ := st.CreateWorkspace(ctx, "Two")
	keys := joined(t, ts, st, ws1, "Noor")
	other := joined(t, ts, st, ws1, "Bas")
	x := joined(t, ts, st, ws2, "X")
	body := "Title: Z\nKey: E\n[Refrein]\n> Toetsen: Orgel\nE\nla\n"
	var d songDoc
	keys.do("POST", "/api/songs", map[string]string{"body": body}, &d)
	path := "/api/songs/" + itoa(d.ID) + "/mysound"

	var got struct{ Song int64; Cue, Patch string }
	if code := keys.do("PUT", path, map[string]any{"cue": " Orgel ", "patch": "A12"}, &got); code != 200 || got.Cue != "orgel" || got.Patch != "A12" {
		t.Fatalf("put = %d %+v", code, got)
	}
	if code := keys.do("PUT", path, map[string]any{"cue": "", "patch": "A12"}, nil); code != 400 {
		t.Fatalf("empty cue = %d", code)
	}
	if code := keys.do("PUT", path, map[string]any{"cue": "orgel", "patch": strings.Repeat("x", 41)}, nil); code != 400 {
		t.Fatalf("long patch = %d", code)
	}
	if code := x.do("PUT", path, map[string]any{"cue": "orgel", "patch": "B1"}, nil); code != 404 {
		t.Fatalf("other band = %d", code)
	}
	var mine, theirs []struct{ Song int64; Cue, Patch string }
	keys.do("GET", "/api/mysounds", nil, &mine)
	other.do("GET", "/api/mysounds", nil, &theirs)
	if len(mine) != 1 || mine[0].Song != d.ID || mine[0].Patch != "A12" || len(theirs) != 0 {
		t.Fatalf("mine %+v, a bandmate's %+v", mine, theirs)
	}
	// The song and its revisions never carry it.
	var revs int
	st.DB.QueryRow(`SELECT count(*) FROM revisions WHERE song_id = ? AND body LIKE '%A12%'`, d.ID).Scan(&revs)
	var doc songDoc
	keys.do("GET", "/api/songs/"+itoa(d.ID), nil, &doc)
	if revs != 0 || strings.Contains(doc.Body, "A12") {
		t.Fatalf("the patch reached the song (%d revisions)", revs)
	}
	// An empty patch removes it.
	keys.do("PUT", path, map[string]any{"cue": "orgel", "patch": ""}, nil)
	keys.do("GET", "/api/mysounds", nil, &mine)
	if len(mine) != 0 {
		t.Fatalf("after clearing: %+v", mine)
	}
}

// M68: one own sound per cue word for all of a member's songs, a song's own
// value overriding it there; every instrument's word, not only the keys'.
func TestOwnSoundPerWord(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws1, _ := st.CreateWorkspace(ctx, "One")
	ws2, _ := st.CreateWorkspace(ctx, "Two")
	noor := joined(t, ts, st, ws1, "Noor")
	bandmate := joined(t, ts, st, ws1, "Bas")
	x := joined(t, ts, st, ws2, "X")
	var a, b songDoc
	noor.do("POST", "/api/songs", map[string]string{"body": "Title: A\n[Refrein]\n> Toetsen: Orgel\nla\n"}, &a)
	noor.do("POST", "/api/songs", map[string]string{"body": "Title: B\n[Refrein]\n> Gitaar: clean\n> Toetsen: orgel\nla\n"}, &b)
	type sound struct {
		Song       int64
		Cue, Patch string
	}
	list := func(c *client) (out []sound) { c.do("GET", "/api/mysounds", nil, &out); return }
	// A per-song value first, then the word for all songs from that same song: the song's own value goes.
	noor.do("PUT", "/api/songs/"+itoa(a.ID)+"/mysound", map[string]any{"cue": "orgel", "patch": "B7"}, nil)
	var got sound
	if code := noor.do("PUT", "/api/songs/"+itoa(a.ID)+"/mysound", map[string]any{"cue": "Orgel", "patch": "A12 Hammond", "all": true}, &got); code != 200 || got.Song != 0 || got.Cue != "orgel" {
		t.Fatalf("all = %d %+v", code, got)
	}
	if l := list(noor); len(l) != 1 || l[0].Song != 0 || l[0].Patch != "A12 Hammond" {
		t.Fatalf("after all: %+v", l)
	}
	// Song B overrides it for itself only; the guitar word is kept too.
	noor.do("PUT", "/api/songs/"+itoa(b.ID)+"/mysound", map[string]any{"cue": "orgel", "patch": "C3"}, nil)
	noor.do("PUT", "/api/songs/"+itoa(b.ID)+"/mysound", map[string]any{"cue": "clean", "patch": "preset 3", "all": true}, nil)
	l := list(noor)
	if len(l) != 3 || l[0].Song != 0 || l[1].Song != 0 || l[2].Song != b.ID || l[2].Patch != "C3" {
		t.Fatalf("override: %+v", l)
	}
	if len(list(bandmate)) != 0 || len(list(x)) != 0 {
		t.Fatal("someone else reads Noor's sounds")
	}
	if code := x.do("PUT", "/api/songs/"+itoa(a.ID)+"/mysound", map[string]any{"cue": "orgel", "patch": "Z", "all": true}, nil); code != 404 {
		t.Fatalf("another band's song = %d", code)
	}
	// An empty patch for all removes the word's sound; the song's own stays.
	noor.do("PUT", "/api/songs/"+itoa(a.ID)+"/mysound", map[string]any{"cue": "orgel", "patch": "", "all": true}, nil)
	if l := list(noor); len(l) != 2 || l[1].Song != b.ID {
		t.Fatalf("after clearing the word: %+v", l)
	}
	var n int
	st.DB.QueryRow(`SELECT count(*) FROM revisions WHERE body LIKE '%preset 3%' OR body LIKE '%Hammond%'`).Scan(&n)
	if n != 0 {
		t.Fatal("a sound reached a song")
	}
}

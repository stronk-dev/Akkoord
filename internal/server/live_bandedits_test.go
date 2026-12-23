package server

import (
	"context"
	"fmt"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Splitting a merge back changes two songs for everyone: the other members'
// open pages hear it at once, like the merge itself.
func TestLiveMergeUndo(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Trio")
	a, b := joined(t, ts, st, ws, "Anna"), joined(t, ts, st, ws, "Bas")
	into, _ := mkSong(t, a, "Title: Havenlicht\n\n[Couplet]\nG D\n")
	from, _ := mkSong(t, a, "Title: Havenlicht\n\n[Couplet]\nAm F\n")
	var merged store.MergeResult
	want(t, a.do("POST", "/api/songs/"+itoa(into)+"/merge", map[string]any{"with": from}, &merged), 200)
	ch, done := stream(t, b, "pageB")
	defer done()
	want(t, a.do("POST", "/api/merges/"+itoa(merged.ID)+"/undo", nil, nil), 200)
	if ev, ok := next(t, ch, "changed"); !ok || ev.Topic != "songs" || ev.By != "Anna" {
		t.Fatalf("merge undo not announced: %+v %v", ev, ok)
	}
}

// A saved timing reaches the members who can see it, so a follower's
// Meespelen moves to the new clock without a reload. A link on the band's
// sheet is the band's; a private round's draft stays with its author.
func TestLiveAlignmentSave(t *testing.T) {
	f := newTakeFixture(t)
	path := "/api/songs/" + itoa(f.song) + "/alignments"
	bch, bdone := stream(t, f.b, "pageB")
	defer bdone()
	cch, cdone := stream(t, f.c, "pageC")
	defer cdone()

	private := fmt.Sprintf("take:%d:%s", f.src.ID, f.src.Chapters[0].ID)
	item := alignmentItems(t, f.a, path)[private]
	want(t, f.a.do("PUT", path, editAlignment(item, store.AlignmentBlock{Start: 0.1}), nil), 200)
	if ev, ok := next(t, bch, "changed"); ok {
		t.Fatalf("a private draft reached the band: %+v", ev)
	}
	if ev, ok := next(t, cch, "changed"); ok {
		t.Fatalf("a private draft reached the helper: %+v", ev)
	}

	var song struct{ Rev int64 }
	want(t, f.a.do("GET", "/api/songs/"+itoa(f.song), nil, &song), 200)
	want(t, f.a.do("PUT", "/api/songs/"+itoa(f.song), map[string]any{"body": "Title: Een\nLink: https://youtu.be/0123456789A\n\n[Intro]\nC\n", "base": song.Rev}, nil), 200)
	link := alignmentItems(t, f.a, path)["youtube:0123456789A"]
	want(t, f.a.do("PUT", path, editAlignment(link, store.AlignmentBlock{Start: 0}), nil), 200)
	for _, ch := range []<-chan liveEvent{bch, cch} {
		heard := false
		for !heard {
			ev, ok := next(t, ch, "changed")
			if !ok {
				break
			}
			heard = ev.Topic == "songs" && ev.Path == path
		}
		if !heard {
			t.Fatal("band timing not announced")
		}
	}
}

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

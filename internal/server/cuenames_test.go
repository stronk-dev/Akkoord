package server

import (
	"context"
	"strings"
	"testing"
)

// M46: a singer left; "vervang in alle liedjes" names the new singer in every
// cue of the band's songs, each as its own revision, other text untouched.
func TestRenameCueNameInAllSongs(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws1, _ := st.CreateWorkspace(ctx, "One")
	ws2, _ := st.CreateWorkspace(ctx, "Two")
	lid := joined(t, ts, st, ws1, "Noor")
	x := joined(t, ts, st, ws2, "X")
	var a, b, c songDoc
	lid.do("POST", "/api/songs", map[string]string{"body": "Title: A\n[Couplet]\n> Zang: Mila\nMila zingt\n"}, &a)
	lid.do("POST", "/api/songs", map[string]string{"body": "Title: B\n[Couplet]\n> Zang: lead + Mila\nla\n"}, &b)
	lid.do("POST", "/api/songs", map[string]string{"body": "Title: C\n[Couplet]\n> Zang: lead\nla\n"}, &c)
	x.do("POST", "/api/songs", map[string]string{"body": "Title: X\n[Couplet]\n> Zang: Mila\nla\n"}, nil)

	var dry struct{ Songs, Lines int }
	if code := lid.do("POST", "/api/songs/cuename", map[string]any{"from": "Mila", "to": "Sam", "dry": true}, &dry); code != 200 || dry.Songs != 2 || dry.Lines != 2 {
		t.Fatalf("dry = %d %+v", code, dry)
	}
	var doc songDoc
	lid.do("GET", "/api/songs/"+itoa(a.ID), nil, &doc)
	if !strings.Contains(doc.Body, "Mila") || doc.Rev != a.Rev {
		t.Fatalf("a dry run wrote: %q", doc.Body)
	}
	var done struct{ Songs, Lines int }
	if code := lid.do("POST", "/api/songs/cuename", map[string]any{"from": "Mila", "to": "Sam"}, &done); code != 200 || done.Songs != 2 {
		t.Fatalf("rename = %d %+v", code, done)
	}
	lid.do("GET", "/api/songs/"+itoa(a.ID), nil, &doc)
	if doc.Body != "Title: A\n[Couplet]\n> Zang: Sam\nMila zingt\n" || doc.Rev == a.Rev {
		t.Fatalf("a = %q", doc.Body)
	}
	lid.do("GET", "/api/songs/"+itoa(c.ID), nil, &doc)
	if doc.Rev != c.Rev {
		t.Fatal("a song without the name got a revision")
	}
	var theirs int
	st.DB.QueryRow(`SELECT count(*) FROM revisions r JOIN songs s ON s.head_revision_id = r.id WHERE s.workspace_id = ? AND r.body LIKE '%Sam%'`, ws2).Scan(&theirs)
	if theirs != 0 {
		t.Fatal("another band's song changed")
	}
	if code := lid.do("POST", "/api/songs/cuename", map[string]any{"from": "Mila", "to": "lead: x"}, nil); code != 400 {
		t.Fatalf("a to with a colon = %d", code)
	}
}

package server

import (
	"context"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/samples"
	"github.com/stronk-dev/akkoord/internal/store"
)

type sampleSong struct {
	ID     int64
	Title  string
	Sample bool
}

func listSampleSongs(t *testing.T, c *client) []sampleSong {
	t.Helper()
	var out []sampleSong
	if code := c.do("GET", "/api/songs", nil, &out); code != 200 {
		t.Fatalf("songs = %d", code)
	}
	return out
}

func TestSamplesAddIdempotentAndRemove(t *testing.T) {
	ts, st, dir := setupRec(t, 1<<20)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Een")
	ws2, _ := st.CreateWorkspace(ctx, "Twee")
	a := joined(t, ts, st, ws, "Anna")
	inv := joined(t, ts, st, ws, "Ivo")
	aan := joined(t, ts, st, ws, "Lotte")
	x := joined(t, ts, st, ws2, "Xander")
	setTierDB(t, st, inv, store.TierInvaller)
	setTierDB(t, st, aan, store.TierAanhang)
	want, err := samples.Songs()
	if err != nil || len(want) < 3 {
		t.Fatalf("embedded samples: %d, %v", len(want), err)
	}
	for _, sg := range want {
		if !strings.Contains(sg.Body, "[") || !strings.Contains(sg.Body, "Tempo:") || sg.Track.File == "" || len(sg.Track.Peaks) == 0 {
			t.Fatalf("sample %s: needs sections, a tempo and its backing track", sg.Key)
		}
	}

	// Only a lid: invaller and aanhang are refused, adding and removing.
	for _, c := range []*client{inv, aan} {
		if code := c.do("POST", "/api/songs/samples", nil, nil); code != 403 {
			t.Fatalf("add by a non-lid = %d, want 403", code)
		}
		if code := c.do("DELETE", "/api/songs/samples", nil, nil); code != 403 {
			t.Fatalf("remove by a non-lid = %d, want 403", code)
		}
	}

	// A song of the band's own, which removing must leave alone.
	own, _ := mkSong(t, a, "Title: Eigen lied\n\n[Couplet]\nC G\nla la\n")

	var res struct {
		Added, Tracks int
		Session       bool
		Songs         map[string]int64
	}
	if code := a.do("POST", "/api/songs/samples", nil, &res); code != 200 {
		t.Fatalf("add = %d", code)
	}
	if res.Added != len(want) || res.Tracks != len(want) || !res.Session || len(res.Songs) != len(want) {
		t.Fatalf("add = %+v", res)
	}
	// Twice: nothing new.
	first := res.Songs
	if code := a.do("POST", "/api/songs/samples", nil, &res); code != 200 || res.Added != 0 || res.Tracks != 0 || res.Session {
		t.Fatalf("add again = %+v", res)
	}
	songs := listSampleSongs(t, a)
	n := 0
	for _, s := range songs {
		if s.Sample {
			n++
		}
	}
	if len(songs) != len(want)+1 || n != len(want) {
		t.Fatalf("songs after adding twice: %d (%d samples)", len(songs), n)
	}
	if got := listSampleSongs(t, x); len(got) != 0 {
		t.Fatalf("another band sees %d songs", len(got))
	}

	// Every save is a revision: each sample has its first one.
	for _, id := range first {
		var revs []map[string]any
		if code := a.do("GET", "/api/songs/"+itoa(id)+"/revisions", nil, &revs); code != 200 || len(revs) != 1 {
			t.Fatalf("revisions of sample %d = %d, %d", id, code, len(revs))
		}
	}

	// The tracks are attached: one Instrumentaal per song, band-visible, playable.
	for key, id := range first {
		var tr tracksRes
		if code := inv.do("GET", "/api/songs/"+itoa(id)+"/tracks", nil, &tr); code != 200 || len(tr["backing"]) != 1 {
			t.Fatalf("tracks of %s = %d, %v", key, code, tr)
		}
		b := tr["backing"][0]
		if b.Visibility != "band" || b.Song != id {
			t.Fatalf("backing of %s = %+v", key, b)
		}
		code, body, hdr := inv.raw("GET", "/api/recordings/"+itoa(b.ID)+"/audio", nil, nil)
		if code != 200 || !strings.HasPrefix(string(body), "\x1a\x45\xdf\xa3") || hdr.Get("Content-Type") != "audio/webm" {
			t.Fatalf("audio of %s = %d %q", key, code, hdr.Get("Content-Type"))
		}
	}
	// The Voorbeeld-sessie: its chapters link the songs.
	var recs []struct {
		ID       int64
		Name     string
		Sample   bool
		Kind     string
		State    string
		Chapters []recChapter
	}
	if code := inv.do("GET", "/api/recordings", nil, &recs); code != 200 {
		t.Fatalf("recordings = %d", code)
	}
	var sess int64
	for _, r := range recs {
		if r.Name == "Voorbeeld-sessie" {
			sess = r.ID
			if !r.Sample || r.Kind != "session" || r.State != "published" || len(r.Chapters) != 2 || r.Chapters[0].Song == 0 || r.Chapters[1].Song == 0 {
				t.Fatalf("session = %+v", r)
			}
		}
	}
	if sess == 0 {
		t.Fatalf("no Voorbeeld-sessie among %d recordings", len(recs))
	}

	// A recording of the band's own survives removing.
	mine := upTrack(t, a, map[string]any{"name": "Thuis", "kind": "home", "song": own})

	var del struct{ Songs, Recordings int }
	if code := a.do("DELETE", "/api/songs/samples", nil, &del); code != 200 || del.Songs != len(want) || del.Recordings != len(want)+1 {
		t.Fatalf("remove = %d %+v", code, del)
	}
	songs = listSampleSongs(t, a)
	if len(songs) != 1 || songs[0].ID != own {
		t.Fatalf("after removing: %+v", songs)
	}
	// Soft delete: the rows stay, marked deleted, as normal song deletion does.
	var deleted int
	st.DB.QueryRow(`SELECT count(*) FROM songs WHERE workspace_id = ? AND sample IS NOT NULL AND deleted_at IS NOT NULL`, ws).Scan(&deleted)
	if deleted != len(want) {
		t.Fatalf("soft-deleted samples = %d", deleted)
	}
	if code := a.do("GET", "/api/recordings/"+itoa(sess), nil, nil); code != 404 {
		t.Fatalf("session after removing = %d", code)
	}
	if code := a.do("GET", "/api/recordings/"+itoa(mine.ID), nil, nil); code != 200 {
		t.Fatalf("own recording after removing = %d", code)
	}
	files, _ := filepath.Glob(filepath.Join(dir, "*.webm"))
	if len(files) != 0 {
		t.Fatalf("sample files left: %v", files)
	}

	// Adding again after removing: a fresh set.
	if code := a.do("POST", "/api/songs/samples", nil, &res); code != 200 || res.Added != len(want) || res.Tracks != len(want) || !res.Session {
		t.Fatalf("add after remove = %+v", res)
	}
}

// Without recordings on the server, the songs still come (no tracks).
func TestSamplesWithoutRecordings(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Een")
	a := joined(t, ts, st, ws, "Anna")
	var res struct {
		Added, Tracks int
		Session       bool
	}
	if code := a.do("POST", "/api/songs/samples", nil, &res); code != 200 || res.Added < 3 || res.Tracks != 0 || res.Session {
		t.Fatalf("add without recordings = %d %+v", code, res)
	}
}

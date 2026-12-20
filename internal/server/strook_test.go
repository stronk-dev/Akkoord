package server

import (
	"context"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

type strookView struct {
	Night string
	Lanes []struct {
		ID       int64
		Label    string
		Duration float64
		Clock    *float64
		Segs     []struct {
			Start, End float64
			Kind       string
			Song       int64
			Title      string
			Take       int64
			Chapter    string
		}
		Marks    []float64
		Comments []struct {
			At   float64
			Take int64
		}
		Photos []struct {
			At float64
			ID int64
		}
	}
}

// The avondstrook reads an evening the way each viewer may see it: the
// uploader (and a helper) the whole source with its talk and marks; the band
// only the published take, at its place, without naming the private round.
func TestStrook(t *testing.T) {
	f := newTakeFixture(t)
	a, b, c := f.a, f.b, f.c
	f.publish(t)
	take := f.takes(t)[f.src.Chapters[0].ID].Take
	if take == 0 {
		t.Fatal("setup: no take")
	}
	want(t, b.do("POST", "/api/recordings/"+itoa(take)+"/comments", map[string]any{"at": 0.3, "body": "mooi"}, nil), 201)
	night := store.NightKey(f.src.Day, f.src.Part, f.src.Event)

	for _, key := range []string{night, f.src.Day} {
		var v strookView
		if code := a.do("GET", "/api/recordings/strook?night="+key, nil, &v); code != 200 || len(v.Lanes) != 1 {
			t.Fatalf("uploader strook %s = %d %+v", key, code, v)
		}
		l := v.Lanes[0]
		if l.ID != f.src.ID || l.Label != "Repetitie" || l.Duration != 3 {
			t.Fatalf("uploader lane %+v", l)
		}
		var songs, talk int
		for _, s := range l.Segs {
			switch s.Kind {
			case "song":
				songs++
			case "talk":
				talk++
			}
		}
		if songs != 3 || talk != 1 || l.Segs[0].Take != take || l.Segs[0].Song != f.song || l.Segs[0].Chapter != f.src.Chapters[0].ID {
			t.Fatalf("uploader segs %+v", l.Segs)
		}
		if len(l.Marks) != 1 || l.Marks[0] != 0.5 {
			t.Fatalf("uploader marks %v", l.Marks)
		}
		if len(l.Comments) != 1 || l.Comments[0].Take != take || l.Comments[0].At < 0.49 || l.Comments[0].At > 0.51 {
			t.Fatalf("take comment at source time %+v", l.Comments)
		}
	}

	// A helper sees the round like its uploader.
	var hv strookView
	if code := c.do("GET", "/api/recordings/strook?night="+night, nil, &hv); code != 200 || len(hv.Lanes) != 1 || hv.Lanes[0].ID != f.src.ID {
		t.Fatalf("helper strook = %d %+v", code, hv)
	}

	// The band: only the published take, no id, no name, no talk, no marks, no other chapter.
	var bv strookView
	if code := b.do("GET", "/api/recordings/strook?night="+night, nil, &bv); code != 200 || len(bv.Lanes) != 1 {
		t.Fatalf("band strook = %d %+v", code, bv)
	}
	l := bv.Lanes[0]
	if l.ID != 0 || l.Label != "Opname van Anna" || len(l.Segs) != 1 || len(l.Marks) != 0 {
		t.Fatalf("band lane %+v", l)
	}
	if s := l.Segs[0]; s.Kind != "song" || s.Take != take || s.Start != 0.2 || s.End != 1 || s.Chapter != "" || s.Song != f.song {
		t.Fatalf("band seg %+v", s)
	}
	if len(l.Comments) != 1 || l.Comments[0].Take != take {
		t.Fatalf("band comments %+v", l.Comments)
	}

	// Nothing visible: 404, as for a night that does not exist.
	f.st.DB.Exec(`UPDATE members SET tier = 'aanhang' WHERE id = ?`, meID(b))
	if code := b.do("GET", "/api/recordings/strook?night="+night, nil, nil); code != 404 && code != 403 {
		t.Fatalf("aanhang strook = %d", code)
	}
	if code := a.do("GET", "/api/recordings/strook?night=n2020-01-01__0", nil, nil); code != 404 {
		t.Fatalf("empty night = %d", code)
	}
	if code := a.do("GET", "/api/recordings/strook?night=nonsense", nil, nil); code != 404 {
		t.Fatalf("bad key = %d", code)
	}
}

// Knip aanpassen on a server without ffmpeg: the server moves the chapter in
// the source and asks the uploader's browser to render that one take; the
// upload replaces the take in place (same id, comments, favourite and
// reference) at its new length.
func TestTakeRecutInBrowser(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	var song struct{ ID int64 }
	a.do("POST", "/api/songs", map[string]string{"body": "Title: Een\n\n[Intro]\nC\n"}, &song)
	data := fakeMP3(1000)
	var src recDoc
	a.do("POST", "/api/recordings", map[string]any{"name": "Repetitie", "day": "2026-12-12", "size": len(data)}, &src)
	path := "/api/recordings/" + itoa(src.ID)
	chunk(a, src.ID, 0, data)
	a.do("POST", path+"/complete", nil, &src)
	edit := map[string]any{"name": "Repetitie", "day": "2026-12-12", "state": "draft", "duration": 300, "rev": src.Rev,
		"chapters": []any{map[string]any{"start": 10, "end": 100, "title": "Een", "song": song.ID}, map[string]any{"start": 120, "end": 200, "title": "Nee", "omit": true}}}
	want(t, a.do("PUT", path, edit, &src), 200)
	ch := src.Chapters[0].ID

	wav := append([]byte("RIFF\x00\x00\x00\x00WAVEfmt "), make([]byte, 50)...)
	render := func(rev int64) recDoc {
		t.Helper()
		var up recDoc
		if code := a.do("POST", "/api/recordings", map[string]any{"take_of": src.ID, "chapter": ch, "rev": rev, "size": len(wav)}, &up); code != 201 {
			t.Fatalf("plan the take = %d", code)
		}
		chunk(a, up.ID, 0, wav)
		var done recDoc
		if code := a.do("POST", "/api/recordings/"+itoa(up.ID)+"/complete", nil, &done); code != 200 {
			t.Fatalf("complete the take = %d", code)
		}
		return done
	}
	var res publishResult
	if code := a.do("POST", path+"/publish", map[string]any{"rev": src.Rev}, &res); code != 200 || res.State != "browser" {
		t.Fatalf("publish without ffmpeg = %d %+v", code, res)
	}
	tk := render(src.Rev)
	tPath := "/api/recordings/" + itoa(tk.ID)
	if tk.Duration != 90 {
		t.Fatalf("first take %+v", tk)
	}
	want(t, b.do("POST", tPath+"/comments", map[string]any{"at": 30, "body": "mooi"}, nil), 201)
	want(t, b.do("PUT", "/api/recordings/takes", map[string]any{"song": song.ID, "recording": tk.ID, "chapter": tk.Chapters[0].ID}, nil), 200)
	want(t, b.do("PUT", "/api/recordings/refs", map[string]any{"song": song.ID, "recording": tk.ID}, nil), 200)

	var rc recutView
	want(t, a.do("GET", tPath+"/recut", nil, &rc), 200)
	var cut struct {
		State  string
		Render []string
		Rev    int64
		Take   int64
	}
	if code := a.do("POST", tPath+"/recut", map[string]any{"rev": rc.Rev, "start": 10, "end": 110}, &cut); code != 200 ||
		cut.State != "browser" || len(cut.Render) != 1 || cut.Render[0] != ch || cut.Rev != rc.Rev+1 || cut.Take != tk.ID {
		t.Fatalf("recut without ffmpeg = %d %+v", code, cut)
	}
	done := render(cut.Rev)
	if done.ID != tk.ID || done.Duration != 100 {
		t.Fatalf("the re-cut take %+v (was %d)", done, tk.ID)
	}
	var after recDoc
	if code := b.do("GET", tPath, nil, &after); code != 200 || after.Duration != 100 || after.Chapters[0].ID != tk.Chapters[0].ID {
		t.Fatalf("band take after recut = %d %+v", code, after)
	}
	var cms []RecCommentView
	if b.do("GET", tPath+"/comments", nil, &cms); len(cms) != 1 || cms[0].At != 30 {
		t.Fatalf("comment after recut %+v", cms)
	}
	var favs []struct{ Recording int64 }
	if b.do("GET", "/api/recordings/takes?song="+itoa(song.ID), nil, &favs); len(favs) != 1 || favs[0].Recording != tk.ID {
		t.Fatalf("favourite after recut %+v", favs)
	}
	var refs []struct{ Recording int64 }
	if b.do("GET", "/api/recordings/refs?song="+itoa(song.ID), nil, &refs); len(refs) != 1 || refs[0].Recording != tk.ID {
		t.Fatalf("reference after recut %+v", refs)
	}
}

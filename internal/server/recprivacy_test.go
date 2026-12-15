package server

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"
)

// noEvent asserts that nothing about recordings reaches ch for a while.
func noEvent(t *testing.T, ch <-chan liveEvent, what string) {
	t.Helper()
	end := time.After(300 * time.Millisecond)
	for {
		select {
		case ev := <-ch:
			if ev.Topic == "recordings" {
				t.Fatalf("%s: leaked a live event %+v", what, ev)
			}
		case <-end:
			return
		}
	}
}

// changedEvent waits for a recordings event whose path starts with prefix.
func changedEvent(t *testing.T, ch <-chan liveEvent, prefix string) bool {
	t.Helper()
	end := time.After(time.Second)
	for {
		select {
		case ev := <-ch:
			if ev.Topic == "recordings" && strings.HasPrefix(ev.Path, prefix) {
				return true
			}
		case <-end:
			return false
		}
	}
}

func TestRecordingPrivateUntilShared(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	c := joined(t, ts, st, ws, "Cor")
	aID, bID := meID(a), meID(b)

	var song struct{ ID int64 }
	a.do("POST", "/api/songs", map[string]string{"body": "Title: Een\n\n[Intro]\nC\n"}, &song)

	bch, bclose := stream(t, b, "pageB")
	defer bclose()
	cch, cclose := stream(t, c, "pageC")
	defer cclose()
	next(t, bch, "presence")
	next(t, cch, "presence")

	// Anna uploads: her own round.
	data := fakeMP3(1000)
	var rec recDoc
	a.do("POST", "/api/recordings", map[string]any{"name": "Repetitie", "day": "2026-12-12", "size": len(data)}, &rec)
	chunk(a, rec.ID, 0, data)
	var full struct {
		recDoc
		Visibility string
		Helpers    []int64
	}
	if code := a.do("POST", "/api/recordings/"+itoa(rec.ID)+"/complete", nil, &full); code != 200 || full.Visibility != "private" {
		t.Fatalf("complete = %d %+v", code, full)
	}
	path := "/api/recordings/" + itoa(rec.ID)
	edit := map[string]any{"name": "Repetitie", "day": "2026-12-12", "state": "draft", "duration": 600.0, "rev": full.Rev,
		"chapters": []any{map[string]any{"start": 30, "end": 200, "title": "Een", "song": song.ID}}}
	var edited recDoc
	if code := a.do("PUT", path, edit, &edited); code != 200 {
		t.Fatalf("own edit = %d", code)
	}
	chID := edited.Chapters[0].ID
	var cm struct{ ID int64 }
	if code := a.do("POST", path+"/comments", map[string]any{"at": 40, "body": "intro te snel"}, &cm); code != 201 {
		t.Fatalf("own comment = %d", code)
	}
	if code := a.do("PUT", "/api/recordings/takes", map[string]any{"song": song.ID, "recording": rec.ID, "chapter": chID}, nil); code != 200 {
		t.Fatalf("own take = %d", code)
	}
	// A condensed version of it (any shape will do).
	wav := append([]byte("RIFF\x00\x00\x00\x00WAVEfmt "), make([]byte, 50)...)
	var sh recDoc
	if code := a.do("POST", "/api/recordings", map[string]any{"parent": rec.ID, "size": len(wav), "duration": 400, "cuts": []any{map[string]any{"start": 0, "end": 30}}}, &sh); code != 201 {
		t.Fatalf("own condensed = %d", code)
	}
	chunk(a, sh.ID, 0, wav)
	a.do("POST", "/api/recordings/"+itoa(sh.ID)+"/complete", nil, nil)
	noEvent(t, bch, "uploading, editing, commenting and a take on a private round")

	// Bas sees none of it, on any endpoint.
	hidden := func(who *client, name string) {
		t.Helper()
		var list []recDoc
		if who.do("GET", "/api/recordings", nil, &list); len(list) != 0 {
			t.Fatalf("%s: list shows a private round: %+v", name, list)
		}
		var takes []map[string]any
		if who.do("GET", "/api/recordings/takes?song="+itoa(song.ID), nil, &takes); len(takes) != 0 {
			t.Fatalf("%s: takes on a private round: %+v", name, takes)
		}
		for _, p := range []string{path, path + "/audio", path + "/audio?v=proxy", path + "/peaks", path + "/comments", path + "/render/" + chID,
			"/api/recordings/" + itoa(sh.ID), "/api/recordings/" + itoa(sh.ID) + "/audio"} {
			if code := who.do("GET", p, nil, nil); code != 404 {
				t.Fatalf("%s: GET %s = %d, want 404", name, p, code)
			}
		}
		for _, m := range []struct {
			method, path string
			body         any
		}{
			{"PUT", path, edit},
			{"DELETE", path, nil},
			{"DELETE", "/api/recordings/" + itoa(sh.ID), nil},
			{"POST", path + "/comments", map[string]any{"at": 10, "body": "hoi"}},
			{"PUT", path + "/comments/" + itoa(cm.ID), map[string]any{"body": "hoi"}},
			{"DELETE", path + "/comments/" + itoa(cm.ID), nil},
			{"POST", path + "/share", map[string]any{"band": true}},
			{"PUT", path + "/helpers", map[string]any{"members": []int64{}}},
			{"POST", path + "/seen", nil},
			{"POST", path + "/render", map[string]any{"kind": "short"}},
			{"POST", path + "/complete", nil},
		} {
			if code := who.do(m.method, m.path, m.body, nil); code != 404 {
				t.Fatalf("%s: %s %s = %d, want 404", name, m.method, m.path, code)
			}
		}
		if code, _ := chunk(who, rec.ID, 0, data); code != 404 {
			t.Fatalf("%s: chunk = %d", name, code)
		}
		if code := who.do("PUT", "/api/recordings/takes", map[string]any{"song": song.ID, "recording": rec.ID, "chapter": chID}, nil); code != 400 {
			t.Fatalf("%s: take on a private round = %d", name, code)
		}
		if code := who.do("POST", "/api/recordings", map[string]any{"parent": rec.ID, "size": 10, "duration": 400, "cuts": []any{}}, nil); code != 400 {
			t.Fatalf("%s: condensed version of a private round = %d", name, code)
		}
		var n struct{ Count int }
		if who.do("GET", "/api/recordings/unread", nil, &n); n.Count != 0 {
			t.Fatalf("%s: unread = %d", name, n.Count)
		}
	}
	hidden(b, "Bas")
	hidden(c, "Cor")

	// Only the uploader invites helpers; Bas joins the round.
	if code := a.do("PUT", path+"/helpers", map[string]any{"members": []int64{bID, 99999}}, nil); code != 400 {
		t.Fatalf("unknown helper = %d", code)
	}
	if code := a.do("PUT", path+"/helpers", map[string]any{"members": []int64{bID, aID}}, &full); code != 200 || len(full.Helpers) != 1 || full.Helpers[0] != bID {
		t.Fatalf("helpers = %d %+v", code, full.Helpers)
	}
	if !changedEvent(t, bch, path) {
		t.Fatal("the helper hears about the invitation")
	}
	noEvent(t, cch, "inviting a helper")
	var list []struct {
		ID     int64
		Unread bool
	}
	if b.do("GET", "/api/recordings", nil, &list); len(list) != 1 || !list[0].Unread {
		t.Fatalf("helper list = %+v", list)
	}
	var n struct{ Count int }
	if b.do("GET", "/api/recordings/unread", nil, &n); n.Count != 1 {
		t.Fatalf("helper unread = %d", n.Count)
	}
	if code := b.do("POST", path+"/seen", nil, nil); code != 204 {
		t.Fatalf("seen = %d", code)
	}
	if b.do("GET", "/api/recordings/unread", nil, &n); n.Count != 0 {
		t.Fatalf("unread after seen = %d", n.Count)
	}
	for _, p := range []string{path, path + "/audio", path + "/comments", "/api/recordings/" + itoa(sh.ID) + "/audio"} {
		if code := b.do("GET", p, nil, nil); code != 200 {
			t.Fatalf("helper GET %s = %d", p, code)
		}
	}
	var cur recDoc
	b.do("GET", path, nil, &cur)
	edit["rev"] = cur.Rev
	edit["name"] = "Repetitie (Bas)"
	if code := b.do("PUT", path, edit, nil); code != 200 {
		t.Fatalf("helper edit = %d", code)
	}
	if code := b.do("POST", path+"/comments", map[string]any{"at": 50, "body": "klopt"}, nil); code != 201 {
		t.Fatalf("helper comment = %d", code)
	}
	for _, m := range []struct{ method, path string }{{"POST", path + "/share"}, {"PUT", path + "/helpers"}, {"DELETE", path}} {
		if code := b.do(m.method, m.path, map[string]any{"band": true, "members": []int64{}}, nil); code != 403 {
			t.Fatalf("helper %s %s = %d, want 403", m.method, m.path, code)
		}
	}
	noEvent(t, cch, "a helper editing")
	hidden(c, "Cor with a helper in the round")

	// "Delen met band": everyone sees it, and it is unread for them.
	if code := a.do("POST", path+"/share", map[string]any{}, nil); code != 400 {
		t.Fatalf("share without band = %d", code)
	}
	if code := a.do("POST", path+"/share", map[string]any{"band": true}, &full); code != 200 || full.Visibility != "band" {
		t.Fatalf("share = %d %+v", code, full)
	}
	if !changedEvent(t, cch, path+"/share") {
		t.Fatal("the band hears that it was shared")
	}
	if c.do("GET", "/api/recordings/unread", nil, &n); n.Count != 1 {
		t.Fatalf("band unread = %d", n.Count)
	}
	for _, p := range []string{path, path + "/audio", path + "/comments", "/api/recordings/" + itoa(sh.ID) + "/audio"} {
		if code := c.do("GET", p, nil, nil); code != 200 {
			t.Fatalf("band GET %s = %d", p, code)
		}
	}
	var takes []map[string]any
	if c.do("GET", "/api/recordings/takes?song="+itoa(song.ID), nil, &takes); len(takes) != 1 {
		t.Fatalf("band sees the take once shared: %+v", takes)
	}
	if code := c.do("POST", path+"/comments", map[string]any{"at": 60, "body": "mooi"}, nil); code != 201 {
		t.Fatalf("band comment = %d", code)
	}
	if !changedEvent(t, bch, path+"/comments") {
		t.Fatal("comments on a shared recording reach the band")
	}

	// Back to her own round (uploader only): the band loses it again.
	if code := c.do("POST", path+"/share", map[string]any{"band": false}, nil); code != 403 {
		t.Fatalf("someone else takes it back = %d", code)
	}
	if code := a.do("POST", path+"/share", map[string]any{"band": false}, &full); code != 200 || full.Visibility != "private" {
		t.Fatalf("unshare = %d %+v", code, full)
	}
	hidden(c, "Cor after unsharing")
	if code := b.do("GET", path, nil, nil); code != 200 {
		t.Fatalf("the helper keeps it = %d", code)
	}

	// Anna deletes it (she may; Bas may not).
	if code := a.do("DELETE", path, nil, nil); code != 204 {
		t.Fatalf("delete = %d", code)
	}
}

func TestRecordingsFromBeforeStayWithTheBand(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	// A row as an older version wrote it: no visibility given (the migration default).
	res, err := st.DB.ExecContext(ctx, `INSERT INTO recordings(workspace_id, name, day, uploaded_by, ext, mime, size, received, state)
		VALUES (?, 'Oud', '2026-01-01', ?, 'mp3', 'audio/mpeg', 10, 10, 'published')`, ws, meID(a))
	if err != nil {
		t.Fatal(err)
	}
	id, _ := res.LastInsertId()
	var list []map[string]any
	if b.do("GET", "/api/recordings", nil, &list); len(list) != 1 || list[0]["visibility"] != "band" || list[0]["unread"] == true {
		b2, _ := json.Marshal(list)
		t.Fatalf("old recording for the band: %s", b2)
	}
	if code := b.do("GET", "/api/recordings/"+itoa(id), nil, nil); code != 200 {
		t.Fatalf("old recording GET = %d", code)
	}
}

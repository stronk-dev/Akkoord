package server

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// A synthetic edition for handler tests that do not require an encoder.
// Real sample selection and publication are covered by the edition tests.
func fixtureEdition(t *testing.T, c *client, st *store.Store, dir string, src recDoc) recDoc {
	t.Helper()
	res, err := st.DB.Exec(`INSERT INTO recordings (workspace_id,uploaded_by,name,day,state,ext,mime,size,received,source_rev)
 SELECT workspace_id,uploaded_by,name,day,'published','mp3','audio/mpeg',1000,1000,rev FROM recordings WHERE id=?`, src.ID)
	if err != nil {
		t.Fatal(err)
	}
	id, _ := res.LastInsertId()
	if err := os.WriteFile(filepath.Join(dir, itoa(id)+".mp3"), fakeMP3(1000), 0600); err != nil {
		t.Fatal(err)
	}
	if code := c.do("DELETE", "/api/recordings/"+itoa(src.ID), nil, nil); code != 204 {
		t.Fatal(code)
	}
	var rec recDoc
	if code := c.do("GET", "/api/recordings/"+itoa(id), nil, &rec); code != 200 {
		t.Fatal(code)
	}
	return rec
}

// recWithSong makes a band song and a published recording of 600 s with one
// chapter linked to it, uploaded by c.
func recWithSong(t *testing.T, c *client, st *store.Store, dir string) (rec recDoc, song int64) {
	t.Helper()
	var s struct{ ID int64 }
	if code := c.do("POST", "/api/songs", map[string]string{"body": "Title: Een\n\n[Intro]\nC\n"}, &s); code != 201 && code != 200 {
		t.Fatalf("song = %d", code)
	}
	data := fakeMP3(1000)
	c.do("POST", "/api/recordings", map[string]any{"name": "Repetitie", "day": "2026-12-12", "size": len(data)}, &rec)
	chunk(c, rec.ID, 0, data)
	c.do("POST", "/api/recordings/"+itoa(rec.ID)+"/complete", nil, &rec)
	rec = fixtureEdition(t, c, st, dir, rec)
	edit := map[string]any{"name": "Repetitie", "day": "2026-12-12", "state": "published", "duration": 600.0, "rev": rec.Rev,
		"chapters": []any{map[string]any{"start": 30, "end": 200, "title": "Een", "song": s.ID}, map[string]any{"start": 250, "end": 400, "title": "Twee"}},
		"skips":    []any{map[string]any{"start": 0, "end": 30}, map[string]any{"start": 200, "end": 250}}}
	if code := c.do("PUT", "/api/recordings/"+itoa(rec.ID), edit, &rec); code != 200 {
		t.Fatalf("edit = %d", code)
	}
	return rec, s.ID
}

func TestRecordingChapterIDsAndMarkers(t *testing.T) {
	ts, st, dir := setupRec(t, 1<<20)
	ws, _ := st.CreateWorkspace(context.Background(), "One")
	a := joined(t, ts, st, ws, "Anna")
	rec, _ := recWithSong(t, a, st, dir)
	if len(rec.Chapters) != 2 || rec.Chapters[0].ID == "" || rec.Chapters[0].ID == rec.Chapters[1].ID {
		t.Fatalf("chapters get distinct ids: %+v", rec.Chapters)
	}
	path := "/api/recordings/" + itoa(rec.ID)
	base := func(chs []any) map[string]any {
		return map[string]any{"name": "Repetitie", "day": "2026-12-12", "state": "draft", "duration": 600.0, "rev": rec.Rev, "chapters": chs}
	}
	id0 := rec.Chapters[0].ID
	mk := func(t float64, l string) map[string]any { return map[string]any{"t": t, "label": l} }
	for name, marks := range map[string][]any{
		"before the chapter": {mk(10, "solo")},
		"after the chapter":  {mk(201, "solo")},
		"without a name":     {mk(100, "  ")},
	} {
		req := base([]any{map[string]any{"id": id0, "start": 30, "end": 200, "title": "Een", "marks": marks}})
		if code := a.do("PUT", path, req, nil); code != 400 {
			t.Errorf("marker %s = %d, want 400", name, code)
		}
	}
	many := []any{}
	for i := 0; i < 51; i++ {
		many = append(many, mk(40+float64(i), "m"))
	}
	if code := a.do("PUT", path, base([]any{map[string]any{"id": id0, "start": 30, "end": 200, "title": "Een", "marks": many}}), nil); code != 400 {
		t.Errorf("51 markers = %d, want 400", code)
	}
	// Valid: sorted by the server; ids are kept, a duplicate or bad id is replaced.
	req := base([]any{
		map[string]any{"id": id0, "start": 30, "end": 200, "title": "Een", "marks": []any{mk(150, "fout"), mk(60.0004, "solo begint")}},
		map[string]any{"id": id0, "start": 250, "end": 400, "title": "Twee"},
		map[string]any{"id": "BAD id!", "start": 450, "end": 500, "title": "Drie"},
	})
	var got recDoc
	if code := a.do("PUT", path, req, &got); code != 200 {
		t.Fatalf("markers = %d", code)
	}
	c := got.Chapters
	if c[0].ID != id0 || c[1].ID == id0 || c[2].ID == "BAD id!" || c[2].ID == "" || c[1].ID == c[2].ID {
		t.Fatalf("ids: %+v", c)
	}
	if len(c[0].Marks) != 2 || c[0].Marks[0].Label != "solo begint" || c[0].Marks[0].T != 60 || c[0].Marks[1].T != 150 {
		t.Fatalf("marks: %+v", c[0].Marks)
	}
}

func TestRecordingComments(t *testing.T) {
	ts, st, dir := setupRec(t, 1<<20)
	ctx := context.Background()
	ws1, _ := st.CreateWorkspace(ctx, "One")
	ws2, _ := st.CreateWorkspace(ctx, "Two")
	a := joined(t, ts, st, ws1, "Anna")
	b := joined(t, ts, st, ws1, "Bas")
	x := joined(t, ts, st, ws2, "X")
	rec, _ := recWithSong(t, a, st, dir)
	path := "/api/recordings/" + itoa(rec.ID) + "/comments"

	type cm struct {
		ID      int64
		Parent  int64
		At      float64
		Body    string
		Deleted bool
		Member  int64
		Name    string
	}
	for name, bad := range map[string]map[string]any{
		"empty":        {"at": 10, "body": "   "},
		"negative":     {"at": -1, "body": "x"},
		"past the end": {"at": 700, "body": "x"},
		"bad parent":   {"at": 10, "body": "x", "parent": 999},
	} {
		if code := a.do("POST", path, bad, nil); code != 400 {
			t.Errorf("comment %s = %d, want 400", name, code)
		}
	}
	var c1, c2, reply cm
	if code := a.do("POST", path, map[string]any{"at": 95.5, "body": "Hier gaat de solo mis"}, &c1); code != 201 || c1.At != 95.5 || c1.Name != "Anna" {
		t.Fatalf("add = %d %+v", code, c1)
	}
	b.do("POST", path, map[string]any{"at": 12, "body": "Mooi begin"}, &c2)
	if code := b.do("POST", path, map[string]any{"at": 1, "body": "Klopt, ik was te vroeg", "parent": c1.ID}, &reply); code != 201 || reply.At != 95.5 || reply.Parent != c1.ID {
		t.Fatalf("reply = %d %+v", code, reply)
	}
	if code := a.do("POST", path, map[string]any{"at": 1, "body": "x", "parent": reply.ID}, nil); code != 400 {
		t.Fatalf("reply to a reply = %d", code)
	}
	var list []cm
	if a.do("GET", path, nil, &list); len(list) != 3 || list[0].ID != c2.ID || list[1].ID != c1.ID || list[2].ID != reply.ID {
		t.Fatalf("sorted by time: %+v", list)
	}
	// Other band: nothing.
	if code := x.do("GET", path, nil, nil); code != 404 {
		t.Fatalf("other band list = %d", code)
	}
	if code := x.do("POST", path, map[string]any{"at": 1, "body": "x"}, nil); code != 404 {
		t.Fatalf("other band add = %d", code)
	}
	// Edit / delete: own only.
	one := path + "/" + itoa(c1.ID)
	if code := b.do("PUT", one, map[string]any{"body": "gekaapt"}, nil); code != 403 {
		t.Fatalf("edit someone else's = %d", code)
	}
	if code := b.do("DELETE", one, nil, nil); code != 403 {
		t.Fatalf("delete someone else's = %d", code)
	}
	var ed cm
	if code := a.do("PUT", one, map[string]any{"body": "De solo: te vroeg ingezet"}, &ed); code != 200 || ed.Body != "De solo: te vroeg ingezet" {
		t.Fatalf("edit = %d %+v", code, ed)
	}
	// With a reply it is blanked, not removed.
	if code := a.do("DELETE", one, nil, nil); code != 204 {
		t.Fatalf("delete = %d", code)
	}
	a.do("GET", path, nil, &list)
	if len(list) != 3 || !list[1].Deleted || list[1].Body != "" {
		t.Fatalf("blanked: %+v", list)
	}
	if code := a.do("PUT", one, map[string]any{"body": "terug"}, nil); code != 404 {
		t.Fatalf("edit a deleted comment = %d", code)
	}
	// Without replies it is gone.
	if code := b.do("DELETE", path+"/"+itoa(c2.ID), nil, nil); code != 204 {
		t.Fatalf("delete own = %d", code)
	}
	if a.do("GET", path, nil, &list); len(list) != 2 {
		t.Fatalf("after delete: %+v", list)
	}
	// Deleting the recording removes its comments.
	a.do("DELETE", "/api/recordings/"+itoa(rec.ID), nil, nil)
	var n int
	st.DB.QueryRow(`SELECT count(*) FROM recording_comments`).Scan(&n)
	if n != 0 {
		t.Fatalf("comments left: %d", n)
	}
}

func TestRecordingTakes(t *testing.T) {
	ts, st, dir := setupRec(t, 1<<20)
	ctx := context.Background()
	ws1, _ := st.CreateWorkspace(ctx, "One")
	ws2, _ := st.CreateWorkspace(ctx, "Two")
	a := joined(t, ts, st, ws1, "Anna")
	b := joined(t, ts, st, ws1, "Bas")
	x := joined(t, ts, st, ws2, "X")
	rec, song := recWithSong(t, a, st, dir)
	ch := rec.Chapters[0].ID

	type take struct {
		Member    int64
		Name      string
		Song      int64
		Recording int64
		Chapter   string
	}
	for name, bad := range map[string]map[string]any{
		"unknown chapter":     {"song": song, "recording": rec.ID, "chapter": "nope"},
		"chapter of no song":  {"song": song, "recording": rec.ID, "chapter": rec.Chapters[1].ID},
		"unknown recording":   {"song": song, "recording": 999, "chapter": ch},
		"song does not match": {"song": song + 1, "recording": rec.ID, "chapter": ch},
	} {
		if code := a.do("PUT", "/api/recordings/takes", bad, nil); code != 400 {
			t.Errorf("take %s = %d, want 400", name, code)
		}
	}
	if code := x.do("PUT", "/api/recordings/takes", map[string]any{"song": song, "recording": rec.ID, "chapter": ch}, nil); code != 400 {
		t.Fatalf("other band = %d", code)
	}
	var list []take
	if code := a.do("PUT", "/api/recordings/takes", map[string]any{"song": song, "recording": rec.ID, "chapter": ch}, &list); code != 200 || len(list) != 1 {
		t.Fatalf("set = %d %+v", code, list)
	}
	b.do("PUT", "/api/recordings/takes", map[string]any{"song": song, "recording": rec.ID, "chapter": ch}, nil)
	// Setting again replaces (one per member and song).
	a.do("PUT", "/api/recordings/takes", map[string]any{"song": song, "recording": rec.ID, "chapter": ch}, nil)
	if b.do("GET", "/api/recordings/takes?song="+itoa(song), nil, &list); len(list) != 2 || list[0].Chapter != ch || list[0].Recording != rec.ID {
		t.Fatalf("list = %+v", list)
	}
	if x.do("GET", "/api/recordings/takes", nil, &list); len(list) != 0 {
		t.Fatalf("other band sees takes: %+v", list)
	}
	if code := b.do("DELETE", "/api/recordings/takes?song="+itoa(song), nil, nil); code != 204 {
		t.Fatalf("clear = %d", code)
	}
	if a.do("GET", "/api/recordings/takes?song="+itoa(song), nil, &list); len(list) != 1 || list[0].Name != "Anna" {
		t.Fatalf("after clear = %+v", list)
	}
	// A withdrawn recording must disappear from the song panel and all votes.
	path := "/api/recordings/" + itoa(rec.ID)
	edit := map[string]any{"day": rec.Day, "state": "draft", "duration": 600, "rev": rec.Rev, "chapters": rec.Chapters}
	if code := a.do("PUT", path, edit, nil); code != 200 {
		t.Fatalf("withdraw = %d", code)
	}
	if code := b.do("PUT", path, edit, nil); code != 404 {
		t.Fatalf("withdrawn recording exposed by stale edit = %d", code)
	}
	for _, p := range []string{"/api/recordings/takes", "/api/recordings/takes?song=" + itoa(song)} {
		if code := b.do("GET", p, nil, &list); code != 200 || len(list) != 0 {
			t.Fatalf("private votes = %d %+v", code, list)
		}
	}
	if code := b.do("PUT", "/api/recordings/takes", map[string]any{"song": song, "recording": rec.ID, "chapter": ch}, nil); code != 400 {
		t.Fatalf("vote on a draft = %d", code)
	}
	if code := a.do("GET", "/api/recordings/takes", nil, &list); code != 200 || len(list) != 1 {
		t.Fatalf("owner votes = %d %+v", code, list)
	}
	// Deleting the recording drops the takes.
	a.do("DELETE", "/api/recordings/"+itoa(rec.ID), nil, nil)
	if a.do("GET", "/api/recordings/takes", nil, &list); len(list) != 0 {
		t.Fatalf("takes of a deleted recording: %+v", list)
	}
}

func TestRecordingCondensedVersion(t *testing.T) {
	ts, st, dir := setupRec(t, 1<<20)
	ctx := context.Background()
	ws1, _ := st.CreateWorkspace(ctx, "One")
	ws2, _ := st.CreateWorkspace(ctx, "Two")
	a := joined(t, ts, st, ws1, "Anna")
	b := joined(t, ts, st, ws1, "Bas")
	x := joined(t, ts, st, ws2, "X")
	rec, _ := recWithSong(t, a, st, dir)

	cuts := []any{map[string]any{"start": 0, "end": 30}, map[string]any{"start": 200, "end": 250}}
	for name, bad := range map[string]map[string]any{
		"unsorted cuts":     {"parent": rec.ID, "size": 100, "duration": 520, "cuts": []any{cuts[1], cuts[0]}},
		"cut past the end":  {"parent": rec.ID, "size": 100, "duration": 520, "cuts": []any{map[string]any{"start": 500, "end": 700}}},
		"no duration":       {"parent": rec.ID, "size": 100, "cuts": cuts},
		"longer than whole": {"parent": rec.ID, "size": 100, "duration": 900, "cuts": cuts},
		"unknown parent":    {"parent": 999, "size": 100, "duration": 520, "cuts": cuts},
	} {
		if code := a.do("POST", "/api/recordings", bad, nil); code != 400 {
			t.Errorf("condensed %s = %d, want 400", name, code)
		}
	}
	if code := x.do("POST", "/api/recordings", map[string]any{"parent": rec.ID, "size": 100, "duration": 520, "cuts": cuts}, nil); code != 400 {
		t.Fatalf("other band = %d", code)
	}

	upload := func(c *client, n int) recDoc {
		t.Helper()
		wav := append([]byte("RIFF\x00\x00\x00\x00WAVEfmt "), bytes.Repeat([]byte{byte(n)}, n)...)
		var sh recDoc
		if code := c.do("POST", "/api/recordings", map[string]any{"parent": rec.ID, "size": len(wav), "duration": 520, "cuts": cuts}, &sh); code != 201 {
			t.Fatalf("create condensed = %d", code)
		}
		if code, _ := chunk(c, sh.ID, 0, wav); code != 200 {
			t.Fatalf("chunk = %d", code)
		}
		if code := c.do("POST", "/api/recordings/"+itoa(sh.ID)+"/complete", nil, &sh); code != 200 {
			t.Fatalf("complete = %d", code)
		}
		return sh
	}
	if code := b.do("POST", "/api/recordings", map[string]any{"parent": rec.ID, "size": 100, "duration": 520, "cuts": cuts}, nil); code != 400 {
		t.Fatalf("cannot attach uploads to a published edition: %d", code)
	}
	path := "/api/recordings/" + itoa(rec.ID)
	edit := map[string]any{"day": rec.Day, "state": "draft", "duration": 600, "rev": rec.Rev}
	if code := b.do("PUT", path, edit, nil); code != 403 {
		t.Fatalf("non-owner withdrawal = %d", code)
	}
	if code := a.do("PUT", path, edit, &rec); code != 200 {
		t.Fatalf("withdrawal = %d", code)
	}
	sh1 := upload(a, 100)
	var full struct {
		recDoc
		Short *struct {
			ID       int64
			Duration float64
			Type     string
			Cuts     []recSpan
			Parent   int64
		}
	}
	a.do("GET", "/api/recordings/"+itoa(rec.ID), nil, &full)
	if full.Short == nil || full.Short.ID != sh1.ID || full.Short.Duration != 520 || full.Short.Type != "audio/wav" || len(full.Short.Cuts) != 2 || full.Short.Parent != rec.ID {
		t.Fatalf("parent shows its condensed version: %+v", full.Short)
	}
	var list []recDoc
	if a.do("GET", "/api/recordings", nil, &list); len(list) != 1 {
		t.Fatalf("condensed versions are not listed: %+v", list)
	}
	if code, _, _ := a.raw("GET", "/api/recordings/"+itoa(sh1.ID)+"/audio", nil, nil); code != 200 {
		t.Fatalf("condensed audio = %d", code)
	}
	if code := a.do("PUT", "/api/recordings/"+itoa(sh1.ID), map[string]any{"name": "x", "day": "2026-12-12", "state": "draft", "duration": 10, "rev": 2}, nil); code != 400 {
		t.Fatalf("editing a condensed version = %d", code)
	}
	if code := a.do("POST", "/api/recordings", map[string]any{"parent": sh1.ID, "size": 10, "duration": 5}, nil); code != 400 {
		t.Fatalf("condensed of a condensed = %d", code)
	}
	// A private condensed export stays private too.
	for _, id := range []int64{rec.ID, sh1.ID} {
		p := "/api/recordings/" + itoa(id) + "/audio"
		if code, _, _ := b.raw("GET", p, nil, nil); code != 404 {
			t.Fatalf("hidden audio = %d", code)
		}
		if code, _, _ := a.raw("GET", p, nil, nil); code != 200 {
			t.Fatalf("uploader audio = %d", code)
		}
	}
	edit["state"], edit["rev"] = "published", rec.Rev
	if code := a.do("PUT", path, edit, nil); code != 400 {
		t.Fatalf("republish without rendering = %d", code)
	}
	// A new one replaces the old (row and file).
	sh2 := upload(a, 120)
	if _, err := os.Stat(filepath.Join(dir, itoa(sh1.ID)+".wav")); !os.IsNotExist(err) {
		t.Fatalf("old condensed file still there: %v", err)
	}
	a.do("GET", "/api/recordings/"+itoa(rec.ID), nil, &full)
	if full.Short == nil || full.Short.ID != sh2.ID {
		t.Fatalf("newest condensed version: %+v", full.Short)
	}
	// Deleting the recording removes the condensed version too.
	if code := a.do("DELETE", "/api/recordings/"+itoa(rec.ID), nil, nil); code != 204 {
		t.Fatalf("delete = %d", code)
	}
	if _, err := os.Stat(filepath.Join(dir, itoa(sh2.ID)+".wav")); !os.IsNotExist(err) {
		t.Fatalf("condensed file left: %v", err)
	}
	if code := a.do("GET", "/api/recordings/"+itoa(sh2.ID), nil, nil); code != 404 {
		t.Fatalf("condensed row left: %d", code)
	}
}

// A recording made in the browser (MediaRecorder) declares a generous size,
// uploads as it goes and tells its real size at the end.
func TestRecordingStreamedUpload(t *testing.T) {
	ts, st, dir := setupRec(t, 1<<20)
	ws, _ := st.CreateWorkspace(context.Background(), "One")
	a := joined(t, ts, st, ws, "Anna")
	// The start of a WebM file as Chrome's MediaRecorder writes it (EBML header, unknown-size segment).
	webm := append([]byte("\x1a\x45\xdf\xa3\x9f\x42\x86\x81\x01\x42\xf7\x81\x01\x42\xf2\x81\x04\x42\xf3\x81\x08\x42\x82\x84webm"), bytes.Repeat([]byte{7}, 5000)...)
	var rec recDoc
	a.do("POST", "/api/recordings", map[string]any{"name": "Live", "day": "2026-12-12", "size": 500_000}, &rec)
	path := "/api/recordings/" + itoa(rec.ID)
	chunk(a, rec.ID, 0, webm[:3000])
	chunk(a, rec.ID, 3000, webm[3000:])
	if code := a.do("POST", path+"/complete", nil, nil); code != 409 {
		t.Fatalf("complete without size = %d", code)
	}
	if code := a.do("POST", path+"/complete", map[string]any{"size": 4000}, nil); code != 409 {
		t.Fatalf("complete with less than received = %d", code)
	}
	if code := a.do("POST", path+"/complete", map[string]any{"size": 600_000}, nil); code != 409 {
		t.Fatalf("complete with more than declared = %d", code)
	}
	if code := a.do("POST", path+"/complete", map[string]any{"size": len(webm)}, &rec); code != 200 || rec.State != "draft" || rec.Ext != "webm" || rec.Size != int64(len(webm)) {
		t.Fatalf("complete = %d %+v", code, rec)
	}
	if b, err := os.ReadFile(filepath.Join(dir, itoa(rec.ID)+".webm")); err != nil || !bytes.Equal(b, webm) {
		t.Fatalf("file: %v", err)
	}
	// Safari records fragmented MP4: ftyp first.
	if ext, _ := sniffAudio([]byte("\x00\x00\x00\x1cftypiso5\x00\x00\x02\x00iso5")); ext != "m4a" {
		t.Fatalf("fragmented mp4 sniffed as %q", ext)
	}
}

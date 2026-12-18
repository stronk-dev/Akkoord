package server

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"math"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestTakePlan(t *testing.T) {
	src := store.Recording{ID: 9, Rev: 4, Name: "Repetitie", Duration: 6}
	skips := []recSpan{{1, 1.5}, {2.9, 4.3}, {5.5, 6}}
	gain := 3.0
	c := recChapter{ID: "a", Start: 0.5, End: 2, Title: "Een", Song: 7, Gain: gain, Keep: true,
		Marks: []recMark{{1.1, "privé"}, {1.7, "solo"}}}
	p := planTake(src, skips, c, true)
	if p == nil || p.duration != 1 || p.chapter.Start != 0 || p.chapter.End != 1 || p.chapter.Gain != 0 || !p.chapter.Keep ||
		len(p.chapter.Marks) != 1 || p.chapter.Marks[0].T != 0.7 || p.chapter.Marks[0].Label != "solo" {
		t.Fatalf("plan %+v", p)
	}
	if b, _ := json.Marshal(p.spec.Keeps); string(b) != `[{"start":0.5,"end":1},{"start":1.5,"end":2}]` || p.spec.start() != 0.5 {
		t.Fatalf("keeps %s", b)
	}
	// The browser render does not apply the gain: the take's chapter does.
	if p := planTake(src, skips, c, false); p.chapter.Gain != gain {
		t.Fatalf("browser plan %+v", p.chapter)
	}
	// Words only: same audio. Edges or gain: new audio.
	c2 := c
	c2.Title = "Een (beter)"
	if q := planTake(src, skips, c2, true); q.spec.audio() != p.spec.audio() || q.spec.String() == p.spec.String() {
		t.Fatal("a title change is not an audio change")
	}
	c2.Start = 0.6
	if q := planTake(src, skips, c2, true); q.spec.audio() == p.spec.audio() || q.spec.start() != 0.6 {
		t.Fatal("an edge change is an audio change")
	}
	c2 = c
	c2.Gain = 1
	if q := planTake(src, skips, c2, true); q.spec.audio() == p.spec.audio() {
		t.Fatal("a gain change is an audio change")
	}
	// The recording's levels are part of the audio too; the browser's take carries them.
	loud := src
	loud.Gain, loud.Norm = 4, true
	if q := planTake(loud, skips, c, true); q.spec.audio() == p.spec.audio() {
		t.Fatal("a recording gain change is not an audio change")
	}
	if r := takeRecord(loud, c, 0, planTake(loud, skips, c, false), nil); r.Gain != 4 || !r.Norm {
		t.Fatalf("browser take levels %+v", r)
	}
	if r := takeRecord(loud, c, 0, planTake(loud, skips, c, true), nil); r.Gain != 0 || !r.Norm {
		t.Fatalf("server take levels %+v", r)
	}
	if planTake(src, skips, recChapter{Start: 3, End: 4.2}, true) != nil {
		t.Fatal("a chapter inside a skip is playable")
	}
	r := takeRecord(src, c, 0, p, nil)
	if r.Name != "Een" || r.Source != 9 || r.SourceChapter != "a" || r.SourceRev != 4 || strings.Contains(string(r.Chapters), `"id":"a"`) {
		t.Fatalf("take record %+v %s", r, r.Chapters)
	}
	if takeName(src, recChapter{}, 2) != "Repetitie 3" {
		t.Fatal("unnamed chapter")
	}
}

// The condenser fed with a chapter's keeps lets through only that chapter's
// unskipped samples: "secret" samples elsewhere never reach the encoder.
func TestTakeKeepsOnlySelection(t *testing.T) {
	const rate = 1000
	p := planTake(store.Recording{Duration: 6}, []recSpan{{1, 1.5}}, recChapter{Start: 0.5, End: 2}, true)
	in := make([]float32, 6*rate)
	for i := range in {
		t := float64(i) / rate
		in[i] = 0.9 // secret
		if t >= 0.5 && t < 1 || t >= 1.5 && t < 2 {
			in[i] = 0.1
		}
	}
	c := newCondenser(p.spec.Keeps, nil, 6, rate, 1)
	out := c.push(in, nil)
	if !c.done() || len(out) != 1000 {
		t.Fatalf("out %d", len(out))
	}
	for i, v := range out {
		if v > 0.1001 {
			t.Fatalf("source audio outside the chapter at %d: %v", i, v)
		}
	}
}

// takeFixture: Anna's private round with three chapters (within the fake
// ffmpeg's 3 s), Bas in the band, Cor helping.
type takeFixture struct {
	a, b, c *client
	ts      *httptest.Server
	st      *store.Store
	dir     string
	jobs    *jobRunner
	src     recDoc
	path    string
	song    int64
	edit    map[string]any
}

func newTakeFixture(t *testing.T) *takeFixture {
	fakeTools(t)
	ts, st, dir, jobs := setupFF(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	f := &takeFixture{a: joined(t, ts, st, ws, "Anna"), b: joined(t, ts, st, ws, "Bas"), c: joined(t, ts, st, ws, "Cor"), ts: ts, st: st, dir: dir, jobs: jobs}
	var song struct{ ID int64 }
	f.a.do("POST", "/api/songs", map[string]string{"body": "Title: Een\n\n[Intro]\nC\n"}, &song)
	f.song = song.ID
	data := fakeMP3(1000)
	f.a.do("POST", "/api/recordings", map[string]any{"name": "Repetitie", "day": "2026-12-12", "size": len(data)}, &f.src)
	f.path = "/api/recordings/" + itoa(f.src.ID)
	chunk(f.a, f.src.ID, 0, data)
	f.a.do("POST", f.path+"/complete", nil, &f.src)
	jobs.waitIdle() // probe, peaks, proxy: the fake measures 3 s
	f.a.do("PUT", f.path+"/helpers", map[string]any{"members": []int64{meID(f.c)}}, nil)
	f.a.do("GET", f.path, nil, &f.src)
	f.edit = map[string]any{"name": "Repetitie", "day": "2026-12-12", "state": "draft", "duration": 3,
		"chapters": []any{
			map[string]any{"start": 0.2, "end": 1, "title": "Een", "song": song.ID, "marks": []any{map[string]any{"t": 0.5, "label": "solo"}}},
			map[string]any{"start": 1.2, "end": 2, "title": "Geheim", "omit": true},
			map[string]any{"start": 2.2, "end": 2.9, "title": "Twee", "omit": true}},
		"skips": []any{map[string]any{"start": 2.4, "end": 2.5}}}
	f.save(t)
	return f
}

// save puts f.edit (keeping the chapter ids the server gave) at the current rev.
func (f *takeFixture) save(t *testing.T) {
	t.Helper()
	f.edit["rev"] = f.src.Rev
	for i, c := range f.edit["chapters"].([]any) {
		if i < len(f.src.Chapters) {
			c.(map[string]any)["id"] = f.src.Chapters[i].ID
		}
	}
	if code := f.a.do("PUT", f.path, f.edit, &f.src); code != 200 {
		t.Fatalf("save = %d", code)
	}
}

func (f *takeFixture) chapter(i int) map[string]any {
	return f.edit["chapters"].([]any)[i].(map[string]any)
}

// publish publishes the saved selection and waits for the server.
func (f *takeFixture) publish(t *testing.T) publishResult {
	t.Helper()
	var res publishResult
	if code := f.a.do("POST", f.path+"/publish", map[string]any{"rev": f.src.Rev}, &res); code != 200 {
		t.Fatalf("publish = %d", code)
	}
	f.jobs.waitIdle()
	return res
}

type pubView struct {
	recDoc
	Published []chapterPub
	Disk      int64
}

// takes: Anna's view of the chapters' publication.
func (f *takeFixture) takes(t *testing.T) map[string]chapterPub {
	t.Helper()
	var v pubView
	f.a.do("GET", f.path, nil, &v)
	out := map[string]chapterPub{}
	for _, p := range v.Published {
		out[p.Chapter] = p
	}
	return out
}

// Anna publishes one chapter of her private round. The band gets a take of
// that song; nothing of the source reaches it or them.
func TestTakesPrivacy(t *testing.T) {
	f := newTakeFixture(t)
	a, b, c := f.a, f.b, f.c
	var cm struct{ ID int64 }
	if code := a.do("POST", f.path+"/comments", map[string]any{"at": 1.5, "body": "privé opmerking"}, &cm); code != 201 {
		t.Fatalf("comment = %d", code)
	}
	if code := a.do("PUT", "/api/recordings/takes", map[string]any{"song": f.song, "recording": f.src.ID, "chapter": f.src.Chapters[0].ID}, nil); code != 200 {
		t.Fatalf("favourite = %d", code)
	}
	bch, bclose := stream(t, b, "pageB")
	defer bclose()
	next(t, bch, "presence")

	body := map[string]any{"rev": f.src.Rev}
	if code := b.do("POST", f.path+"/publish", body, nil); code != 404 {
		t.Fatalf("band member on a private round = %d, want 404", code)
	}
	if code := c.do("POST", f.path+"/publish", body, nil); code != 403 {
		t.Fatalf("helper = %d, want 403", code)
	}
	if code := a.do("POST", f.path+"/publish", map[string]any{"rev": f.src.Rev - 1}, nil); code != 409 {
		t.Fatalf("stale = %d", code)
	}
	res := f.publish(t)
	if res.State != "queued" || len(res.Render) != 1 || res.Job == nil || res.Job.Kind != "publish" {
		t.Fatalf("publish %+v", res)
	}
	pubs := f.takes(t)
	take := pubs[f.src.Chapters[0].ID].Take
	if len(pubs) != 1 || take == 0 || pubs[f.src.Chapters[0].ID].State != "published" {
		t.Fatalf("publication %+v", pubs)
	}
	tPath := "/api/recordings/" + itoa(take)
	if !changedEvent(t, bch, tPath+"/share") {
		t.Fatal("no live event for the take")
	}
	for end := time.After(300 * time.Millisecond); ; {
		select {
		case ev := <-bch:
			if ev.Path == f.path || strings.HasPrefix(ev.Path, f.path+"/") || bytes.Contains(ev.Data, []byte(`"recording":`+itoa(f.src.ID)+`,`)) {
				t.Fatalf("live event about the source reached the band: %+v", ev)
			}
			continue
		case <-end:
		}
		break
	}

	var list []recDoc
	if b.do("GET", "/api/recordings", nil, &list); len(list) != 1 || list[0].ID != take {
		t.Fatalf("band list = %+v", list)
	}
	code, raw, _ := b.raw("GET", tPath, nil, nil)
	var doc map[string]any
	json.Unmarshal(raw, &doc)
	if code != 200 || doc["take"] != true || doc["visibility"] != "band" || doc["state"] != "published" || doc["name"] != "Een" {
		t.Fatalf("take = %d %s", code, raw)
	}
	for _, k := range []string{"source", "source_id", "source_chapter", "source_rev", "source_spec", "published", "parent", "short"} {
		if _, ok := doc[k]; ok {
			t.Fatalf("take exposes %q: %s", k, raw)
		}
	}
	for _, secret := range []string{"Geheim", "Twee", f.src.Chapters[0].ID, f.src.Chapters[1].ID, "privé"} {
		if bytes.Contains(raw, []byte(secret)) {
			t.Fatalf("source material %q in the take: %s", secret, raw)
		}
	}
	var tk recDoc
	json.Unmarshal(raw, &tk)
	if len(tk.Chapters) != 1 || len(tk.Skips) != 0 || tk.Chapters[0].Start != 0 || tk.Chapters[0].End != 0.8 || tk.Chapters[0].Song != f.song || tk.Chapters[0].Marks[0].T != 0.3 {
		t.Fatalf("take timeline %+v", tk)
	}
	var own struct {
		Source *takeRef
	}
	if a.do("GET", tPath, nil, &own); own.Source == nil || own.Source.ID != f.src.ID {
		t.Fatalf("the uploader's take does not name its source: %+v", own)
	}
	var srcView struct{ Editions []takeRef }
	if a.do("GET", f.path, nil, &srcView); len(srcView.Editions) != 1 || srcView.Editions[0].ID != take || srcView.Editions[0].Name != "Een" {
		t.Fatalf("the source's editions: %+v", srcView)
	}
	var cms []map[string]any
	if code := b.do("GET", tPath+"/comments", nil, &cms); code != 200 || len(cms) != 0 {
		t.Fatalf("take comments = %d %+v", code, cms)
	}
	var takes []map[string]any
	if b.do("GET", "/api/recordings/takes?song="+itoa(f.song), nil, &takes); len(takes) != 0 {
		t.Fatalf("favourites = %+v", takes)
	}
	for _, p := range []string{f.path, f.path + "/audio", f.path + "/audio?v=proxy", f.path + "/peaks", f.path + "/comments", f.path + "/render/" + f.src.Chapters[0].ID} {
		if code := b.do("GET", p, nil, nil); code != 404 {
			t.Fatalf("GET %s = %d, want 404", p, code)
		}
	}
	if code := b.do("POST", "/api/recordings", map[string]any{"take_of": f.src.ID, "chapter": f.src.Chapters[1].ID, "rev": f.src.Rev, "size": 100}, nil); code != 400 {
		t.Fatalf("upload a take of a private round = %d, want 400", code)
	}
	// The helper sees the source's publication but not as the uploader: the take is the band's, so its id too.
	var cv pubView
	if c.do("GET", f.path, nil, &cv); len(cv.Published) != 1 || cv.Published[0].Take != take {
		t.Fatalf("helper's view %+v", cv.Published)
	}
}

// Two rounds of publishing, republishing a changed chapter in place, a no-op
// republish, withdrawing and publishing again, deleting the source.
func TestTakesRepublish(t *testing.T) {
	f := newTakeFixture(t)
	a, b := f.a, f.b
	ctx := context.Background()
	f.publish(t)
	first := f.takes(t)[f.src.Chapters[0].ID].Take
	tPath := "/api/recordings/" + itoa(first)

	// The band talks about the take, picks it as the favourite and keeps it.
	for _, at := range []float64{0.1, 0.7} {
		if code := b.do("POST", tPath+"/comments", map[string]any{"at": at, "body": "bij " + itoa(int64(at*10))}, nil); code != 201 {
			t.Fatalf("comment = %d", code)
		}
	}
	var tk recDoc
	b.do("GET", tPath, nil, &tk)
	if code := b.do("PUT", "/api/recordings/takes", map[string]any{"song": f.song, "recording": first, "chapter": tk.Chapters[0].ID}, nil); code != 200 {
		t.Fatalf("favourite = %d", code)
	}
	b.do("PUT", tPath+"/keep", map[string]any{"kept": true}, nil)
	want(t, b.do("PUT", "/api/recordings/refs", map[string]any{"song": f.song, "recording": first}, nil), 200)

	// Nothing changed: nothing to do.
	if res := f.publish(t); res.State != "done" || res.Unchanged != 1 || len(res.Render) != 0 {
		t.Fatalf("no-op publish %+v", res)
	}
	// Round two: a second chapter adds a take.
	delete(f.chapter(2), "omit")
	f.save(t)
	if res := f.publish(t); res.State != "queued" || len(res.Render) != 1 || res.Unchanged != 1 {
		t.Fatalf("second round %+v", res)
	}
	pubs := f.takes(t)
	second := pubs[f.src.Chapters[2].ID].Take
	if len(pubs) != 2 || second == 0 || second == first || pubs[f.src.Chapters[0].ID].Take != first {
		t.Fatalf("after round two %+v", pubs)
	}
	var list []recDoc
	if b.do("GET", "/api/recordings", nil, &list); len(list) != 2 {
		t.Fatalf("band list %+v", list)
	}
	// Only a title change: the take's words change, not its audio.
	f.chapter(2)["title"] = "Twee (goed)"
	f.save(t)
	if f.takes(t)[f.src.Chapters[2].ID].State != "changed" {
		t.Fatal("a renamed chapter is not shown as changed")
	}
	if res := f.publish(t); res.State != "done" || res.Updated != 1 {
		t.Fatalf("rename %+v", res)
	}
	var tw recDoc
	if b.do("GET", "/api/recordings/"+itoa(second), nil, &tw); tw.Name != "Twee (goed)" || tw.Chapters[0].Title != "Twee (goed)" {
		t.Fatalf("renamed take %+v", tw)
	}

	// The first chapter now starts 0.2 s later: new audio for the same take.
	b.do("GET", tPath, nil, &tk)
	f.chapter(0)["start"] = 0.4
	f.save(t)
	if st := f.takes(t)[f.src.Chapters[0].ID].State; st != "changed" {
		t.Fatalf("state after moving an edge: %s", st)
	}
	if res := f.publish(t); res.State != "queued" || len(res.Render) != 1 || res.Render[0] != f.src.Chapters[0].ID {
		t.Fatalf("republish %+v", res)
	}
	var again struct {
		recDoc
		Kept bool
	}
	b.do("GET", tPath, nil, &again)
	if again.ID != first || again.Rev <= tk.Rev || again.Chapters[0].ID != tk.Chapters[0].ID || !again.Kept {
		t.Fatalf("replaced take %+v (was %+v)", again, tk)
	}
	if f.takes(t)[f.src.Chapters[0].ID].State != "published" {
		t.Fatal("not published after republishing")
	}
	// Timed comments moved with the start; the one now before it is untimed, not gone.
	var cms []RecCommentView
	b.do("GET", tPath+"/comments", nil, &cms)
	if len(cms) != 1 || math.Abs(cms[0].At-0.5) > 1e-6 || cms[0].Body != "bij 7" {
		t.Fatalf("timed comments after the shift %+v", cms)
	}
	var untimed int
	f.st.DB.QueryRowContext(ctx, `SELECT count(*) FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.recording_id = ? AND m.at IS NULL AND m.body = 'bij 1'`, first).Scan(&untimed)
	if untimed != 1 {
		t.Fatal("the comment before the new start was lost")
	}
	var favs []struct{ Recording int64 }
	if b.do("GET", "/api/recordings/takes?song="+itoa(f.song), nil, &favs); len(favs) != 1 || favs[0].Recording != first {
		t.Fatalf("favourite after republishing %+v", favs)
	}

	// Omitting a previously published chapter changes the next
	// selection only. Its reference and audio must still be reachable.
	f.chapter(0)["omit"] = true
	f.save(t)
	f.publish(t)
	var refs []struct{ Recording int64 }
	want(t, b.do("GET", "/api/recordings/refs", nil, &refs), 200)
	if len(refs) != 1 || refs[0].Recording != first {
		t.Fatal("reference lost on replacement or omit", refs)
	}
	want(t, b.do("GET", tPath+"/audio", nil, nil), 200)
	delete(f.chapter(0), "omit")
	f.save(t)

	// Withdraw ("Uit de band halen"): kept, but not the band's; publishing brings it back with its history.
	if code := a.do("POST", tPath+"/share", map[string]any{"band": false}, nil); code != 200 {
		t.Fatalf("withdraw = %d", code)
	}
	if code := b.do("GET", tPath, nil, nil); code != 404 {
		t.Fatalf("withdrawn take = %d", code)
	}
	want(t, b.do("GET", "/api/recordings/refs", nil, &refs), 200)
	if len(refs) != 0 {
		t.Fatal("withdrawn reference exposed")
	}
	want(t, b.do("GET", tPath+"/audio", nil, nil), 404)
	if st := f.takes(t)[f.src.Chapters[0].ID].State; st != "withdrawn" {
		t.Fatalf("state %s", st)
	}
	if res := f.publish(t); res.State != "done" || res.Reshared != 1 {
		t.Fatalf("publish after withdrawing %+v", res)
	}
	if code := b.do("GET", tPath+"/comments", nil, &cms); code != 200 || len(cms) != 1 {
		t.Fatalf("history after publishing again = %d %+v", code, cms)
	}

	// Bron verwijderen: every take keeps its own file and plays.
	if code := a.do("DELETE", f.path, nil, nil); code != 204 {
		t.Fatalf("delete source = %d", code)
	}
	if files, _ := filepath.Glob(filepath.Join(f.dir, itoa(f.src.ID)+".*")); len(files) != 0 {
		t.Fatalf("source files left: %v", files)
	}
	for _, id := range []int64{first, second} {
		if code, body, _ := b.raw("GET", "/api/recordings/"+itoa(id)+"/audio", nil, nil); code != 200 || len(body) == 0 {
			t.Fatalf("take %d after deleting the source = %d", id, code)
		}
	}
}

// RecCommentView is a timed comment as the comments endpoint gives it.
type RecCommentView struct {
	At   float64
	Body string
}

// Without ffmpeg the browser renders each chapter and uploads it; the server
// still plans the take and checks who may publish.
func TestTakesBrowserUpload(t *testing.T) {
	ts, st, dir := setupRec(t, 1<<20)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	data := fakeMP3(1000)
	var src recDoc
	a.do("POST", "/api/recordings", map[string]any{"name": "Repetitie", "day": "2026-12-12", "size": len(data)}, &src)
	path := "/api/recordings/" + itoa(src.ID)
	chunk(a, src.ID, 0, data)
	a.do("POST", path+"/complete", nil, &src)
	edit := map[string]any{"name": "Repetitie", "day": "2026-12-12", "state": "draft", "duration": 300, "rev": src.Rev,
		"chapters": []any{map[string]any{"start": 10, "end": 100, "title": "Een", "gain": -3}, map[string]any{"start": 120, "end": 200, "title": "Nee", "omit": true}},
		"skips":    []any{map[string]any{"start": 50, "end": 60}}}
	a.do("PUT", path, edit, &src)
	ch := src.Chapters[0].ID

	var res publishResult
	if code := a.do("POST", path+"/publish", map[string]any{"rev": src.Rev}, &res); code != 200 || res.State != "browser" || len(res.Render) != 1 || res.Render[0] != ch {
		t.Fatalf("publish without ffmpeg = %d %+v", code, res)
	}
	wav := append([]byte("RIFF\x00\x00\x00\x00WAVEfmt "), make([]byte, 50)...)
	up := func(peaks []int) (int, recDoc) {
		var r recDoc
		code := a.do("POST", "/api/recordings", map[string]any{"take_of": src.ID, "chapter": ch, "rev": src.Rev, "size": len(wav), "peaks": peaks, "name": "ignored"}, &r)
		return code, r
	}
	if code, _ := up([]int{1}); code != 400 {
		t.Fatalf("bad peaks = %d", code)
	}
	if code := a.do("POST", "/api/recordings", map[string]any{"take_of": src.ID, "chapter": src.Chapters[1].ID, "rev": src.Rev + 5, "size": 62}, nil); code != 409 {
		t.Fatalf("stale = %d", code)
	}
	code, tk := up([]int{-3, 3})
	if code != 201 || tk.Duration != 80 || len(tk.Chapters) != 1 || tk.Chapters[0].End != 80 || tk.Chapters[0].Gain != -3 || tk.Name != "Een" || tk.State != "uploading" {
		t.Fatalf("planned take = %d %+v", code, tk)
	}
	tPath := "/api/recordings/" + itoa(tk.ID)
	if code := b.do("GET", tPath, nil, nil); code != 404 {
		t.Fatalf("band sees the take while it uploads = %d", code)
	}
	chunk(a, tk.ID, 0, wav)
	// Fail after the file is installed but before band publication commits.
	if _, err := st.DB.Exec(`CREATE TRIGGER interrupt_publish BEFORE UPDATE OF state ON recordings WHEN NEW.state='published' BEGIN SELECT RAISE(ABORT,'interrupted'); END`); err != nil {
		t.Fatal(err)
	}
	want(t, a.do("POST", tPath+"/complete", nil, nil), 500)
	pending, err := st.Recording(ctx, ws, tk.ID)
	if err != nil || pending.State != "uploading" || pending.Visibility != "private" {
		t.Fatalf("lost retry after interrupted publication: %+v %v", pending, err)
	}
	want(t, b.do("GET", tPath, nil, nil), 404)
	if _, err := st.DB.Exec("DROP TRIGGER interrupt_publish"); err != nil {
		t.Fatal(err)
	}
	if code, n := chunk(a, tk.ID, 0, wav); code != 200 || n != int64(len(wav)) {
		t.Fatalf("retry %d %d", code, n)
	}
	var done struct {
		recDoc
		Visibility string
		Take       bool
	}
	if code := a.do("POST", tPath+"/complete", nil, &done); code != 200 || done.ID != tk.ID || done.Visibility != "band" || done.State != "published" || !done.Take {
		t.Fatalf("complete = %d %+v", code, done)
	}
	if code := b.do("GET", tPath, nil, &tk); code != 200 || len(tk.Peaks) != 2 {
		t.Fatalf("band take = %d %+v", code, tk)
	}
	b.do("POST", tPath+"/comments", map[string]any{"at": 30, "body": "mooi"}, nil)
	if code := b.do("GET", path, nil, nil); code != 404 {
		t.Fatalf("source = %d", code)
	}
	var conflict map[string]any
	if code := a.do("POST", "/api/recordings", map[string]any{"take_of": src.ID, "chapter": ch, "rev": src.Rev, "size": 62}, &conflict); code != 409 || conflict["take"] != float64(tk.ID) {
		t.Fatalf("uploading an unchanged chapter again = %d %v", code, conflict)
	}
	// A longer skip inside the chapter: render again, the same take gets the new file.
	edit["skips"] = []any{map[string]any{"start": 50, "end": 70}}
	edit["rev"] = src.Rev
	edit["chapters"].([]any)[0].(map[string]any)["id"] = ch
	a.do("PUT", path, edit, &src)
	if a.do("POST", path+"/publish", map[string]any{"rev": src.Rev}, &res); res.State != "browser" || len(res.Render) != 1 {
		t.Fatalf("republish without ffmpeg %+v", res)
	}
	_, stale := up(nil)
	chunk(a, stale.ID, 0, wav)
	edit["rev"] = src.Rev
	edit["name"] = "Andere naam"
	want(t, a.do("PUT", path, edit, &src), 200)
	want(t, a.do("POST", "/api/recordings/"+itoa(stale.ID)+"/complete", nil, nil), 409)
	var unchanged recDoc
	want(t, b.do("GET", tPath, nil, &unchanged), 200)
	if unchanged.Rev != tk.Rev || unchanged.Duration != 80 {
		t.Fatal("stale upload replaced the live take")
	}
	want(t, b.do("GET", "/api/recordings/"+itoa(stale.ID), nil, nil), 404)
	// An upload planned before withdrawal may not silently publish
	// the take again. A new explicit render of the withdrawn take may.
	_, withdrawn := up(nil)
	chunk(a, withdrawn.ID, 0, wav)
	want(t, a.do("POST", tPath+"/share", map[string]any{"band": false}, nil), 200)
	want(t, a.do("POST", "/api/recordings/"+itoa(withdrawn.ID)+"/complete", nil, nil), 409)
	want(t, b.do("GET", tPath+"/audio", nil, nil), 404)
	_, up2 := up(nil)
	chunk(a, up2.ID, 0, wav)
	if code := a.do("POST", "/api/recordings/"+itoa(up2.ID)+"/complete", nil, &done); code != 200 || done.ID != tk.ID || done.Duration != 70 {
		t.Fatalf("complete the replacement = %d %+v", code, done)
	}
	if code := a.do("GET", "/api/recordings/"+itoa(up2.ID), nil, nil); code != 404 {
		t.Fatalf("the upload row stayed = %d", code)
	}
	var after recDoc
	if b.do("GET", tPath, nil, &after); after.Rev <= tk.Rev || after.Chapters[0].ID != tk.Chapters[0].ID {
		t.Fatalf("replaced take %+v", after)
	}
	var cms []RecCommentView
	if b.do("GET", tPath+"/comments", nil, &cms); len(cms) != 1 || cms[0].At != 30 {
		t.Fatalf("comment after replacing %+v", cms)
	}
	if files, _ := filepath.Glob(filepath.Join(dir, itoa(up2.ID)+".*")); len(files) != 0 {
		t.Fatalf("upload files left: %v", files)
	}
	if code, body, _ := b.raw("GET", tPath+"/audio", nil, nil); code != 200 || len(body) != len(wav) {
		t.Fatalf("take audio = %d", code)
	}
}

func TestRecordingKeepAndArchive(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	data := fakeMP3(1000)
	var rec recDoc
	a.do("POST", "/api/recordings", map[string]any{"name": "Oud", "day": "2020-01-01", "size": len(data)}, &rec)
	path := "/api/recordings/" + itoa(rec.ID)
	chunk(a, rec.ID, 0, data)
	a.do("POST", path+"/complete", nil, &rec)
	type item struct {
		ID       int64
		Kept     bool
		Archived bool
	}
	listed := func(c *client) []item {
		var l []item
		c.do("GET", "/api/recordings", nil, &l)
		return l
	}
	// Nothing archives by age (the archive is by hand: TestNightArchive).
	if l := listed(a); len(l) != 1 || l[0].Archived {
		t.Fatalf("an old recording is archived by age: %+v", l)
	}
	if code := b.do("PUT", path+"/keep", map[string]any{"kept": true}, nil); code != 404 {
		t.Fatalf("keep a private round = %d, want 404", code)
	}
	if code := a.do("PUT", path+"/keep", map[string]any{}, nil); code != 400 {
		t.Fatalf("keep without kept = %d", code)
	}
	share(t, a, rec.ID)
	if code := b.do("PUT", path+"/keep", map[string]any{"kept": true}, nil); code != 200 {
		t.Fatalf("keep = %d", code)
	}
	// Bewaard spares it when its night is archived: still listed, marked.
	b.do("PUT", "/api/recordings/archive", map[string]any{"night": "n2020-01-01__0", "archived": true}, nil)
	if l := listed(a); len(l) != 1 || !l[0].Kept || !l[0].Archived {
		t.Fatalf("kept in an archived night: %+v", l)
	}
	a.do("PUT", path+"/keep", map[string]any{"kept": false}, nil)
	if l := listed(a); len(l) != 0 {
		t.Fatalf("not kept, its night archived: %+v", l)
	}
	a.do("GET", path, nil, &rec)
	// A kept chapter (a keeper take) spares the recording too.
	edit := map[string]any{"name": "Oud", "day": "2020-01-01", "state": "draft", "duration": 300, "rev": rec.Rev,
		"chapters": []any{map[string]any{"start": 10, "end": 100, "title": "Een", "keep": true}}}
	if code := a.do("PUT", path, edit, &rec); code != 200 || !rec.Chapters[0].Keep {
		t.Fatalf("keep chapter = %d %+v", code, rec.Chapters)
	}
	if l := listed(b); len(l) != 1 || l[0].Kept || !l[0].Archived {
		t.Fatalf("kept chapter: %+v", l)
	}
}

// With a real ffmpeg: a take holds exactly its chapter's audio. The source
// has a loud tone everywhere except the published chapter, which is silent.
func TestTakeRealFFmpeg(t *testing.T) {
	ff, fp := FindFFmpeg("", "")
	if ff == "" {
		t.Skip("no ffmpeg on PATH")
	}
	dir := t.TempDir()
	const rate = 48000
	pcm := make([]byte, 0, 3*rate*4)
	for i := 0; i < 3*rate; i++ {
		v := 0.0
		if i < rate || i >= 2*rate {
			v = 0.7 * math.Sin(float64(i)*0.1)
		}
		s := uint16(int16(v * 32767))
		pcm = binary.LittleEndian.AppendUint16(pcm, s)
		pcm = binary.LittleEndian.AppendUint16(pcm, s)
	}
	in := filepath.Join(dir, "in.flac")
	cmd := exec.Command(ff, "-loglevel", "error", "-f", "s16le", "-ar", "48000", "-ac", "2", "-i", "-", "-y", in)
	cmd.Stdin = bytes.NewReader(pcm)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("make input: %v %s", err, out)
	}
	p := planTake(store.Recording{Duration: 3}, nil, recChapter{Start: 1, End: 2}, true)
	out := filepath.Join(dir, "take.webm")
	if err := (tools{ff, fp}).render(context.Background(), in, out, newCondenser(p.spec.Keeps, nil, 3, renderRate, 2), renderOpts{bitrate: takeBitrate}, func(float64) {}); err != nil {
		t.Fatal(err)
	}
	dec, err := exec.Command(ff, "-v", "error", "-i", out, "-f", "s16le", "-ac", "1", "-ar", "48000", "-").Output()
	if err != nil {
		t.Fatal(err)
	}
	if n := len(dec) / 2; math.Abs(float64(n)/rate-1) > 0.03 {
		t.Fatalf("take length %v s", float64(n)/rate)
	}
	for i := 0; i+1 < len(dec); i += 2 {
		if v := int16(binary.LittleEndian.Uint16(dec[i:])); v > 300 || v < -300 {
			t.Fatalf("source audio outside the chapter in the take at %d: %d", i/2, v)
		}
	}
	os.Remove(out)
}

// Only what the band sees can be carded, and only a published take crosses
// into a space: never the private source or a chapter of it, not even by its
// uploader or a helper (the space audio endpoint streams whole files).
func TestOnlyTakesAreShared(t *testing.T) {
	f := newTakeFixture(t)
	a, b, c := f.a, f.b, f.c
	f.publish(t)
	take := f.takes(t)[f.src.Chapters[0].ID].Take
	var tk recDoc
	if take == 0 || b.do("GET", "/api/recordings/"+itoa(take), nil, &tk) != 200 || len(tk.Chapters) != 1 {
		t.Fatalf("take %d = %+v", take, tk)
	}
	alg := channel(t, a, "Algemeen")
	card := func(id int64, chapter string) map[string]any {
		m := map[string]any{"kind": "recording", "id": id}
		if chapter != "" {
			m["chapter"] = chapter
		}
		return map[string]any{"card": m}
	}
	// The private source and its chapters: refused for the uploader and a helper.
	for _, who := range []*client{a, c} {
		for _, ch := range []string{"", f.src.Chapters[0].ID, f.src.Chapters[1].ID} {
			if code, _ := post(t, who, alg.ID, card(f.src.ID, ch)); code != 400 {
				t.Fatalf("card of the private source (chapter %q) = %d, want 400", ch, code)
			}
		}
	}
	// The take: yes; its only chapter is the take itself, so no chapter card.
	if code, m := post(t, b, alg.ID, card(take, "")); code != 201 || m.Card["title"] == nil {
		t.Fatalf("card of the take = %d %+v", code, m.Card)
	}
	if code, _ := post(t, b, alg.ID, card(take, tk.Chapters[0].ID)); code != 400 {
		t.Fatalf("chapter card of a take = %d, want 400", code)
	}
	// A card of the source stored anyway (an old message) shows nothing, even to its uploader.
	am := store.Member{ID: meID(a)}
	f.st.DB.QueryRow(`SELECT workspace_id FROM members WHERE id = ?`, am.ID).Scan(&am.Workspace.ID)
	raw, _ := json.Marshal(map[string]any{"kind": "recording", "id": f.src.ID, "chapter": f.src.Chapters[0].ID})
	if _, err := f.st.AddMessage(context.Background(), am, store.Message{Conv: alg.ID, Body: "oud", Card: raw}); err != nil {
		t.Fatal(err)
	}
	var page convRes
	a.do("GET", "/api/convs/"+itoa(alg.ID), nil, &page)
	if last := page.Messages[len(page.Messages)-1]; last.Card["gone"] != true || last.Card["title"] != nil {
		t.Fatalf("source card shown: %+v", last.Card)
	}

	// Into a space with another band: only the whole take.
	ws2, _ := f.st.CreateWorkspace(context.Background(), "Twee")
	x := joined(t, f.ts, f.st, ws2, "Xander")
	sp := space(t, a, x)
	var chans []store.Conv
	a.do("GET", "/api/convs?space="+itoa(sp.ID), nil, &chans)
	sc := chans[0].ID
	for _, in := range []map[string]any{card(f.src.ID, ""), card(f.src.ID, f.src.Chapters[0].ID), card(take, tk.Chapters[0].ID)} {
		if code, _ := post(t, a, sc, in); code != 400 {
			t.Fatalf("space share %+v = %d, want 400", in, code)
		}
	}
	var items int
	f.st.DB.QueryRow(`SELECT count(*) FROM space_items`).Scan(&items)
	if items != 0 {
		t.Fatalf("a refused share left %d space items", items)
	}
	code, sm := post(t, a, sc, card(take, ""))
	if code != 201 || sm.Card["audio"] == nil {
		t.Fatalf("space share of the take = %d %+v", code, sm.Card)
	}
	if code, _, _ := x.raw("GET", sm.Card["audio"].(string), nil, map[string]string{"Range": "bytes=0-3"}); code != 206 {
		t.Fatalf("other band streams the take = %d", code)
	}
	// Even shared with the band as a whole file, the source stays out of the
	// space; inside the band it may be carded (the band sees it).
	if code := a.do("POST", f.path+"/share", map[string]any{"band": true}, nil); code != 200 {
		t.Fatalf("share source = %d", code)
	}
	if code, _ := post(t, a, sc, card(f.src.ID, "")); code != 400 {
		t.Fatalf("space share of a whole session = %d, want 400", code)
	}
	if code, _ := post(t, a, sc, card(f.src.ID, f.src.Chapters[0].ID)); code != 400 {
		t.Fatalf("space share of a session chapter = %d, want 400", code)
	}
	if code, _ := post(t, b, alg.ID, card(f.src.ID, f.src.Chapters[0].ID)); code != 201 {
		t.Fatalf("band card of a band-shared session chapter = %d", code)
	}
	// A session chapter in a space made before this rule: it no longer streams.
	res, err := f.st.DB.Exec(`INSERT INTO space_items(space_id, workspace_id, kind, ref_id, chapter, seed, shared_by, created_at) VALUES (?,?,?,?,?,?,?,?)`,
		sp.ID, am.Workspace.ID, "recording", f.src.ID, f.src.Chapters[0].ID, "s", am.ID, 1)
	if err != nil {
		t.Fatal(err)
	}
	old, _ := res.LastInsertId()
	if code, _, _ := x.raw("GET", "/api/spaces/"+itoa(sp.ID)+"/items/"+itoa(old)+"/audio", nil, nil); code != 404 {
		t.Fatalf("old session-chapter item streams = %d, want 404", code)
	}
}

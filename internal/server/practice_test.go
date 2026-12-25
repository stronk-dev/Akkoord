package server

import (
	"context"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

type practiceRes struct {
	Work   []store.WorkItem
	Drills []store.PracticeEntry
	Gig    *store.Gig
}

func open(p practiceRes) (out []store.WorkItem) {
	for _, it := range p.Work {
		if it.Done == 0 {
			out = append(out, it)
		}
	}
	return out
}

func TestWorkListPrivateAndScoped(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws1, _ := st.CreateWorkspace(ctx, "One")
	ws2, _ := st.CreateWorkspace(ctx, "Two")
	a := joined(t, ts, st, ws1, "Anna")
	b := joined(t, ts, st, ws1, "Bas")
	x := joined(t, ts, st, ws2, "X")

	var song, xsong struct{ ID int64 }
	a.do("POST", "/api/songs", map[string]string{"body": "Title: Oefen\n[Couplet]\nAm F\nla\n[Refrein]\nC G\nla\n"}, &song)
	x.do("POST", "/api/songs", map[string]string{"body": "Title: Theirs\n"}, &xsong)

	add := func(c *client, song int64, sec, note string) (int, store.WorkItem) {
		var it store.WorkItem
		code := c.do("POST", "/api/practice/work", map[string]any{"song": song, "section": sec, "note": note}, &it)
		return code, it
	}
	code, whole := add(a, song.ID, "", "")
	if code != 201 || whole.ID == 0 || whole.Section != "" || whole.Done != 0 {
		t.Fatalf("add song = %d %+v", code, whole)
	}
	code, ref := add(a, song.ID, " Refrein ", "wissel naar F#m")
	if code != 201 || ref.Section != "Refrein" || ref.Note != "wissel naar F#m" || ref.Pos <= whole.Pos {
		t.Fatalf("add section = %d %+v", code, ref)
	}
	// Adding what is already open returns it, with the new note.
	code, again := add(a, song.ID, "Refrein", "tempo 100 halen")
	if code != 200 || again.ID != ref.ID || again.Note != "tempo 100 halen" {
		t.Fatalf("add again = %d %+v", code, again)
	}
	code, again = add(a, song.ID, "Refrein", "")
	if code != 200 || again.Note != "tempo 100 halen" {
		t.Fatalf("add again without note = %d %+v", code, again)
	}
	var did struct{ ID int64 }
	if code := a.do("POST", "/api/practice/drills", map[string]any{"song": song.ID, "section": "Couplet", "change": "Am>F", "bpm": 80, "count": 31, "seconds": 60}, &did); code != 200 || did.ID == 0 {
		t.Fatalf("drill = %d", code)
	}

	// Bad input.
	for _, bad := range []map[string]any{
		{"song": song.ID, "section": string(make([]byte, 61))},
		{"song": song.ID, "note": "a\nb"},
		{"song": song.ID, "note": string(make([]rune, 201))},
	} {
		if code := a.do("POST", "/api/practice/work", bad, nil); code != 400 {
			t.Fatalf("bad %v = %d", bad, code)
		}
	}
	for _, bad := range []map[string]any{
		{"song": song.ID, "change": "", "seconds": 60},
		{"song": song.ID, "change": "Am>F", "kind": "score", "seconds": 60},
		{"song": song.ID, "change": "Am>F", "shapes": "<script>", "seconds": 60},
	} {
		if code := a.do("POST", "/api/practice/drills", bad, nil); code != 400 {
			t.Fatalf("bad drill %v = %d", bad, code)
		}
	}
	// Another band's song: not found, nothing stored.
	if code, _ := add(a, xsong.ID, "", ""); code != 404 {
		t.Fatalf("other band's song = %d", code)
	}
	if code, _ := add(x, song.ID, "", ""); code != 404 {
		t.Fatalf("x adds our song = %d", code)
	}

	var pa, pb, px practiceRes
	pa = practiceRes{}
	a.do("GET", "/api/practice", nil, &pa)
	if len(pa.Work) != 2 || pa.Work[0].ID != whole.ID || pa.Work[1].ID != ref.ID || len(pa.Drills) != 1 {
		t.Fatalf("A sees %+v", pa)
	}
	// Bas is in the same band but sees none of Anna's practice, and can't touch it.
	pb = practiceRes{}
	b.do("GET", "/api/practice", nil, &pb)
	if len(pb.Work) != 0 || len(pb.Drills) != 0 {
		t.Fatalf("B sees A's practice: %+v", pb)
	}
	px = practiceRes{}
	x.do("GET", "/api/practice", nil, &px)
	if len(px.Work) != 0 || len(px.Drills) != 0 {
		t.Fatalf("X sees %+v", px)
	}
	if code := b.do("PATCH", "/api/practice/work/"+itoa(ref.ID), map[string]any{"done": true}, nil); code != 404 {
		t.Fatalf("B ticks = %d", code)
	}
	if code := b.do("DELETE", "/api/practice/work/"+itoa(ref.ID), nil, nil); code != 404 {
		t.Fatalf("B deletes = %d", code)
	}
	b.do("PUT", "/api/practice/work/order", map[string]any{"ids": []int64{ref.ID, whole.ID}}, nil)
	pa = practiceRes{}
	a.do("GET", "/api/practice", nil, &pa)
	if pa.Work[0].ID != whole.ID {
		t.Fatalf("B reordered A's list: %+v", pa.Work)
	}

	// Order: Refrein first.
	if code := a.do("PUT", "/api/practice/work/order", map[string]any{"ids": []int64{ref.ID, whole.ID}}, nil); code != 204 {
		t.Fatalf("order = %d", code)
	}
	pa = practiceRes{}
	a.do("GET", "/api/practice", nil, &pa)
	if pa.Work[0].ID != ref.ID || pa.Work[1].ID != whole.ID {
		t.Fatalf("after order %+v", pa.Work)
	}

	// Tick off: it moves to the done part, with a date; a new one can be opened.
	var it store.WorkItem
	if code := a.do("PATCH", "/api/practice/work/"+itoa(ref.ID), map[string]any{"done": true}, &it); code != 200 || it.Done == 0 || it.Note != "tempo 100 halen" {
		t.Fatalf("tick = %d %+v", code, it)
	}
	pa = practiceRes{}
	a.do("GET", "/api/practice", nil, &pa)
	if o := open(pa); len(o) != 1 || o[0].ID != whole.ID || len(pa.Work) != 2 || pa.Work[1].Done == 0 {
		t.Fatalf("after tick %+v", pa.Work)
	}
	// Reopen: back at the end of the open list.
	it = store.WorkItem{}
	if code := a.do("PATCH", "/api/practice/work/"+itoa(ref.ID), map[string]any{"done": false, "note": "  bridge  "}, &it); code != 200 || it.Done != 0 || it.Note != "bridge" {
		t.Fatalf("reopen = %d %+v", code, it)
	}
	pa = practiceRes{}
	a.do("GET", "/api/practice", nil, &pa)
	if o := open(pa); len(o) != 2 || o[1].ID != ref.ID {
		t.Fatalf("after reopen %+v", pa.Work)
	}
	// Delete.
	if code := a.do("DELETE", "/api/practice/work/"+itoa(whole.ID), nil, nil); code != 204 {
		t.Fatalf("delete = %d", code)
	}
	if code := a.do("DELETE", "/api/practice/work/"+itoa(whole.ID), nil, nil); code != 404 {
		t.Fatalf("delete twice = %d", code)
	}
	if code := a.do("PATCH", "/api/practice/work/"+itoa(whole.ID), map[string]any{"done": true}, nil); code != 404 {
		t.Fatalf("tick deleted = %d", code)
	}
	// Practice data does not leave the API unauthenticated.
	if code := newClient(t, ts.URL).do("GET", "/api/practice", nil, nil); code != 401 {
		t.Fatalf("anon = %d", code)
	}
	// A deleted song drops out (its old drill has no shapes to keep).
	a.do("DELETE", "/api/songs/"+itoa(song.ID), nil, nil)
	pa = practiceRes{}
	a.do("GET", "/api/practice", nil, &pa)
	if len(pa.Work) != 0 || len(pa.Drills) != 0 {
		t.Fatalf("deleted song still there: %+v", pa)
	}
}

func TestPracticeNextGig(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws1, _ := st.CreateWorkspace(ctx, "One")
	ws2, _ := st.CreateWorkspace(ctx, "Two")
	a := joined(t, ts, st, ws1, "Anna")
	x := joined(t, ts, st, ws2, "X")
	var s1, s2 struct{ ID int64 }
	a.do("POST", "/api/songs", map[string]string{"body": "Title: Een\n"}, &s1)
	a.do("POST", "/api/songs", map[string]string{"body": "Title: Twee\n"}, &s2)
	var sl, later, xsl struct{ ID int64 }
	a.do("POST", "/api/setlists", map[string]any{"name": "Kerst", "items": []any{map[string]any{"song": s2.ID}, map[string]any{"break": true}, map[string]any{"song": s1.ID}}}, &sl)
	a.do("POST", "/api/setlists", map[string]any{"name": "Later", "items": []any{map[string]any{"song": s1.ID}}}, &later)
	x.do("POST", "/api/setlists", map[string]any{"name": "Theirs", "items": []any{}}, &xsl)
	day := func(n int) string { return time.Now().AddDate(0, 0, n).Format("2006-01-02") }
	ev := func(c *client, d, kind string, setlist int64) {
		e := map[string]any{"day": d, "part": "avond", "kind": kind}
		if setlist > 0 {
			e["setlist"] = setlist
		}
		if code := c.do("POST", "/api/planner/events", e, nil); code != 201 {
			t.Fatalf("event = %d", code)
		}
	}
	ev(a, day(-2), "optreden", sl.ID)   // past
	ev(a, day(1), "repetitie", sl.ID)   // not a gig
	ev(a, day(2), "optreden", 0)        // no setlist
	ev(a, day(5), "optreden", sl.ID)    // this one
	ev(a, day(9), "optreden", later.ID) // later
	ev(x, day(3), "optreden", xsl.ID)   // other band
	var p practiceRes
	a.do("GET", "/api/practice?today="+day(0), nil, &p)
	if p.Gig == nil || p.Gig.Day != day(5) || p.Gig.Name != "Kerst" || len(p.Gig.Songs) != 2 || p.Gig.Songs[0] != s2.ID {
		t.Fatalf("gig = %+v", p.Gig)
	}
	a.do("GET", "/api/practice?today="+day(6), nil, &p)
	if p.Gig == nil || p.Gig.Name != "Later" {
		t.Fatalf("gig from day 6 = %+v", p.Gig)
	}
	a.do("GET", "/api/practice?today="+day(10), nil, &p)
	if p.Gig != nil {
		t.Fatalf("no gig = %+v", p.Gig)
	}
	if code := a.do("GET", "/api/practice?today=morgen", nil, nil); code != 400 {
		t.Fatalf("bad today = %d", code)
	}
}

func TestMergeMovesPractice(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	a := joined(t, ts, st, ws, "Anna")
	a2 := joined(t, ts, st, ws, "Anna 2")
	var s struct{ ID int64 }
	a.do("POST", "/api/songs", map[string]string{"body": "Title: Een\n[Brug]\nC\nla\n"}, &s)
	a.do("POST", "/api/practice/work", map[string]any{"song": s.ID, "note": "mine"}, nil)
	a2.do("POST", "/api/practice/work", map[string]any{"song": s.ID, "note": "duplicate"}, nil)
	var done store.WorkItem
	a2.do("POST", "/api/practice/work", map[string]any{"song": s.ID, "section": "Brug", "note": "old"}, &done)
	a2.do("PATCH", "/api/practice/work/"+itoa(done.ID), map[string]any{"done": true}, nil)
	a2.do("POST", "/api/practice/work", map[string]any{"song": s.ID, "section": "Brug"}, nil)
	a2.do("POST", "/api/practice/drills", map[string]any{"song": s.ID, "change": "C>G", "count": 20, "seconds": 60}, nil)
	mergeSeats(t, st, a2, a)
	var p practiceRes
	p = practiceRes{}
	a.do("GET", "/api/practice", nil, &p)
	o := open(p)
	if len(o) != 2 || len(p.Work) != 3 || len(p.Drills) != 1 {
		t.Fatalf("merged practice = %+v", p)
	}
	for _, it := range o {
		if it.Section == "" && it.Note != "mine" {
			t.Fatalf("the remaining member's open item should win: %+v", it)
		}
	}
}

// Personal collecties (migration 0022): only the owner sees, edits, deletes,
// shares or drills one; "Deel met de band" (personal:false) moves it to the
// band for good. Drills carry shapes and may come from a collectie.
func TestPersonalCollectiesAndShapeDrills(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Band")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	type sheet struct {
		ID       int64
		Rev      int64
		Name     string
		Personal bool
	}
	grip := map[string]any{"n": "F", "b": 1, "f": []int{1, 3, 3, 2, 1, 1}, "g": []int{1, 3, 4, 2, 1, 1}}
	var mine, band sheet
	if code := a.do("POST", "/api/sheets", map[string]any{"name": "Barré", "chords": []any{grip}, "personal": true,
		"source": map[string]any{"kind": "song", "id": 3}}, &mine); code != 201 || !mine.Personal {
		t.Fatalf("personal create = %d %+v", code, mine)
	}
	if code := a.do("POST", "/api/sheets", map[string]any{"name": "Jazz", "chords": []any{grip}}, &band); code != 201 || band.Personal {
		t.Fatalf("band create = %d %+v", code, band)
	}
	if code := a.do("POST", "/api/sheets", map[string]any{"name": "X", "chords": []any{}, "source": map[string]any{"kind": "lyrics", "id": 1}}, nil); code != 400 {
		t.Fatalf("bad source = %d", code)
	}
	list := func(c *client) (out []sheet) { c.do("GET", "/api/sheets", nil, &out); return }
	if l := list(a); len(l) != 2 {
		t.Fatalf("A lists %+v", l)
	}
	if l := list(b); len(l) != 1 || l[0].ID != band.ID {
		t.Fatalf("B lists %+v", l)
	}
	p := "/api/sheets/" + itoa(mine.ID)
	for _, c := range []struct{ m, path string }{{"GET", p}, {"DELETE", p + "?rev=1"}, {"POST", p + "/share"}} {
		if code := b.do(c.m, c.path, nil, nil); code != 404 && !(c.m == "DELETE" && code == 204) {
			t.Fatalf("B %s %s = %d", c.m, c.path, code)
		}
	}
	if code := b.do("PUT", p, map[string]any{"name": "weg", "chords": []any{}, "rev": 1}, nil); code != 404 {
		t.Fatalf("B saves A's personal = %d", code)
	}
	if code := b.do("POST", "/api/practice/drills", map[string]any{"sheet": mine.ID, "kind": "reeks", "change": "F", "seconds": 30}, nil); code != 404 {
		t.Fatalf("B drills A's personal = %d", code)
	}
	if l := list(a); len(l) != 2 || l[0].Name != "Barré" {
		t.Fatalf("B's delete reached A's collectie: %+v", l)
	}
	// A drills it, then shares it with the band.
	if code := a.do("POST", "/api/practice/drills", map[string]any{"sheet": mine.ID, "kind": "reeks", "change": "F C G",
		"shapes": "guitar:1.3.3.2.1.1>guitar:x.3.2.0.1.0", "bpm": 72, "seconds": 60}, nil); code != 200 {
		t.Fatalf("A drills = %d", code)
	}
	// Sharing with the band puts a copy in the band; the personal one stays A's (docs/BANDS.md Q5).
	var shared sheet
	if code := a.do("POST", p+"/band", nil, &shared); code != 201 || shared.Personal || shared.ID == mine.ID {
		t.Fatalf("share = %d %+v", code, shared)
	}
	if l := list(b); len(l) != 2 {
		t.Fatalf("B after share %+v", l)
	}
	if l := list(a); len(l) != 3 {
		t.Fatalf("A after share keeps the personal one: %+v", l)
	}
	// A save with personal:false does not hand the personal one over.
	var again sheet
	a.do("PUT", p, map[string]any{"name": "Barré", "chords": []any{grip}, "rev": mine.Rev, "personal": false}, &again)
	if !again.Personal || len(list(b)) != 2 {
		t.Fatalf("personal handed over by a save: %+v", again)
	}
	var pa practiceRes
	a.do("GET", "/api/practice", nil, &pa)
	if len(pa.Drills) != 1 || pa.Drills[0].Sheet != mine.ID || pa.Drills[0].Kind != "reeks" || pa.Drills[0].BPM != 72 ||
		pa.Drills[0].Shapes != "guitar:1.3.3.2.1.1>guitar:x.3.2.0.1.0" || pa.Drills[0].Song != 0 {
		t.Fatalf("drills %+v", pa.Drills)
	}
}

func TestPracticeSources(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(t.Context(), "Band")
	a, b := joined(t, ts, st, ws, "A"), joined(t, ts, st, ws, "B")
	var song, sheet struct{ ID int64 }
	want(t, a.do("POST", "/api/songs", map[string]string{"body": "Title: Songs\n[Refrein]\nAm F\nla la\n"}, &song), 201)
	want(t, a.do("POST", "/api/sheets", map[string]any{"name": "Collection", "personal": true, "chords": []any{}}, &sheet), 201)
	const path = "/api/practice/work"
	post := func(c *client, src store.WorkSource, code int) store.WorkItem {
		t.Helper()
		var i store.WorkItem
		want(t, c.do("POST", path, src, &i), code)
		return i
	}
	bass := store.WorkSource{Song: song.ID, Section: "Refrein", Part: "role:bass", PartLabel: "Bass", Instrument: "Bass"}
	vocal := bass
	vocal.Part = "role:voice"
	vocal.PartLabel = "Voice"
	vocal.Instrument = "Voice"
	first := post(a, bass, 201)
	second := post(a, vocal, 201)
	if post(a, bass, 200).ID != first.ID || first.ID == second.ID {
		t.Fatal("part identity")
	}
	plain := store.WorkSource{Song: song.ID, Section: "Refrein"}
	post(a, plain, 201)
	pair := plain
	pair.Change = "Am>F"
	pair.Shapes = "guitar:x.0.2.2.1.0|guitar:1.3.3.2.1.1"
	third := post(a, pair, 201)
	want(t, a.do("PATCH", path+"/"+itoa(third.ID), map[string]string{"note": "private"}, nil), 200)
	if item := post(a, pair, 200); item.ID != third.ID || item.Note != "private" {
		t.Fatal(item)
	}
	coll := store.WorkSource{Sheet: sheet.ID}
	post(b, coll, 404)
	post(a, store.WorkSource{Song: song.ID, Sheet: sheet.ID}, 400)
	row := post(a, coll, 201)
	if row.Collection != "Collection" {
		t.Fatal(row)
	}
	url := "/api/sheets/" + itoa(sheet.ID)
	want(t, a.do("PUT", url, map[string]any{"name": "New", "chords": []any{}, "personal": true, "rev": 1}, nil), 200)
	if post(a, coll, 200).Collection != "New" {
		t.Fatal("rename")
	}
	want(t, a.do("PUT", path+"/order", map[string]any{"ids": []int64{row.ID, third.ID, second.ID, first.ID}}, nil), 204)
	want(t, a.do("PATCH", path+"/"+itoa(first.ID), map[string]bool{"done": true}, nil), 200)
	want(t, a.do("DELETE", url+"?rev=2", nil, nil), 204)
	var p practiceRes
	want(t, a.do("GET", "/api/practice", nil, &p), 200)
	if len(p.Work) != 5 || p.Work[0].ID != row.ID || p.Work[0].Sheet != 0 || p.Work[0].Collection != "" || p.Work[1].ID != third.ID || p.Work[4].Done == 0 {
		t.Fatal(p.Work)
	}
	want(t, b.do("GET", "/api/practice", nil, &p), 200)
	if len(p.Work) != 0 {
		t.Fatal("shared practice data")
	}
}

func TestPracticeReplay(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(t.Context(), "Band")
	a, b := joined(t, ts, st, ws, "A"), joined(t, ts, st, ws, "B")
	var song struct{ ID int64 }
	want(t, a.do("POST", "/api/songs", map[string]string{"body": "Title: Practise"}, &song), 201)
	send := func(c *client, token string, e store.WorkEdit, code int) *store.WorkItem {
		t.Helper()
		e.Token = "practice-replay-" + token
		var r struct{ Item *store.WorkItem }
		want(t, c.do("POST", "/api/practice/work/sync", e, &r), code)
		return r.Item
	}
	add := store.WorkEdit{Action: "add", Src: store.WorkSource{Song: song.ID}}
	i := send(a, "1", add, 200)
	if i == nil || send(a, "1", add, 200).ID != i.ID {
		t.Fatal("not idempotent")
	}
	note := store.WorkEdit{ID: i.ID, Action: "note", Note: "mine"}
	send(b, "2", note, 409)
	send(a, "2", note, 200)
	tick := store.WorkEdit{ID: i.ID, Action: "tick", Done: true}
	if it := send(a, "3", tick, 200); it.Note != "mine" || it.Done == 0 {
		t.Fatal(it)
	}
	if it := send(a, "1", add, 200); it.Done == 0 {
		t.Fatal("late ack opened again")
	}
	if it := send(a, "4", tick, 200); it.Done == 0 {
		t.Fatal("concurrent completion")
	}
	note.Note = "stale"
	send(a, "5", note, 409)
	send(a, "6", store.WorkEdit{ID: i.ID, Action: "remove"}, 409)
	j := send(a, "7", add, 200)
	add.Src.Section = "Other"
	k := send(a, "8", add, 200)
	order := store.WorkEdit{Action: "order", BeforeIDs: []int64{j.ID, k.ID}, IDs: []int64{k.ID, j.ID}}
	send(a, "9", order, 200)
	send(a, "9", order, 200)
	send(a, "10", store.WorkEdit{Action: "tick", ID: j.ID, Done: true}, 200)
	send(a, "11", order, 409)
	send(a, "12", store.WorkEdit{ID: i.ID, Action: "remove", BeforeNote: "mine", BeforeDone: true}, 200)
	if send(a, "1", add, 200) != nil {
		t.Fatal("replayed after deletion")
	}
}

// M45 (A2 BC-8): a werklijst item carries a take moment (start, end) and a
// section; only for a take the member may hear, and it never outlives that.
func TestWorkItemTakeMoment(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	var song struct{ ID int64 }
	a.do("POST", "/api/songs", map[string]string{"body": "Title: Oefen\n[Brug]\nAm F\nla\n"}, &song)
	band := uploadRec(t, a, "repetitie", true)
	private := uploadRec(t, a, "eigen", false)

	add := func(c *client, body map[string]any) (int, store.WorkItem) {
		var it store.WorkItem
		code := c.do("POST", "/api/practice/work", body, &it)
		return code, it
	}
	code, it := add(b, map[string]any{"song": song.ID, "section": "Brug", "take": band, "start": 97.5, "end": 117.5})
	if code != 201 || it.Take != band || it.Start != 97.5 || it.End != 117.5 || it.Section != "Brug" {
		t.Fatalf("add moment = %d %+v", code, it)
	}
	// Another moment of the same take is another item; the same one again is found.
	code, other := add(b, map[string]any{"song": song.ID, "section": "Brug", "take": band, "start": 10, "end": 20})
	if code != 201 || other.ID == it.ID {
		t.Fatalf("second moment = %d %+v", code, other)
	}
	if code, again := add(b, map[string]any{"song": song.ID, "section": "Brug", "take": band, "start": 97.5, "end": 117.5}); code != 200 || again.ID != it.ID {
		t.Fatalf("same moment = %d %+v", code, again)
	}
	// Someone else's private take is not Bas's to point at; bad spans are refused.
	if code, _ := add(b, map[string]any{"song": song.ID, "take": private, "start": 1, "end": 5}); code != 404 {
		t.Fatalf("private take = %d", code)
	}
	for _, bad := range []map[string]any{
		{"song": song.ID, "take": band, "start": 5, "end": 5},
		{"song": song.ID, "take": band, "start": -1, "end": 5},
		{"song": song.ID, "take": band, "start": 0, "end": 700},
		{"song": song.ID, "start": 1, "end": 5},
	} {
		if code, _ := add(b, bad); code != 400 {
			t.Fatalf("bad %v = %d", bad, code)
		}
	}
	// Through the offline queue too.
	var synced struct{ Item store.WorkItem }
	if code := b.do("POST", "/api/practice/work/sync", map[string]any{"action": "add", "token": "m45-moment-token-01", "source": map[string]any{"song": song.ID, "take": band, "start": 30, "end": 40}}, &synced); code != 200 && code != 201 {
		t.Fatalf("sync = %d", code)
	}
	// A take that turns private again no longer shows on the item: the song stays.
	var p practiceRes
	b.do("GET", "/api/practice", nil, &p)
	if n := len(open(p)); n != 3 {
		t.Fatalf("open = %d", n)
	}
	if _, err := st.DB.Exec(`UPDATE recordings SET visibility='private' WHERE id=?`, band); err != nil {
		t.Fatal(err)
	}
	var after practiceRes // a fresh value: omitted fields must not keep old ones
	b.do("GET", "/api/practice", nil, &after)
	for _, w := range open(after) {
		if w.Take != 0 || w.Start != 0 || w.End != 0 {
			t.Fatalf("hidden take leaks: %+v", w)
		}
	}
}

// Oefenen's next date (J12) and the date's songs (M23, "Programma telt mee"):
// a rehearsal without a set whose programme holds songs is a date to practise
// for; one whose programme holds only topics is not.
func TestPracticeNextProgramme(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	other, _ := st.CreateWorkspace(ctx, "Two")
	a := joined(t, ts, st, ws, "Anna")
	x := joined(t, ts, st, other, "X")
	var s1 struct{ ID int64 }
	a.do("POST", "/api/songs", map[string]string{"body": "Title: Een\n"}, &s1)
	day := func(n int) string { return time.Now().AddDate(0, 0, n).Format("2006-01-02") }
	ev := func(d string) int64 {
		var e store.Event
		if code := a.do("POST", "/api/planner/events", map[string]any{"day": d, "part": "avond", "kind": "repetitie"}, &e); code != 201 {
			t.Fatalf("event = %d", code)
		}
		return e.ID
	}
	talk, prog := ev(day(1)), ev(day(3))
	want(t, a.do("PUT", "/api/agenda/"+itoa(talk), map[string]any{"items": []map[string]any{{"id": "a", "topic": "Merch"}}, "rev": 0}, nil), 200)
	want(t, a.do("PUT", "/api/agenda/"+itoa(prog), map[string]any{"items": []map[string]any{{"id": "a", "topic": "Merch"}, {"id": "b", "song": s1.ID, "section": "Refrein"}}, "rev": 0}, nil), 200)
	var p struct{ Next *store.PracticeDate }
	a.do("GET", "/api/practice?today="+day(0), nil, &p)
	if p.Next == nil || p.Next.Event != prog || p.Next.Setlist != 0 || p.Next.Kind != "repetitie" {
		t.Fatalf("next = %+v", p.Next)
	}
	var l store.DateSongList
	want(t, a.do("GET", "/api/planner/events/"+itoa(prog)+"/songs", nil, &l), 200)
	if l.Source != "programma" || len(l.Songs) != 1 || l.Songs[0].Song != s1.ID || l.Songs[0].Section != "Refrein" {
		t.Fatalf("songs of the date = %+v", l)
	}
	want(t, x.do("GET", "/api/planner/events/"+itoa(prog)+"/songs", nil, nil), 404)
	// The date's parts on Oefenen: the roles of the programme, without a set.
	var roles []store.SongRoles
	want(t, a.do("GET", "/api/songroles?event="+itoa(prog), nil, &roles), 200)
	if len(roles) != 1 || roles[0].Song != s1.ID || roles[0].Set != 0 || roles[0].Event != prog {
		t.Fatalf("roles of the programme = %+v", roles)
	}
}

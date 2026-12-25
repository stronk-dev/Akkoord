package server

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Band transitions (lineup.go): Overdracht and oud-lid, Leerlijst, Rustend
// and the export, Wekken, Bandafspraken.

func newSong(t *testing.T, c *client, body string) int64 {
	t.Helper()
	var doc struct{ ID int64 }
	want(t, c.do("POST", "/api/songs", map[string]string{"body": body}, &doc), 201)
	return doc.ID
}

func inkStrokeOf(id string) map[string]any {
	return map[string]any{"id": id, "tool": "pen", "w": 0.12, "s": "Couplet", "o": 0, "k": "", "p": [][]float64{{1, 0.5}, {3, 0.6}}}
}

// uploadRec makes a finished recording by c (shared with the band if band).
func uploadRec(t *testing.T, c *client, name string, band bool) int64 {
	t.Helper()
	data := fakeMP3(20_000)
	var rec recDoc
	want(t, c.do("POST", "/api/recordings", map[string]any{"name": name, "day": "2026-11-01", "part": "avond", "size": len(data), "type": "audio/mpeg"}, &rec), 201)
	if code, got := chunk(c, rec.ID, 0, data); code != 200 || got != int64(len(data)) {
		t.Fatalf("upload %s = %d %d", name, code, got)
	}
	want(t, c.do("POST", "/api/recordings/"+itoa(rec.ID)+"/complete", nil, nil), 200)
	if band {
		share(t, c, rec.ID)
	}
	return rec.ID
}

type depDoc struct {
	ID     int64
	Member int64
	DoneAt int64 `json:"done_at"`
	Items  []struct {
		Song   int64
		Choice string
	}
}

// A member leaves: their choices per song, the takeaway, oud-lid with
// default deny, and the afscheidsmap.
func TestOverdrachtAndOudLid(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	sa := joined(t, ts, st, ws, "Sanne")
	sid := meID(sa)
	lyric := "vlinderkoorts"
	keep := newSong(t, a, "Title: Houden\n\n[Couplet]\nC\n"+lyric+" in de straat\n")
	give := newSong(t, a, "Title: Geven\n\n[Couplet]\nG\nla la\n")
	take := newSong(t, a, "Title: Meenemen\n\n[Couplet]\nAm\nna na\n")
	for i, song := range []int64{keep, give, take} {
		want(t, sa.do("PUT", "/api/ink/"+itoa(song)+"/"+itoa(sid), map[string]any{"base": 0, "strokes": []any{inkStrokeOf("s" + itoa(int64(i)))}}, nil), 200)
	}
	want(t, b.do("PUT", "/api/ink/"+itoa(give)+"/0", map[string]any{"base": 0, "strokes": []any{inkStrokeOf("band")}}, nil), 200)
	own := uploadRec(t, sa, "Sanne repetitie", true)
	private := uploadRec(t, sa, "Thuis", false)
	if _, err := st.DB.Exec(`UPDATE recordings SET song_id=?, chapters_json='[{"id":"a","title":"Refrein","song":1,"version":2,"item":3}]' WHERE id=?`, keep, private); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(`INSERT INTO recording_helpers VALUES(?,?,1)`, private, meID(b)); err != nil {
		t.Fatal(err)
	}
	other := uploadRec(t, b, "Bas repetitie", true)

	// Only a lid starts it for someone else; an invaller or aanhang cannot.
	want(t, b.do("POST", "/api/departures", map[string]any{"member": 999999}, nil), 404)
	var d depDoc
	want(t, a.do("POST", "/api/departures", map[string]any{"member": sid, "part": "drums"}, &d), 200)
	if len(d.Items) != 3 || d.Items[0].Choice != "keep" {
		t.Fatalf("departure items = %+v", d.Items)
	}
	// The leaver chooses; a lid cannot choose for them.
	want(t, a.do("PUT", "/api/departures/"+itoa(d.ID)+"/items/"+itoa(give), map[string]string{"choice": "give"}, nil), 403)
	want(t, sa.do("PUT", "/api/departures/"+itoa(d.ID)+"/items/"+itoa(give), map[string]string{"choice": "give"}, nil), 200)
	want(t, sa.do("PUT", "/api/departures/"+itoa(d.ID)+"/items/"+itoa(take), map[string]string{"choice": "take"}, nil), 200)
	want(t, sa.do("PUT", "/api/departures/"+itoa(d.ID)+"/items/"+itoa(take), map[string]string{"choice": "steal"}, nil), 400)
	// A personal collection has no song. Retain the exercise and the musician's part.
	var sheet struct{ ID int64 }
	want(t, sa.do("POST", "/api/sheets", map[string]any{"name": "My changes", "personal": true, "chords": []any{}}, &sheet), 201)
	want(t, sa.do("POST", "/api/practice/work", store.WorkSource{Sheet: sheet.ID}, nil), 201)
	want(t, sa.do("POST", "/api/practice/work", store.WorkSource{Song: take, Part: "role:bass", PartLabel: "Bas", Instrument: "Bass"}, nil), 201)
	// The takeaway: the "take" song's ink, no song text.
	code, body, hdr := sa.raw("GET", "/api/departures/"+itoa(d.ID)+"/takeaway", nil, nil)
	if code != 200 || !strings.Contains(hdr.Get("Content-Disposition"), "attachment") {
		t.Fatalf("takeaway = %d %v", code, hdr)
	}
	var tk store.Takeaway
	json.Unmarshal(body, &tk)
	if len(tk.Werklijst) != 2 || tk.Werklijst[0].Collection != "My changes" || tk.Werklijst[1].PartLabel != "Bas" {
		t.Fatalf("takeaway work = %+v", tk.Werklijst)
	}
	if len(tk.Ink) != 1 || tk.Ink[0].Title != "Meenemen" || bytes.Contains(body, []byte("na na")) || bytes.Contains(body, []byte(lyric)) {
		t.Fatalf("takeaway = %s", body)
	}
	want(t, a.do("GET", "/api/departures/"+itoa(d.ID)+"/takeaway", nil, nil), 404) // the leaver's own

	// A lid finishes it (afscheidsmap closed): Sanne is oud-lid.
	want(t, a.do("POST", "/api/departures/"+itoa(d.ID)+"/finish", map[string]any{"afscheid": false}, &d), 200)
	if got := tierOf(t, sa); got != store.TierOudLid {
		t.Fatalf("tier after leaving = %q", got)
	}
	// The kept part is a labelled, read-only band layer; the given strokes
	// joined the band layer; the taken one is gone.
	type layer struct {
		Layer   int64
		Part    string
		Strokes []map[string]any
	}
	var ls []layer
	want(t, b.do("GET", "/api/ink/"+itoa(keep), nil, &ls), 200)
	if len(ls) != 1 || ls[0].Layer != sid || ls[0].Part != "Partij van Sanne (drums)" {
		t.Fatalf("kept layer = %+v", ls)
	}
	want(t, b.do("GET", "/api/ink/"+itoa(give), nil, &ls), 200)
	if len(ls) != 1 || ls[0].Layer != 0 || len(ls[0].Strokes) != 2 {
		t.Fatalf("given layer = %+v", ls)
	}
	want(t, b.do("GET", "/api/ink/"+itoa(take), nil, &ls), 200)
	if len(ls) != 0 {
		t.Fatalf("taken layer stayed = %+v", ls)
	}

	// Default deny: nothing current of the band.
	for _, p := range []string{"/api/songs", "/api/songs/" + itoa(keep), "/api/ink/" + itoa(keep), "/api/members", "/api/setlists", "/api/planner",
		"/api/convs", "/api/recordings", "/api/media", "/api/practice", "/api/search?q=vlinder", "/api/export", "/api/leerlijsten", "/api/departures"} {
		if code := sa.do("GET", p, nil, nil); code != 403 {
			t.Errorf("oud-lid GET %s = %d, want 403", p, code)
		}
	}
	want(t, sa.do("PUT", "/api/ink/"+itoa(keep)+"/"+itoa(sid), map[string]any{"base": 1, "strokes": []any{}}, nil), 403)
	want(t, sa.do("GET", "/api/kroniek", nil, nil), 403) // only while the band rests
	want(t, sa.do("GET", "/api/afspraken", nil, nil), 200)
	// The private round follows its owner, independently of the farewell
	// folder. Neither the old band nor a helper has access.
	var mine ownList
	want(t, sa.do("GET", "/api/me/recordings", nil, &mine), 200)
	if len(mine.Recordings) != 1 || mine.Recordings[0].ID != private {
		t.Fatalf("personal library = %+v", mine)
	}
	want(t, sa.do("GET", mine.Recordings[0].Audio, nil, nil), 200)
	want(t, b.do("GET", mine.Recordings[0].Audio, nil, nil), 404)
	want(t, b.do("GET", "/api/recordings/"+itoa(private)+"/audio", nil, nil), 404)
	var chapters string
	if err := st.DB.QueryRow(`SELECT chapters_json FROM recordings WHERE id=? AND workspace_id IS NULL AND uploaded_by IS NULL AND song_id IS NULL`, private).Scan(&chapters); err != nil || chapters != `[{"id":"a","title":"Refrein"}]` {
		t.Fatalf("chapters = %s, %v", chapters, err)
	}
	// The afscheidsmap is closed even for the owner's shared recording.
	var f store.Farewell
	want(t, sa.do("GET", "/api/afscheid", nil, &f), 200)
	if f.Open || len(f.Recordings) != 0 {
		t.Fatalf("closed afscheidsmap = %+v", f)
	}
	want(t, sa.do("GET", "/api/recordings/"+itoa(own)+"/audio", nil, nil), 404)
	// The band opens it: their own recording, never someone else's.
	want(t, a.do("PUT", "/api/departures/"+itoa(d.ID), map[string]any{"afscheid": true}, nil), 200)
	want(t, sa.do("GET", "/api/afscheid", nil, &f), 200)
	if !f.Open || len(f.Recordings) != 1 || f.Recordings[0].ID != own {
		t.Fatalf("open afscheidsmap = %+v", f)
	}
	if code, _, _ := sa.raw("GET", "/api/recordings/"+itoa(own)+"/audio", nil, nil); code != 200 {
		t.Fatalf("own recording audio = %d", code)
	}
	want(t, sa.do("GET", "/api/recordings/"+itoa(other), nil, nil), 404)
	// What they took along stays downloadable.
	if code, body, _ := sa.raw("GET", "/api/afscheid/takeaway", nil, nil); code != 200 || !bytes.Contains(body, []byte("Meenemen")) {
		t.Fatalf("afscheid takeaway = %d %s", code, body)
	}
	// History stays attributed: Sanne's revision author and name remain.
	var ms []store.Member
	want(t, a.do("GET", "/api/members", nil, &ms), 200)
	if !slices.ContainsFunc(ms, func(m store.Member) bool { return m.ID == sid && m.Tier == store.TierOudLid }) {
		t.Fatalf("members = %+v", ms)
	}
	// A lid cannot hand out oud-lid by a tier change.
	want(t, a.do("PUT", "/api/members/"+itoa(meID(b))+"/tier", map[string]string{"tier": "oud-lid"}, nil), 400)

	// The last lid cannot leave this way (the band rests instead).
	ws2, _ := st.CreateWorkspace(ctx, "Solo")
	solo := joined(t, ts, st, ws2, "Solo")
	var out map[string]any
	if code := solo.do("POST", "/api/departures", map[string]any{}, &out); code != 409 || out["last_lid"] != true {
		t.Fatalf("last lid leaving = %d %v", code, out)
	}
}

// The gate: oud-lid is default deny, like aanhang; their routes are reads
// except the wake vote.
func TestOudLidGate(t *testing.T) {
	for _, p := range oudLidRoutes {
		if !strings.HasPrefix(p, "GET ") && p != "POST /api/rust/wake" {
			t.Errorf("oud-lid route %q changes something", p)
		}
	}
	for _, c := range []struct{ method, path string }{
		{"GET", "/api/songs"}, {"PUT", "/api/songs/1"}, {"GET", "/api/convs"}, {"POST", "/api/rust/vote"}, {"GET", "/api/export"}, {"GET", "/api/leerlijst"},
	} {
		if tierAllows(store.TierOudLid, httptest.NewRequest(c.method, c.path, nil)) {
			t.Errorf("oud-lid may %s %s", c.method, c.path)
		}
	}
	if tierAllows(store.TierAanhang, httptest.NewRequest("GET", "/api/export", nil)) || tierAllows(store.TierAanhang, httptest.NewRequest("GET", "/api/kroniek", nil)) {
		t.Error("aanhang may export or read the Kroniek (song titles and lyrics)")
	}
	if !tierAllows(store.TierOudLid, httptest.NewRequest("GET", "/api/afscheid", nil)) || !tierAllows(store.TierOudLid, httptest.NewRequest("GET", "/api/me", nil)) {
		t.Error("oud-lid may not see the afscheidsmap or themselves")
	}
}

// The Leerlijst: songs of the next gig's setlist, the predecessor's part and
// the reference take; private ticks; the band sees a count only when shared.
func TestLeerlijst(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	nw := joined(t, ts, st, ws, "Nina")
	nid := meID(nw)
	s1 := newSong(t, a, "Title: Eerste\n\n[Couplet]\nC\nla\n")
	s2 := newSong(t, a, "Title: Tweede\n\n[Couplet]\nG\nla\n")
	s3 := newSong(t, a, "Title: Derde\n\n[Couplet]\nD\nla\n")
	// No setlist yet: nothing to learn.
	var out map[string]any
	if code := a.do("POST", "/api/leerlijsten", map[string]any{"member": nid}, &out); code != 409 || out["no_set"] != true {
		t.Fatalf("no setlist = %d %v", code, out)
	}
	var sl struct{ ID int64 }
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Later", "items": []any{map[string]any{"song": s3}}}, &sl), 201)
	var gig struct{ ID int64 }
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Zaterdag", "items": []any{map[string]any{"song": s2}, map[string]any{"song": s1}}}, &gig), 201)
	day := time.Now().AddDate(0, 0, 7).Format("2006-01-02")
	want(t, a.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "optreden", "place": "Paradiso", "setlist": gig.ID}, nil), 201)
	// Bas keeps his part on Tweede and leaves.
	bid := meID(b)
	want(t, b.do("PUT", "/api/ink/"+itoa(s2)+"/"+itoa(bid), map[string]any{"base": 0, "strokes": []any{inkStrokeOf("x")}}, nil), 200)
	var d depDoc
	want(t, b.do("POST", "/api/departures", map[string]any{"part": "bas"}, &d), 200)
	want(t, b.do("POST", "/api/departures/"+itoa(d.ID)+"/finish", nil, nil), 200)

	want(t, a.do("PUT", "/api/members/"+itoa(nid)+"/tier", map[string]string{"tier": "invaller"}, nil), 200)
	want(t, nw.do("POST", "/api/leerlijsten", map[string]any{"member": nid}, nil), 403) // lids make them
	want(t, a.do("POST", "/api/leerlijsten", map[string]any{"member": nid, "predecessor": bid}, nil), 200)
	// Nina hears of it: one notice in her bell, as a push or mail under
	// requests, naming who, how many and the gig, never a title.
	learnNotices := func() []alertNotice {
		t.Helper()
		var ns, out []alertNotice
		want(t, nw.do("GET", "/api/notices", nil, &ns), 200)
		for _, n := range ns {
			if n.Kind == "leerlijst" {
				out = append(out, n)
			}
		}
		return out
	}
	if ns := learnNotices(); len(ns) != 1 || ns[0].Count != 2 || ns[0].By != "Anna" || ns[0].Day != day || ns[0].Alert == nil || ns[0].Alert.Kind != "requests" ||
		ns[0].Alert.Body != "Anna zette 2 liedjes op je werklijst voor het optreden van "+nlDay(day) || !strings.HasSuffix(ns[0].Alert.Path, "/oefenen") ||
		strings.Contains(ns[0].Alert.Body, "Eerste") || strings.Contains(ns[0].Alert.Body, "Tweede") {
		t.Fatalf("assignment notice = %+v", ns)
	}
	var l store.LearnList
	want(t, nw.do("GET", "/api/leerlijst", nil, &l), 200)
	if len(l.Items) != 2 || l.Items[0].Song != s2 || l.Items[1].Song != s1 || l.EventPlace != "Paradiso" {
		t.Fatalf("leerlijst = %+v", l)
	}
	if l.Items[0].Part != bid || l.Items[0].PartLabel != "Partij van Bas (bas)" {
		t.Fatalf("predecessor's part = %+v", l.Items[0])
	}
	want(t, tickLearn(t, nw, s2, true), 200)
	want(t, tickLearn(t, a, s2, true), 404) // Anna has no list
	var lists []store.LearnList
	want(t, a.do("GET", "/api/leerlijsten", nil, &lists), 200)
	if len(lists) != 1 || lists[0].Done != nil || lists[0].Total != 2 || lists[0].Items != nil {
		t.Fatalf("private list as the band sees it = %+v", lists)
	}
	want(t, nw.do("PUT", "/api/leerlijst/share", map[string]bool{"on": true}, nil), 200)
	want(t, a.do("GET", "/api/leerlijsten", nil, &lists), 200)
	if lists[0].Done == nil || *lists[0].Done != 1 || lists[0].Total != 2 {
		t.Fatalf("shared list = %+v", lists)
	}
	for _, song := range []int64{s3, s3, s2} {
		want(t, a.do("POST", "/api/leerlijsten", map[string]any{"member": nid, "song": song}, nil), 204)
	}
	want(t, nw.do("GET", "/api/leerlijst", nil, &l), 200)
	if len(l.Items) != 3 || l.Items[2].Song != s3 || !l.Items[0].Done || !l.Share {
		t.Fatalf("assignment replaced prior progress: %+v", l)
	}
	// The single song (s3, twice) joined the unread notice: one ring per lid.
	if ns := learnNotices(); len(ns) != 1 || ns[0].Count != 3 {
		t.Fatalf("batched notice = %+v", ns)
	}
	want(t, nw.do("POST", "/api/notices/seen", map[string]any{}, nil), 204)
	s4 := newSong(t, a, "Title: Vierde\n\n[Couplet]\nE\nla\n")
	want(t, a.do("POST", "/api/leerlijsten", map[string]any{"member": nid, "song": s4}, nil), 204)
	if ns := learnNotices(); len(ns) != 2 || ns[0].Count != 1 || ns[0].Read || !ns[1].Read || ns[0].Alert.Body != "Anna zette 1 liedje op je werklijst voor het optreden van "+nlDay(day) {
		t.Fatalf("a later assignment rings again = %+v", ns)
	}
	// Op leerlijst van…: lids see whose list a song is on; the invaller does not.
	var owners map[string][]string
	want(t, a.do("GET", "/api/leerlijsten/liedjes", nil, &owners), 200)
	if strings.Join(owners[itoa(s4)], ",") != "Nina" || strings.Join(owners[itoa(s1)], ",") != "Nina" {
		t.Fatalf("owners = %v", owners)
	}
	want(t, nw.do("GET", "/api/leerlijsten/liedjes", nil, nil), 403)
	// Removing the list drops its notices from the bell.
	want(t, a.do("DELETE", "/api/leerlijsten/"+itoa(nid), nil, nil), 204)
	if ns := learnNotices(); len(ns) != 0 {
		t.Fatalf("notice of a removed list = %+v", ns)
	}
	want(t, a.do("POST", "/api/leerlijsten", map[string]any{"member": nid, "song": 0}, nil), 404)
	want(t, nw.do("POST", "/api/leerlijsten", map[string]any{"member": nid, "song": s1}, nil), 403)
}

// zipNames reads a zip body into name → content.
func zipFiles(t *testing.T, body []byte) map[string]string {
	t.Helper()
	zr, err := zip.NewReader(bytes.NewReader(body), int64(len(body)))
	if err != nil {
		t.Fatalf("not a zip: %v", err)
	}
	out := map[string]string{}
	for _, f := range zr.File {
		rc, _ := f.Open()
		b, _ := io.ReadAll(rc)
		rc.Close()
		out[f.Name] = string(b)
	}
	return out
}

// Rustend: the lids vote, the band is read-only and out of the directory;
// the export has the band's material and nothing of another band.
func TestRustendAndExport(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	ws2, _ := st.CreateWorkspace(ctx, "Kraaien")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	x := joined(t, ts, st, ws2, "Xander")
	song := newSong(t, a, "Title: Havenlicht\n\n[Couplet]\nC\neerste versie\n")
	var doc struct{ Rev int64 }
	want(t, a.do("GET", "/api/songs/"+itoa(song), nil, &doc), 200)
	want(t, a.do("PUT", "/api/songs/"+itoa(song), map[string]any{"body": "Title: Havenlicht\n\n[Couplet]\nC\ntweede versie\n", "base": doc.Rev}, nil), 200)
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Zomer", "items": []any{map[string]any{"song": song}}}, nil), 201)
	shared := uploadRec(t, a, "Repetitie", true)
	private := uploadRec(t, b, "Bas alleen", false)
	newSong(t, x, "Title: Vreemd lied\n\n[Couplet]\nC\nandere band\n")
	uploadRec(t, x, "Kraaien opname", true)
	want(t, a.do("PUT", "/api/directory/profile", map[string]any{"listed": true, "city": "Utrecht"}, nil), 200)
	inDir := func() bool {
		var ps []store.Profile
		want(t, x.do("GET", "/api/directory", nil, &ps), 200)
		return slices.ContainsFunc(ps, func(p store.Profile) bool { return p.Band == ws })
	}
	if !inDir() {
		t.Fatal("listed band not in the directory")
	}

	// A majority of the lids: one of two is not enough.
	var rs struct {
		State   store.RestState
		Changed bool
	}
	want(t, a.do("POST", "/api/rust/vote", nil, &rs), 200)
	if rs.Changed || rs.State.Resting || rs.State.Need != 2 || len(rs.State.Votes) != 1 {
		t.Fatalf("first vote = %+v", rs)
	}
	want(t, b.do("POST", "/api/rust/vote", nil, &rs), 200)
	if !rs.Changed || !rs.State.Resting || !rs.State.Hidden {
		t.Fatalf("second vote = %+v", rs)
	}
	// Read-only with reason rustend; reads keep working.
	var out map[string]any
	if code := a.do("PUT", "/api/songs/"+itoa(song), map[string]any{"body": "x", "base": doc.Rev + 1}, &out); code != 403 || out["readonly"] != true || out["reason"] != "rustend" {
		t.Fatalf("edit while resting = %d %v", code, out)
	}
	want(t, a.do("POST", "/api/songs", map[string]string{"body": "Title: Nieuw"}, nil), 403)
	want(t, a.do("GET", "/api/songs/"+itoa(song), nil, nil), 200)
	var me map[string]any
	want(t, a.do("GET", "/api/me", nil, &me), 200)
	if bs, _ := me["band_status"].(map[string]any); bs["reason"] != "rustend" {
		t.Fatalf("me band_status = %v", me["band_status"])
	}
	// Hidden from the directory, unless the band chooses otherwise.
	if inDir() {
		t.Fatal("a resting band is in the directory")
	}
	want(t, a.do("PUT", "/api/rust/directory", map[string]bool{"listed": true}, nil), 200)
	if !inDir() {
		t.Fatal("a resting band that chose to stay listed is not in the directory")
	}
	// The Kroniek reads.
	var kr struct {
		Entries []store.ChronEntry
		Resting bool
	}
	want(t, a.do("GET", "/api/kroniek", nil, &kr), 200)
	kinds := []string{}
	for _, e := range kr.Entries {
		kinds = append(kinds, e.Kind)
	}
	for _, k := range []string{"start", "song", "join", "session", "rest"} {
		if !slices.Contains(kinds, k) {
			t.Errorf("kroniek lacks %q: %+v", k, kr.Entries)
		}
	}

	// The export (one band export, export.go; /api/export is the old path of
	// /api/band/export): songs with every version, the setlist, the band's
	// shared recording, an index; not Bas's private take nor anything of
	// Kraaien. Lid only: the invaller gets 403 on both paths.
	for _, path := range []string{"/api/export", "/api/band/export"} {
		code, body, hdr := a.raw("GET", path, nil, nil)
		if code != 200 || hdr.Get("Content-Type") != "application/zip" {
			t.Fatalf("export %s = %d %v", path, code, hdr)
		}
		files := zipFiles(t, body)
		var names []string
		for n := range files {
			names = append(names, n)
		}
		has := func(pred func(string) bool) bool { return slices.ContainsFunc(names, pred) }
		if !has(func(n string) bool {
			return strings.HasPrefix(n, "liedjes/Havenlicht-") && strings.HasSuffix(n, ".txt") && strings.Contains(files[n], "tweede versie")
		}) {
			t.Errorf("%s lacks the song: %v", path, names)
		}
		revs := 0
		for _, n := range names {
			if strings.Contains(n, "/versies/") {
				revs++
			}
		}
		if revs != 2 {
			t.Errorf("%s versions = %d (%v)", path, revs, names)
		}
		var idx struct {
			Format     string
			Resting    bool
			Band       struct{ Name string }
			Songs      []map[string]any
			Setlists   []map[string]any
			Recordings []struct{ ID int64 }
		}
		if err := json.Unmarshal([]byte(files["index.json"]), &idx); err != nil || idx.Format != "akkoord-band-export" || idx.Band.Name != "Wolven" || len(idx.Songs) != 1 ||
			len(idx.Setlists) != 1 || idx.Setlists[0]["name"] != "Zomer" || len(idx.Recordings) != 1 || idx.Recordings[0].ID != shared || !idx.Resting {
			t.Errorf("%s index = %+v (%v)", path, idx, err)
		}
		for _, n := range names {
			if strings.Contains(files[n], "andere band") || strings.Contains(n, "Kraaien") || strings.Contains(n, "/"+itoa(private)+"-") {
				t.Errorf("%s leaks %s", path, n)
			}
		}
	}
	// The other band's export has nothing of this one.
	_, body, _ := x.raw("GET", "/api/export", nil, nil)
	for n, c := range zipFiles(t, body) {
		if strings.Contains(n, "Havenlicht") || strings.Contains(c, "tweede versie") || strings.Contains(n, "Repetitie") {
			t.Errorf("Kraaien's export leaks %s", n)
		}
	}
	st.DB.Exec(`UPDATE members SET tier = 'invaller' WHERE id = ?`, meID(b)) // the band rests: no tier changes through the API
	for _, path := range []string{"/api/export", "/api/band/export"} {
		if code, _, _ := b.raw("GET", path, nil, nil); code != 403 {
			t.Errorf("invaller %s = %d, want 403", path, code)
		}
	}
}

// Wekken: two former lids, or one if the band had one; an oud-lid who was
// lid counts and gets their tier back; the others hear it in Algemeen.
func TestWekken(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	c := joined(t, ts, st, ws, "Cas")
	cid := meID(c)
	want(t, a.do("PUT", "/api/members/"+itoa(cid)+"/tier", map[string]string{"tier": "invaller"}, nil), 200)
	// Bas leaves; Anna is then the only lid and rests the band alone.
	var d depDoc
	want(t, b.do("POST", "/api/departures", map[string]any{}, &d), 200)
	want(t, b.do("POST", "/api/departures/"+itoa(d.ID)+"/finish", nil, nil), 200)
	want(t, b.do("POST", "/api/rust/wake", nil, nil), 409) // not resting
	var rs struct {
		State   store.RestState
		Changed bool
	}
	want(t, a.do("POST", "/api/rust/vote", nil, &rs), 200)
	if !rs.Changed {
		t.Fatalf("a one-lid band rests alone: %+v", rs)
	}
	want(t, a.do("POST", "/api/rust/vote", nil, nil), 403) // read-only now
	// The oud-lid reads the chronicle of the resting band.
	want(t, b.do("GET", "/api/kroniek", nil, nil), 200)
	// Two former lids: Anna (lid at rest) and Bas (left as lid). Cas was invaller.
	want(t, c.do("POST", "/api/rust/wake", nil, nil), 403)
	var st1 store.RestState
	want(t, b.do("GET", "/api/rust", nil, &st1), 200)
	if !st1.Resting || st1.Need != 2 || !st1.CanVote {
		t.Fatalf("rest state for the oud-lid = %+v", st1)
	}
	want(t, b.do("POST", "/api/rust/wake", nil, &rs), 200)
	if rs.Changed || len(rs.State.Votes) != 1 {
		t.Fatalf("one wake vote = %+v", rs)
	}
	want(t, a.do("POST", "/api/rust/wake", nil, &rs), 200)
	if !rs.Changed || rs.State.Resting {
		t.Fatalf("two wake votes = %+v", rs)
	}
	// Awake: edits work, Bas is lid again, Cas still invaller.
	want(t, a.do("POST", "/api/songs", map[string]string{"body": "Title: Reünie\n\n[Couplet]\nC\nla\n"}, nil), 201)
	if tierOf(t, b) != store.TierLid || tierOf(t, c) != store.TierInvaller {
		t.Fatalf("tiers after waking: Bas %q, Cas %q", tierOf(t, b), tierOf(t, c))
	}
	// Notified: a message in Algemeen.
	var convs []struct {
		ID    int64
		Title string
	}
	want(t, c.do("GET", "/api/convs?kind=channel", nil, &convs), 200)
	var alg int64
	for _, cv := range convs {
		if cv.Title == "Algemeen" {
			alg = cv.ID
		}
	}
	var msgs struct {
		Messages []struct{ Body string }
	}
	c.do("GET", "/api/convs/"+itoa(alg)+"/messages", nil, &msgs)
	raw := func() string { b, _ := json.Marshal(msgs); return string(b) }()
	if !strings.Contains(raw, "De band is wakker") {
		var list []struct{ Body string }
		c.do("GET", "/api/convs/"+itoa(alg)+"/messages", nil, &list)
		if b, _ := json.Marshal(list); !strings.Contains(string(b), "De band is wakker") {
			t.Fatalf("no wake message in Algemeen: %s / %s", raw, b)
		}
	}
	// A band that had one lid wakes with that one.
	ws2, _ := st.CreateWorkspace(ctx, "Solo")
	solo := joined(t, ts, st, ws2, "Solo")
	want(t, solo.do("POST", "/api/rust/vote", nil, nil), 200)
	want(t, solo.do("POST", "/api/rust/wake", nil, &rs), 200)
	if !rs.Changed {
		t.Fatalf("a one-lid band wakes alone: %+v", rs)
	}
}

// Bandafspraken: versions, acceptance by the lids like a proposal, stale
// saves refused, only lids vote.
func TestBandafspraken(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	c := joined(t, ts, st, ws, "Cas")
	v := joined(t, ts, st, ws, "Vera")
	want(t, a.do("PUT", "/api/members/"+itoa(meID(v))+"/tier", map[string]string{"tier": "invaller"}, nil), 200)
	var ag store.Agreements
	want(t, a.do("PUT", "/api/afspraken", map[string]any{"base": 0, "body": "Naam: blijft bij de band.\nGeld: gage gaat in de pot."}, &ag), 200)
	if ag.Current != nil || ag.Draft == nil || ag.Draft.Version != 1 || ag.Draft.Result != store.ResultOpen || ag.Lids != 3 {
		t.Fatalf("after proposing = %+v", ag)
	}
	want(t, v.do("POST", "/api/afspraken/"+itoa(ag.Draft.ID)+"/vote", map[string]string{"choice": "ja"}, nil), 403) // invaller
	want(t, v.do("GET", "/api/afspraken", nil, nil), 200)                                                           // but reads it
	want(t, b.do("POST", "/api/afspraken/"+itoa(ag.Draft.ID)+"/vote", map[string]string{"choice": "ja"}, &ag), 200)
	if ag.Current == nil || ag.Current.Version != 1 || ag.Draft != nil {
		t.Fatalf("2 of 3 lids: accepted = %+v", ag)
	}
	// A stale base never overwrites.
	var conflict map[string]any
	if code := c.do("PUT", "/api/afspraken", map[string]any{"base": 0, "body": "anders"}, &conflict); code != 409 || conflict["error"] != "stale" {
		t.Fatalf("stale save = %d %v", code, conflict)
	}
	want(t, c.do("PUT", "/api/afspraken", map[string]any{"base": 1, "body": "Naam: van Cas."}, &ag), 200)
	want(t, a.do("POST", "/api/afspraken/"+itoa(ag.Draft.ID)+"/vote", map[string]string{"choice": "nee"}, nil), 200)
	want(t, b.do("POST", "/api/afspraken/"+itoa(ag.Draft.ID)+"/vote", map[string]string{"choice": "nee"}, &ag), 200)
	if ag.Current.Version != 1 || ag.Draft == nil || ag.Draft.Result != store.ResultRejected || len(ag.Versions) != 2 {
		t.Fatalf("rejected v2 = %+v", ag)
	}
	want(t, c.do("POST", "/api/afspraken/"+itoa(ag.Draft.ID)+"/vote", map[string]string{"choice": "ja"}, nil), 409) // decided
	// The band export carries the accepted version (never the rejected draft).
	if _, body, _ := a.raw("GET", "/api/band/export", nil, nil); true {
		files := zipFiles(t, body)
		if !strings.Contains(files["bandafspraken.txt"], "blijft bij de band") || strings.Contains(files["bandafspraken.txt"], "van Cas") ||
			!strings.Contains(files["index.json"], `"file": "bandafspraken.txt"`) {
			t.Errorf("export agreement: %q", files["bandafspraken.txt"])
		}
	}
	// Shown when someone leaves: the leaver (and later the oud-lid) reads it.
	var d depDoc
	want(t, c.do("POST", "/api/departures", map[string]any{}, &d), 200)
	want(t, c.do("GET", "/api/afspraken", nil, &ag), 200)
	if ag.Current == nil || !strings.Contains(ag.Current.Body, "blijft bij de band") {
		t.Fatalf("leaver reads = %+v", ag)
	}
}

// tickLearn ticks song on c's Leerlijst as Oefenen does: its item in the
// one list (PATCH /api/practice/work/{id}). 404 when c's list has no such song.
func tickLearn(t *testing.T, c *client, song int64, done bool) int {
	t.Helper()
	var p store.Practice
	want(t, c.do("GET", "/api/practice", nil, &p), 200)
	for _, it := range p.Work {
		if it.Learn != 0 && it.Song == song {
			return c.do("PATCH", "/api/practice/work/"+itoa(it.ID), map[string]bool{"done": done}, nil)
		}
	}
	return 404
}

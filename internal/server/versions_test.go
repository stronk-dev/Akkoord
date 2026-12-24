package server

import (
	"context"
	"encoding/json"
	"reflect"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Song versions (DESIGN §4b): Nieuwe versie, Maak dit de bandversie, Oude
// versies, Samenvoegen als versies and its undo, setlist pins, tiers.

type verDoc struct {
	ID          int64
	Rev         int64
	Body        string
	Title       string
	Versions    int
	BandVersion int64  `json:"band_version"`
	VersionOf   int64  `json:"version_of"`
	VersionName string `json:"version_name"`
}

type verList struct {
	Song     int64
	Band     int64
	Versions []store.Version
	Merges   []store.Merge
	Previous int64
	WasOld   bool `json:"was_old"`
}

func versionsOf(t *testing.T, c *client, song int64) verList {
	t.Helper()
	var l verList
	want(t, c.do("GET", "/api/songs/"+itoa(song)+"/versions", nil, &l), 200)
	return l
}

func newVerSong(t *testing.T, c *client, body string) verDoc {
	t.Helper()
	var d verDoc
	want(t, c.do("POST", "/api/songs", map[string]string{"body": body}, &d), 201)
	return d
}

func getVerSong(t *testing.T, c *client, id int64) verDoc {
	t.Helper()
	var d verDoc
	want(t, c.do("GET", "/api/songs/"+itoa(id), nil, &d), 200)
	return d
}

func TestVersionForkAndBandVersion(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Band")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	orig := "Title: Maybe in Time\nArtist: Penelope Road\n[Verse]\nC\nla la\n"
	s := newVerSong(t, a, orig)
	path := "/api/songs/" + itoa(s.ID)
	if l := versionsOf(t, a, s.ID); len(l.Versions) != 0 || l.Band != 0 {
		t.Fatalf("a new song has versions: %+v", l)
	}

	// Nieuwe versie on a stale base: nothing happens.
	want(t, a.do("POST", path+"/versions", map[string]any{"base": s.Rev + 99, "name": "Akoestisch"}, nil), 409)
	var f store.Version
	want(t, a.do("POST", path+"/versions", map[string]any{"base": s.Rev, "name": "Akoestisch"}, &f), 201)
	l := versionsOf(t, a, s.ID)
	if len(l.Versions) != 2 || !l.Versions[0].Band || l.Versions[0].Name != store.FirstVersionName || l.Versions[1].ID != f.ID || f.Name != "Akoestisch" || f.ForkRev != s.Rev {
		t.Fatalf("versions = %+v, fork = %+v", l, f)
	}
	band := l.Versions[0].ID
	// The fork is recorded as its first revision, kind fork.
	var revs []store.Revision
	a.do("GET", "/api/songs/"+itoa(f.ID)+"/revisions", nil, &revs)
	if len(revs) != 1 || revs[0].Kind != "fork" || !strings.Contains(revs[0].Label, "Nieuwe versie van "+store.FirstVersionName) {
		t.Fatalf("fork revisions = %+v", revs)
	}
	// The song still reads (and saves) its Bandversie, with its history.
	if d := getVerSong(t, a, s.ID); d.Body != orig || d.Rev != s.Rev || d.Versions != 2 || d.BandVersion != band {
		t.Fatalf("song after fork = %+v", d)
	}
	a.do("GET", path+"/revisions", nil, &revs)
	if len(revs) != 1 || revs[0].ID != s.Rev {
		t.Fatalf("song history = %+v", revs)
	}
	// The list shows the song once.
	var list []verDoc
	a.do("GET", "/api/songs", nil, &list)
	if len(list) != 1 || list[0].ID != s.ID || list[0].Versions != 2 {
		t.Fatalf("list = %+v", list)
	}

	// Editing the fork leaves the Bandversie alone; a stale base never overwrites.
	acoustic := "Title: Maybe in Time\nArtist: Penelope Road\n[Verse]\nAm\nla la (zacht)\n"
	var fd verDoc
	want(t, a.do("PUT", "/api/songs/"+itoa(f.ID), map[string]any{"body": acoustic, "base": f.Rev}, &fd), 200)
	want(t, b.do("PUT", "/api/songs/"+itoa(f.ID), map[string]any{"body": "overschreven", "base": f.Rev}, nil), 409)
	if d := getVerSong(t, a, f.ID); d.Body != acoustic || d.VersionOf != s.ID || d.VersionName != "Akoestisch" {
		t.Fatalf("fork = %+v", d)
	}
	if d := getVerSong(t, a, s.ID); d.Body != orig {
		t.Fatalf("band version changed by a fork edit: %q", d.Body)
	}
	// Saving the song by its id still saves the Bandversie.
	var sd verDoc
	want(t, a.do("PUT", path, map[string]any{"body": orig + "\n[Outro]\nC\n", "base": s.Rev}, &sd), 200)
	if d := getVerSong(t, a, band); d.Body != sd.Body || d.Rev != sd.Rev {
		t.Fatalf("band row = %+v, song = %+v", d, sd)
	}

	// Maak dit de bandversie: on a stale base nothing changes.
	want(t, b.do("PUT", path+"/band", map[string]any{"version": f.ID, "base": f.ID}, nil), 409)
	var mk verList
	want(t, a.do("PUT", path+"/band", map[string]any{"version": f.ID, "base": band}, &mk), 200)
	if mk.Band != f.ID || mk.Previous != band || mk.WasOld {
		t.Fatalf("make band = %+v", mk)
	}
	if d := getVerSong(t, a, s.ID); d.Body != acoustic || d.BandVersion != f.ID {
		t.Fatalf("song after make band = %+v", d)
	}
	old := versionsOf(t, a, s.ID).Versions
	if len(old) != 2 || old[0].ID != f.ID || old[1].ID != band || old[1].Old == 0 {
		t.Fatalf("Oude versies = %+v", old)
	}
	// The Bandversie never goes under Oude versies, nor is it deleted.
	want(t, a.do("PATCH", path+"/versions/"+itoa(f.ID), map[string]any{"old": true}, nil), 409)
	want(t, a.do("DELETE", path+"/versions/"+itoa(f.ID), nil, nil), 409)
	// History records it, on both versions.
	a.do("GET", path+"/revisions", nil, &revs)
	if revs[0].Kind != "version" || revs[0].Label != "Bandversie geworden" {
		t.Fatalf("band history = %+v", revs[0])
	}
	// A save on the old Bandversie's head through the song id is stale now.
	want(t, b.do("PUT", path, map[string]any{"body": "oud", "base": sd.Rev}, nil), 409)

	// Undo: the previous one back, out of Oude versies.
	want(t, a.do("PUT", path+"/band", map[string]any{"version": band, "base": f.ID, "retire": mk.WasOld}, &mk), 200)
	if d := getVerSong(t, a, s.ID); d.Body != sd.Body {
		t.Fatalf("after undo = %q", d.Body)
	}
	for _, v := range versionsOf(t, a, s.ID).Versions {
		if v.Old != 0 {
			t.Fatalf("after undo still old: %+v", v)
		}
	}
	// Rename, under Oude versies and back, delete.
	want(t, a.do("PATCH", path+"/versions/"+itoa(f.ID), map[string]any{"name": "  "}, nil), 400)
	want(t, a.do("PATCH", path+"/versions/"+itoa(f.ID), map[string]any{"name": "Unplugged", "old": true}, nil), 200)
	l = versionsOf(t, a, s.ID)
	if l.Versions[1].Name != "Unplugged" || l.Versions[1].Old == 0 {
		t.Fatalf("renamed = %+v", l.Versions)
	}
	want(t, a.do("DELETE", path+"/versions/"+itoa(f.ID), nil, nil), 200)
	if l := versionsOf(t, a, s.ID); len(l.Versions) != 1 {
		t.Fatalf("after delete = %+v", l.Versions)
	}
	// A version is no song: not in lists, not deletable or shareable as one.
	want(t, a.do("DELETE", "/api/songs/"+itoa(band), nil, nil), 404)
	if d := getVerSong(t, a, s.ID); d.Body != sd.Body {
		t.Fatal("deleting a version row by the song route deleted it")
	}
	want(t, a.do("POST", "/api/songs/"+itoa(band)+"/share", map[string]int{}, nil), 404)
	want(t, a.do("GET", "/api/songs/"+itoa(band)+"/versions", nil, nil), 404)
}

// mergeFixture: everything that can point at a song, on song from.
type mergeFixture struct {
	rec      recDoc
	track    trackDoc
	conv     int64
	setlist  int64
	played   int64
	token    string
	chapters json.RawMessage
}

func TestMergeVersionsAndUndo(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Band")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	into := newVerSong(t, a, "Title: Maybe in Time\nArtist: Penelope Road\n[Verse]\nC\nla\n")
	from := newVerSong(t, a, "Title: Maybe In Time!\nArtist: Penelope Road\n[Verse]\nDm\nanders\n")

	// On into: Bas's favourite take (so his favourite of from is dropped by the merge).
	recInto := recOnSong(t, a, into.ID, "Avond A")
	ch := recInto.Chapters[0].ID
	want(t, b.do("PUT", "/api/recordings/takes", map[string]any{"song": into.ID, "recording": recInto.ID, "chapter": ch}, nil), 200)
	want(t, a.do("PUT", "/api/recordings/refs", map[string]any{"song": into.ID, "recording": recInto.ID}, nil), 200)

	// On from: a session chapter, a track, a thread, a setlist item, a Gespeeld
	// entry, two favourites (one conflicting), the reference and a share link.
	var fx mergeFixture
	fx.rec = recOnSong(t, a, from.ID, "Avond B")
	fch := fx.rec.Chapters[0].ID
	want(t, a.do("PUT", "/api/recordings/takes", map[string]any{"song": from.ID, "recording": fx.rec.ID, "chapter": fch}, nil), 200)
	want(t, b.do("PUT", "/api/recordings/takes", map[string]any{"song": from.ID, "recording": fx.rec.ID, "chapter": fch}, nil), 200)
	want(t, a.do("PUT", "/api/recordings/refs", map[string]any{"song": from.ID, "recording": fx.rec.ID}, nil), 200)
	fx.track = upTrack(t, a, map[string]any{"name": "Origineel", "kind": "original", "song": from.ID})
	var cv struct{ ID int64 }
	want(t, a.do("POST", "/api/convs", map[string]any{"kind": "topic", "title": "Tempo", "song": from.ID, "text": "Sneller?"}, &cv), 201)
	fx.conv = cv.ID
	var sl struct{ ID int64 }
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Café", "items": []map[string]any{{"song": from.ID}, {"song": into.ID}}}, &sl), 201)
	fx.setlist = sl.ID
	var p store.Played
	want(t, a.do("POST", "/api/played", map[string]any{"day": "2026-12-01", "kind": "repetitie", "items": []map[string]any{{"song": from.ID}}}, &p), 201)
	fx.played = p.ID
	var link struct{ Token string }
	want(t, a.do("POST", "/api/songs/"+itoa(from.ID)+"/share", map[string]int{}, &link), 200)
	fx.token = link.Token
	var before recDoc
	a.do("GET", "/api/recordings/"+itoa(fx.rec.ID), nil, &before)

	// The preview counts everything and changes nothing.
	var pv struct {
		Counts             store.MergeCounts
		IntoName, FromName string `json:"-"`
		Into, From         map[string]any
	}
	want(t, a.do("GET", "/api/songs/"+itoa(into.ID)+"/merge?with="+itoa(from.ID), nil, &pv), 200)
	wantC := store.MergeCounts{Chapters: 1, Tracks: 1, Threads: 1, SetItems: 1, Played: 1, Favourites: 2, Refs: 1, ShareLinks: 1, Versions: 2}
	if pv.Counts != wantC {
		t.Fatalf("preview counts = %+v, want %+v", pv.Counts, wantC)
	}
	if l := versionsOf(t, a, into.ID); len(l.Versions) != 0 {
		t.Fatal("the preview changed the song")
	}
	want(t, a.do("GET", "/api/songs/"+itoa(into.ID)+"/merge?with="+itoa(into.ID), nil, nil), 409)

	// Merge.
	var res store.MergeResult
	want(t, a.do("POST", "/api/songs/"+itoa(into.ID)+"/merge", map[string]any{"with": from.ID, "into_name": "Studio", "from_name": "Live"}, &res), 200)
	if res.Version != from.ID || res.Counts.Chapters != 1 {
		t.Fatalf("merge = %+v", res)
	}
	var list []verDoc
	a.do("GET", "/api/songs", nil, &list)
	if len(list) != 1 || list[0].ID != into.ID || list[0].Versions != 2 {
		t.Fatalf("list after merge = %+v", list)
	}
	l := versionsOf(t, a, into.ID)
	if len(l.Versions) != 2 || l.Versions[0].Name != "Studio" || !l.Versions[0].Band || l.Versions[1].ID != from.ID || l.Versions[1].Name != "Live" || len(l.Merges) != 1 || !l.Merges[0].Undoable {
		t.Fatalf("versions after merge = %+v", l)
	}
	studio := l.Versions[0].ID
	// The old id answers as a version of the merged song (old URLs redirect).
	if d := getVerSong(t, a, from.ID); d.VersionOf != into.ID || d.VersionName != "Live" {
		t.Fatalf("old id = %+v", d)
	}
	// Every link moved and is tagged with the version.
	var r recDoc
	a.do("GET", "/api/recordings/"+itoa(fx.rec.ID), nil, &r)
	if r.Chapters[0].Song != into.ID || r.Chapters[0].Version != from.ID {
		t.Fatalf("chapter = %+v", r.Chapters[0])
	}
	a.do("GET", "/api/recordings/"+itoa(recInto.ID), nil, &r)
	if r.Chapters[0].Song != into.ID || r.Chapters[0].Version != studio {
		t.Fatalf("target chapter not tagged with its version: %+v", r.Chapters[0])
	}
	var tr struct {
		Song        int64
		Version     int64
		VersionName string `json:"version_name"`
	}
	a.do("GET", "/api/recordings/"+itoa(fx.track.ID), nil, &tr)
	if tr.Song != into.ID || tr.Version != from.ID || tr.VersionName != "Live" {
		t.Fatalf("track = %+v", tr)
	}
	var cw struct{ Conv store.Conv }
	a.do("GET", "/api/convs/"+itoa(fx.conv), nil, &cw)
	c := cw.Conv
	if c.Song != into.ID || c.Version != from.ID || c.VersionName != "Live" {
		t.Fatalf("thread = %+v", c)
	}
	var set struct{ Items []SetItem }
	a.do("GET", "/api/setlists/"+itoa(fx.setlist), nil, &set)
	if set.Items[0].Song != into.ID || set.Items[0].Version != from.ID || set.Items[1].Song != into.ID || set.Items[1].Version != 0 {
		t.Fatalf("setlist = %+v", set.Items)
	}
	a.do("GET", "/api/played/"+itoa(fx.played), nil, &p)
	if p.Items[0].Song != into.ID || p.Items[0].Version != from.ID {
		t.Fatalf("played = %+v", p.Items)
	}
	var takes []struct {
		Name      string
		Recording int64
	}
	a.do("GET", "/api/recordings/takes?song="+itoa(into.ID), nil, &takes)
	if len(takes) != 2 {
		t.Fatalf("favourites after merge = %+v", takes)
	}
	for _, tk := range takes {
		if tk.Name == "Bas" && tk.Recording != recInto.ID {
			t.Fatalf("Bas's favourite of the target was replaced: %+v", takes)
		}
	}
	// The share link moved too and still shows that version's scat.
	guest := newClient(t, ts.URL)
	var pub struct{ Title, Body string }
	want(t, guest.do("GET", "/api/s/"+fx.token, nil, &pub), 200)
	if pub.Title != "Maybe In Time!" || !strings.Contains(pub.Body, "Dm") {
		t.Fatalf("scat of the pinned version = %+v", pub)
	}
	var tags int
	st.DB.QueryRow(`SELECT count(*) FROM song_refs WHERE song_id = ?`, into.ID).Scan(&tags)
	if tags != 1 {
		t.Fatalf("refs on the merged song = %d", tags)
	}
	// A song with versions does not become a version of another.
	other := newVerSong(t, a, "Title: Ander\n")
	want(t, a.do("POST", "/api/songs/"+itoa(other.ID)+"/merge", map[string]any{"with": into.ID}, nil), 409)

	// Undo splits it back exactly.
	want(t, a.do("POST", "/api/merges/"+itoa(res.ID)+"/undo", nil, nil), 200)
	want(t, a.do("POST", "/api/merges/"+itoa(res.ID)+"/undo", nil, nil), 409)
	a.do("GET", "/api/songs", nil, &list)
	if len(list) != 3 {
		t.Fatalf("list after undo = %+v", list)
	}
	if d := getVerSong(t, a, into.ID); d.Versions != 0 || d.BandVersion != 0 {
		t.Fatalf("target after undo = %+v", d)
	}
	if d := getVerSong(t, a, from.ID); d.VersionOf != 0 || !strings.Contains(d.Body, "anders") {
		t.Fatalf("from after undo = %+v", d)
	}
	r = recDoc{}
	a.do("GET", "/api/recordings/"+itoa(fx.rec.ID), nil, &r)
	if !reflect.DeepEqual(r.Chapters, before.Chapters) {
		t.Fatalf("chapters after undo = %+v, before %+v", r.Chapters, before.Chapters)
	}
	r = recDoc{}
	a.do("GET", "/api/recordings/"+itoa(recInto.ID), nil, &r)
	if r.Chapters[0].Version != 0 {
		t.Fatalf("target chapter still tagged: %+v", r.Chapters[0])
	}
	tr, cw, set, p = struct {
		Song        int64
		Version     int64
		VersionName string `json:"version_name"`
	}{}, struct{ Conv store.Conv }{}, struct{ Items []SetItem }{}, store.Played{}
	a.do("GET", "/api/recordings/"+itoa(fx.track.ID), nil, &tr)
	a.do("GET", "/api/convs/"+itoa(fx.conv), nil, &cw)
	c = cw.Conv
	a.do("GET", "/api/setlists/"+itoa(fx.setlist), nil, &set)
	a.do("GET", "/api/played/"+itoa(fx.played), nil, &p)
	if tr.Song != from.ID || tr.Version != 0 || c.Song != from.ID || c.Version != 0 || set.Items[0].Song != from.ID || set.Items[0].Version != 0 ||
		p.Items[0].Song != from.ID || p.Items[0].Version != 0 {
		t.Fatalf("links after undo: track %+v thread %+v set %+v played %+v", tr, c, set.Items, p.Items)
	}
	takes = nil
	a.do("GET", "/api/recordings/takes?song="+itoa(from.ID), nil, &takes)
	if len(takes) != 2 {
		t.Fatalf("favourites of from after undo = %+v", takes)
	}
	takes = nil
	a.do("GET", "/api/recordings/takes?song="+itoa(into.ID), nil, &takes)
	if len(takes) != 1 || takes[0].Recording != recInto.ID {
		t.Fatalf("favourites of into after undo = %+v", takes)
	}
	st.DB.QueryRow(`SELECT count(*) FROM song_refs WHERE song_id IN (?, ?)`, into.ID, from.ID).Scan(&tags)
	if tags != 2 {
		t.Fatalf("refs after undo = %d", tags)
	}
	var target, ver int64
	st.DB.QueryRow(`SELECT target_id, coalesce(version_id, 0) FROM share_links WHERE kind = 'song'`).Scan(&target, &ver)
	if target != from.ID || ver != 0 {
		t.Fatalf("share link after undo = %d %d", target, ver)
	}
	var revs []store.Revision
	a.do("GET", "/api/songs/"+itoa(from.ID)+"/revisions", nil, &revs)
	if len(revs) < 3 || revs[0].Kind != "merge" || revs[1].Kind != "merge" {
		t.Fatalf("from history = %+v", revs)
	}
}

// recOnSong uploads a shared 600 s session with one chapter on song.
func recOnSong(t *testing.T, c *client, song int64, name string) recDoc {
	t.Helper()
	var rec recDoc
	data := fakeMP3(1000)
	c.do("POST", "/api/recordings", map[string]any{"name": name, "day": "2026-12-12", "size": len(data)}, &rec)
	chunk(c, rec.ID, 0, data)
	c.do("POST", "/api/recordings/"+itoa(rec.ID)+"/complete", nil, &rec)
	share(t, c, rec.ID)
	edit := map[string]any{"name": name, "day": "2026-12-12", "state": "draft", "duration": 600.0, "rev": rec.Rev,
		"chapters": []any{map[string]any{"start": 30, "end": 200, "title": "Maybe", "song": song}}}
	if code := c.do("PUT", "/api/recordings/"+itoa(rec.ID), edit, &rec); code != 200 {
		t.Fatalf("edit = %d", code)
	}
	return rec
}

func TestVersionTagsDefaultToBandVersion(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ws, _ := st.CreateWorkspace(context.Background(), "Band")
	a := joined(t, ts, st, ws, "Anna")
	s := newVerSong(t, a, "Title: Liedje\n[V]\nC\nla\n")
	var f store.Version
	want(t, a.do("POST", "/api/songs/"+itoa(s.ID)+"/versions", map[string]any{"base": s.Rev}, &f), 201)
	if f.Name != "Versie 2" {
		t.Fatalf("default name = %q", f.Name)
	}
	band := versionsOf(t, a, s.ID).Band
	// A newly linked chapter gets the Bandversie of now; a chosen one stays.
	rec := recOnSong(t, a, s.ID, "Avond")
	if rec.Chapters[0].Version != band {
		t.Fatalf("new link tag = %d, want %d", rec.Chapters[0].Version, band)
	}
	chs := []any{map[string]any{"id": rec.Chapters[0].ID, "start": 30, "end": 200, "title": "Liedje", "song": s.ID, "version": f.ID}}
	want(t, a.do("PUT", "/api/recordings/"+itoa(rec.ID), map[string]any{"name": "Avond", "day": "2026-12-12", "state": "draft", "duration": 600.0, "rev": rec.Rev, "chapters": chs}, &rec), 200)
	if rec.Chapters[0].Version != f.ID {
		t.Fatalf("chosen tag = %d", rec.Chapters[0].Version)
	}
	// A client that does not send the tag keeps it.
	chs = []any{map[string]any{"id": rec.Chapters[0].ID, "start": 30, "end": 200, "title": "Liedje", "song": s.ID}}
	want(t, a.do("PUT", "/api/recordings/"+itoa(rec.ID), map[string]any{"name": "Avond", "day": "2026-12-12", "state": "draft", "duration": 600.0, "rev": rec.Rev, "chapters": chs}, &rec), 200)
	if rec.Chapters[0].Version != f.ID {
		t.Fatalf("tag lost on a save without it: %d", rec.Chapters[0].Version)
	}
	// A thread can name a version.
	var cv store.Conv
	want(t, a.do("POST", "/api/convs", map[string]any{"kind": "topic", "title": "Akkoorden", "song": s.ID, "version": f.ID}, &cv), 201)
	var got struct{ Conv store.Conv }
	a.do("GET", "/api/convs/"+itoa(cv.ID), nil, &got)
	if got.Conv.Version != f.ID || got.Conv.VersionName != "Versie 2" {
		t.Fatalf("thread version = %+v", got.Conv)
	}
	// The draft outlives its chart. Reject the explicit stale tag, but
	// keep accepting an intentional whole-song topic.
	want(t, a.do("DELETE", "/api/songs/"+itoa(s.ID)+"/versions/"+itoa(f.ID), nil, nil), 200)
	want(t, a.do("POST", "/api/threads", map[string]any{"title": "Inzet", "song": s.ID, "version": f.ID}, nil), 404)
	var whole store.Conv
	want(t, a.do("POST", "/api/threads", map[string]any{"title": "Overal", "song": s.ID}, &whole), 201)
	if whole.Song != s.ID || whole.Version != 0 {
		t.Fatalf("whole-song thread = %+v", whole)
	}
}

func TestSetlistPinsVersion(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Band")
	a := joined(t, ts, st, ws, "Anna")
	s := newVerSong(t, a, "Title: Een\n[V]\nC\nla\n")
	o := newVerSong(t, a, "Title: Twee\n")
	var f store.Version
	want(t, a.do("POST", "/api/songs/"+itoa(s.ID)+"/versions", map[string]any{"base": s.Rev, "name": "Kort"}, &f), 201)
	// A version of another song is refused.
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "X", "items": []map[string]any{{"song": o.ID, "version": f.ID}}}, nil), 400)
	var sl struct {
		ID    int64
		Rev   int64
		Items []SetItem
	}
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Gig", "items": []map[string]any{{"song": s.ID, "version": f.ID}, {"song": s.ID}, {"song": o.ID}}}, &sl), 201)
	if sl.Items[0].Version != f.ID || sl.Items[1].Version != 0 {
		t.Fatalf("items = %+v", sl.Items)
	}
	// A single request for the appointment preview resolves both kinds.
	var detail struct {
		Names map[int64]string `json:"version_names"`
	}
	want(t, a.do("GET", "/api/setlists/"+itoa(sl.ID), nil, &detail), 200)
	if len(detail.Names) != 2 || detail.Names[f.ID] != "Kort" || detail.Names[s.ID] != "Origineel" {
		t.Fatalf("setlist version names = %+v", detail.Names)
	}
	// Played from it: the pinned item is that version, the other the Bandversie.
	var p store.Played
	want(t, a.do("POST", "/api/played", map[string]any{"day": "2026-12-02", "kind": "optreden", "setlist": sl.ID,
		"items": []map[string]any{{"song": s.ID, "version": f.ID}, {"song": o.ID}}}, &p), 201)
	band := versionsOf(t, a, s.ID).Band
	if p.Items[0].Version != f.ID || p.Items[0].Revision != f.Rev || p.Items[1].Version != 0 {
		t.Fatalf("played = %+v (band %d)", p.Items, band)
	}
	// Old items (no version) keep working: the song's id reads the Bandversie.
	if d := getVerSong(t, a, s.ID); !strings.Contains(d.Body, "Een") {
		t.Fatalf("song = %+v", d)
	}
}

func TestVersionsTiers(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Band")
	other, _ := st.CreateWorkspace(ctx, "Ander")
	a := joined(t, ts, st, ws, "Anna")
	inv := joined(t, ts, st, ws, "Ingrid")
	fan := joined(t, ts, st, ws, "Fan")
	x := joined(t, ts, st, other, "X")
	setTierDB(t, st, a, store.TierLid)
	setTierDB(t, st, inv, store.TierInvaller)
	setTierDB(t, st, fan, store.TierAanhang)
	s := newVerSong(t, a, "Title: Een\n[V]\nC\nla\n")
	path := "/api/songs/" + itoa(s.ID)
	var f store.Version
	want(t, inv.do("POST", path+"/versions", map[string]any{"base": s.Rev, "name": "Invaller"}, &f), 201)
	// Aanhang sees no song and so no version; another band neither.
	want(t, fan.do("GET", path+"/versions", nil, nil), 403)
	want(t, fan.do("GET", "/api/songs/"+itoa(f.ID), nil, nil), 403)
	want(t, x.do("GET", path+"/versions", nil, nil), 404)
	want(t, x.do("GET", "/api/songs/"+itoa(f.ID), nil, nil), 404)
	want(t, x.do("POST", path+"/versions", map[string]any{"base": s.Rev}, nil), 404)
	// Oude versies are deleted by a lid.
	want(t, inv.do("DELETE", path+"/versions/"+itoa(f.ID), nil, nil), 403)
	want(t, a.do("DELETE", path+"/versions/"+itoa(f.ID), nil, nil), 200)
}

// Deleting a version a set pinned (J10, W69): the delete first names the
// sets; once confirmed, the set keeps the pin as gone (its name, never a
// silent swap to the Bandversie), and a remark keeps the version's name.
func TestDeleteVersionKeepsPinsAndRemarks(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Band")
	a := joined(t, ts, st, ws, "Anna")
	s := newVerSong(t, a, "Title: Nachtbus\n[V]\nE\nelektrisch licht\n")
	var f store.Version
	want(t, a.do("POST", "/api/songs/"+itoa(s.ID)+"/versions", map[string]any{"base": s.Rev, "name": "Akoestisch"}, &f), 201)
	type item struct {
		Song    int64
		Version int64
		Gone    *struct {
			ID   int64
			Name string
		}
	}
	var sl struct {
		ID, Rev int64
		Items   []item
	}
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Donderdag", "items": []map[string]any{{"song": s.ID, "version": f.ID}, {"song": s.ID}}}, &sl), 201)
	var cv store.Conv
	want(t, a.do("POST", "/api/convs", map[string]any{"kind": "topic", "title": "Geen solo", "song": s.ID, "version": f.ID}, &cv), 201)
	path := "/api/songs/" + itoa(s.ID) + "/versions/" + itoa(f.ID)
	want(t, a.do("PATCH", path, map[string]any{"old": true}, nil), 200)

	// Unconfirmed: refused, naming the set, nothing changed.
	var pinned struct {
		Sets []struct {
			ID   int64
			Name string
		}
	}
	want(t, a.do("DELETE", path, nil, &pinned), 409)
	if len(pinned.Sets) != 1 || pinned.Sets[0].ID != sl.ID || pinned.Sets[0].Name != "Donderdag" {
		t.Fatalf("pinned sets = %+v", pinned)
	}
	if l := versionsOf(t, a, s.ID); len(l.Versions) != 2 {
		t.Fatalf("an unconfirmed delete removed the version: %+v", l.Versions)
	}

	want(t, a.do("DELETE", path+"?confirm=1", nil, nil), 200)
	var got struct {
		Rev   int64
		Items []item
	}
	want(t, a.do("GET", "/api/setlists/"+itoa(sl.ID), nil, &got), 200)
	if got.Items[0].Version != 0 || got.Items[0].Gone == nil || got.Items[0].Gone.ID != f.ID || got.Items[0].Gone.Name != "Akoestisch" || got.Rev <= sl.Rev {
		t.Fatalf("pin after delete = %+v rev %d (was %d)", got.Items[0], got.Rev, sl.Rev)
	}
	if got.Items[1].Gone != nil {
		t.Fatalf("the following item got a gone mark: %+v", got.Items[1])
	}
	// The song's versions name what is gone, for a sheet opened from the set.
	var vl struct {
		Gone []struct {
			ID   int64
			Name string
		}
	}
	want(t, a.do("GET", "/api/songs/"+itoa(s.ID)+"/versions", nil, &vl), 200)
	if len(vl.Gone) != 1 || vl.Gone[0].ID != f.ID || vl.Gone[0].Name != "Akoestisch" {
		t.Fatalf("versions gone = %+v", vl.Gone)
	}
	// The remark keeps the version's name, marked gone; it no longer links the chart.
	var th struct{ Conv store.Conv }
	want(t, a.do("GET", "/api/convs/"+itoa(cv.ID), nil, &th), 200)
	if th.Conv.VersionName != "Akoestisch" || !th.Conv.VersionGone || th.Conv.Version != 0 {
		t.Fatalf("remark after delete = version %d name %q gone %v", th.Conv.Version, th.Conv.VersionName, th.Conv.VersionGone)
	}

	// Saving the set keeps the mark; picking another version clears it.
	body := map[string]any{"name": "Donderdag", "rev": got.Rev, "items": []map[string]any{{"song": s.ID, "gone": map[string]any{"id": f.ID, "name": "Akoestisch"}}, {"song": s.ID}}}
	want(t, a.do("PUT", "/api/setlists/"+itoa(sl.ID), body, &got), 200)
	if got.Items[0].Gone == nil || got.Items[0].Gone.Name != "Akoestisch" {
		t.Fatalf("save dropped the gone mark: %+v", got.Items[0])
	}
	band, rev := versionsOf(t, a, s.ID).Band, got.Rev
	got.Items = nil
	body = map[string]any{"name": "Donderdag", "rev": rev, "items": []map[string]any{{"song": s.ID, "version": band, "gone": map[string]any{"id": f.ID, "name": "Akoestisch"}}, {"song": s.ID}}}
	want(t, a.do("PUT", "/api/setlists/"+itoa(sl.ID), body, &got), 200)
	if got.Items[0].Gone != nil || got.Items[0].Version != band {
		t.Fatalf("a new pick kept the gone mark: %+v", got.Items[0])
	}
}

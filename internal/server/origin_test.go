package server

import (
	"context"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

type originDoc struct {
	ID         int64
	Kind       string
	Origin     string
	Master     bool
	Visibility string
}

func originOf(t *testing.T, c *client, id int64) originDoc {
	t.Helper()
	var d originDoc
	if code := c.do("GET", "/api/recordings/"+itoa(id), nil, &d); code != 200 {
		t.Fatalf("get %d = %d", id, code)
	}
	return d
}

// Every recording knows where it comes from: an evening, the studio, an idea,
// home, a lesson or the original. Defaults follow the kind, mismatches are
// refused, a lesson never reaches the band, and lids pick a master.
func TestRecordingOrigins(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Een")
	a := joined(t, ts, st, ws, "Anna")
	inv := joined(t, ts, st, ws, "Ivo")
	setTierDB(t, st, inv, store.TierInvaller)
	song, _ := mkSong(t, a, "Title: Zomerlied\n\n[Couplet]\nC G\nla la\n")
	gig := mkEvent(t, a, "2026-12-16", "avond", "optreden")

	for _, c := range []struct {
		meta map[string]any
		want string
	}{
		{map[string]any{"name": "Repetitie"}, "repetitie"},
		{map[string]any{"name": "Optreden", "part": "avond", "event": gig.ID}, "optreden"},
		{map[string]any{"name": "Jam", "origin": "jam"}, "jam"},
		{map[string]any{"name": "Thuis", "kind": "home", "song": song}, "thuis"},
		{map[string]any{"name": "Riff", "kind": "home"}, "idee"},
		{map[string]any{"name": "Studio", "kind": "home", "song": song, "origin": "studio"}, "studio"},
		{map[string]any{"name": "Bas", "kind": "stem", "song": song, "stem_group": "grp12345", "stem_label": "Bas"}, "studio"},
		{map[string]any{"name": "Origineel", "kind": "original", "song": song}, "referentie"},
		{map[string]any{"name": "Backing", "kind": "backing", "song": song}, ""},
	} {
		rec := upTrack(t, a, c.meta)
		if got := originOf(t, a, rec.ID); got.Origin != c.want {
			t.Fatalf("%v: origin %q, want %q", c.meta, got.Origin, c.want)
		}
	}
	for _, bad := range []map[string]any{
		{"origin": "podcast"},
		{"origin": "idee"},
		{"kind": "home", "origin": "jam"},
		{"kind": "original", "song": song, "origin": "thuis"},
		{"kind": "backing", "song": song, "origin": "idee"},
		{"kind": "home", "origin": "referentie"},
	} {
		bad["name"], bad["day"], bad["size"] = "x", "2026-12-16", 10
		if code := a.do("POST", "/api/recordings", bad, nil); code != 400 {
			t.Fatalf("create %v = %d, want 400", bad, code)
		}
	}

	// A lesson stays personal: it cannot be shared, nor turned into one once shared.
	les := upTrack(t, a, map[string]any{"name": "Les", "kind": "home", "song": song, "origin": "les"})
	if code := a.do("POST", "/api/recordings/"+itoa(les.ID)+"/share", map[string]any{"band": true}, nil); code != 400 {
		t.Fatalf("share a lesson = %d, want 400", code)
	}
	if originOf(t, a, les.ID).Visibility != "private" {
		t.Fatal("the lesson reached the band")
	}
	idea := upTrack(t, a, map[string]any{"name": "Idee", "kind": "home"})
	want(t, a.do("POST", "/api/recordings/"+itoa(idea.ID)+"/share", map[string]any{"band": true}, nil), 200)
	if code := a.do("PUT", "/api/recordings/"+itoa(idea.ID)+"/track", map[string]any{"kind": "home", "origin": "les"}, nil); code != 400 {
		t.Fatalf("a shared recording became a lesson = %d", code)
	}
	// Putting the idea under a song keeps it an idea unless asked otherwise.
	want(t, a.do("PUT", "/api/recordings/"+itoa(idea.ID)+"/track", map[string]any{"kind": "home", "song": song}, nil), 200)
	if got := originOf(t, a, idea.ID); got.Origin != "idee" {
		t.Fatalf("idea under a song: %q", got.Origin)
	}
	want(t, a.do("PUT", "/api/recordings/"+itoa(idea.ID)+"/track", map[string]any{"kind": "home", "song": song, "origin": "thuis"}, nil), 200)
	if got := originOf(t, a, idea.ID); got.Origin != "thuis" {
		t.Fatalf("origin changed: %q", got.Origin)
	}

	// Master: lids only, only what the band hears.
	if code := inv.do("PUT", "/api/recordings/"+itoa(idea.ID)+"/master", map[string]any{"master": true}, nil); code != 403 {
		t.Fatalf("invaller master = %d, want 403", code)
	}
	if code := a.do("PUT", "/api/recordings/"+itoa(les.ID)+"/master", map[string]any{"master": true}, nil); code != 400 {
		t.Fatalf("private master = %d, want 400", code)
	}
	var d originDoc
	if code := a.do("PUT", "/api/recordings/"+itoa(idea.ID)+"/master", map[string]any{"master": true}, &d); code != 200 || !d.Master {
		t.Fatalf("master = %d %+v", code, d)
	}
	var lib struct {
		Rows []struct {
			ID     int64
			Origin string
			Master bool
		}
	}
	want(t, a.do("GET", "/api/recordings/library?kind=alles&group=flat", nil, &lib), 200)
	found := false
	for _, r := range lib.Rows {
		if r.ID == idea.ID {
			found = r.Master && r.Origin == "thuis"
		}
	}
	if !found {
		t.Fatalf("library row lacks origin or master: %+v", lib.Rows)
	}
	d = originDoc{}
	want(t, a.do("PUT", "/api/recordings/"+itoa(idea.ID)+"/master", map[string]any{"master": false}, &d), 200)
	if d.Master {
		t.Fatal("master not cleared")
	}
}

func TestDefaultOrigin(t *testing.T) {
	for _, c := range []struct {
		kind, ev string
		song     bool
		want     string
	}{
		{"session", "", false, "repetitie"}, {"session", "optreden", false, "optreden"}, {"", "repetitie", false, "repetitie"},
		{"home", "", true, "thuis"}, {"home", "", false, "idee"}, {"stem", "", true, "studio"},
		{"original", "", true, "referentie"}, {"backing", "", true, ""}, {"karaoke", "", true, ""},
	} {
		if got := store.DefaultOrigin(c.kind, c.song, c.ev); got != c.want {
			t.Errorf("DefaultOrigin(%q,%v,%q) = %q, want %q", c.kind, c.song, c.ev, got, c.want)
		}
		if got := store.DefaultOrigin(c.kind, c.song, c.ev); !store.OriginFits(c.kind, got) {
			t.Errorf("default %q does not fit %q", got, c.kind)
		}
	}
}

// A session's origin follows to its takes; a take copies it when published.
func TestTakesShareTheirOrigin(t *testing.T) {
	f := newTakeFixture(t)
	f.publish(t)
	take := f.takes(t)[f.src.Chapters[0].ID].Take
	if got := originOf(t, f.b, take); got.Origin != "repetitie" {
		t.Fatalf("take origin %q", got.Origin)
	}
	want(t, f.a.do("PUT", f.path+"/track", map[string]any{"origin": "soundcheck"}, nil), 200)
	if got := originOf(t, f.b, take); got.Origin != "soundcheck" {
		t.Fatalf("take origin after the source changed: %q", got.Origin)
	}
	if code := f.a.do("PUT", f.path+"/track", map[string]any{"origin": "studio"}, nil); code != 400 {
		t.Fatalf("a session made studio = %d", code)
	}
}

// Knip aanpassen: from the take, the source's uploader moves only that
// chapter's edges; only that take gets new audio, in place, with its
// comments and favourites. A chapter changed but not published stays so.
func TestTakeRecut(t *testing.T) {
	f := newTakeFixture(t)
	a, b, c := f.a, f.b, f.c
	delete(f.chapter(2), "omit")
	f.save(t)
	f.publish(t)
	pubs := f.takes(t)
	first, second := pubs[f.src.Chapters[0].ID].Take, pubs[f.src.Chapters[2].ID].Take
	if first == 0 || second == 0 {
		t.Fatalf("publication %+v", pubs)
	}
	tPath := "/api/recordings/" + itoa(first)
	want(t, b.do("POST", tPath+"/comments", map[string]any{"at": 0.7, "body": "hier"}, nil), 201)
	var tk recDoc
	b.do("GET", tPath, nil, &tk)
	want(t, b.do("PUT", "/api/recordings/takes", map[string]any{"song": f.song, "recording": first, "chapter": tk.Chapters[0].ID}, nil), 200)
	var tw recDoc
	b.do("GET", "/api/recordings/"+itoa(second), nil, &tw)

	// The other published chapter changes in the source, unpublished.
	f.chapter(2)["end"] = 2.8
	f.save(t)
	if f.takes(t)[f.src.Chapters[2].ID].State != "changed" {
		t.Fatal("setup: second chapter not changed")
	}

	var rc recutView
	if code := a.do("GET", tPath+"/recut", nil, &rc); code != 200 {
		t.Fatalf("recut view = %d", code)
	}
	if rc.Source != f.src.ID || rc.Rev != f.src.Rev || rc.Duration != 3 || rc.Chapter.ID != f.src.Chapters[0].ID ||
		rc.Chapter.Start != 0.2 || rc.Chapter.End != 1 || rc.PrevEnd != 0 || rc.NextStart != 1.2 || rc.Chapter.Song != f.song {
		t.Fatalf("recut view %+v", rc)
	}
	var refusal map[string]string
	if code := b.do("GET", tPath+"/recut", nil, &refusal); code != 403 || refusal["uploader"] != "Anna" {
		t.Fatalf("band member recut = %d %v", code, refusal)
	}
	if code := c.do("POST", tPath+"/recut", map[string]any{"rev": rc.Rev, "start": 0.2, "end": 1.1}, nil); code != 403 {
		t.Fatalf("helper recut = %d", code)
	}
	if code := a.do("POST", f.path+"/recut", nil, nil); code != 400 {
		t.Fatalf("recut on a source = %d", code)
	}
	if code := a.do("POST", tPath+"/recut", map[string]any{"rev": rc.Rev - 1, "start": 0.2, "end": 1.1}, nil); code != 409 {
		t.Fatalf("stale recut = %d", code)
	}
	if code := a.do("POST", tPath+"/recut", map[string]any{"rev": rc.Rev, "start": 0.2, "end": 1.3}, nil); code != 400 {
		t.Fatalf("past the neighbour = %d", code)
	}

	var res struct {
		State  string
		Render []string
		Job    *jobView
		Rev    int64
		Take   int64
	}
	if code := a.do("POST", tPath+"/recut", map[string]any{"rev": rc.Rev, "start": 0.2, "end": 1.1}, &res); code != 200 {
		t.Fatalf("recut = %d", code)
	}
	if res.State != "queued" || res.Take != first || res.Rev != rc.Rev+1 || res.Job == nil || res.Job.Chapter != rc.Chapter.ID {
		t.Fatalf("recut result %+v", res)
	}
	f.jobs.waitIdle()

	var after recDoc
	b.do("GET", tPath, nil, &after)
	if after.ID != first || after.Rev <= tk.Rev || after.Chapters[0].ID != tk.Chapters[0].ID || after.Chapters[0].End != 0.9 {
		t.Fatalf("recut take %+v (was %+v)", after, tk)
	}
	var tw2 recDoc
	b.do("GET", "/api/recordings/"+itoa(second), nil, &tw2)
	if tw2.Rev != tw.Rev {
		t.Fatalf("the other take changed: rev %d -> %d", tw.Rev, tw2.Rev)
	}
	pubs = f.takes(t)
	if pubs[f.src.Chapters[0].ID].State != "published" || pubs[f.src.Chapters[2].ID].State != "changed" {
		t.Fatalf("publication after recut %+v", pubs)
	}
	var cms []RecCommentView
	if b.do("GET", tPath+"/comments", nil, &cms); len(cms) != 1 || cms[0].Body != "hier" {
		t.Fatalf("comments after recut %+v", cms)
	}
	var favs []struct{ Recording int64 }
	if b.do("GET", "/api/recordings/takes?song="+itoa(f.song), nil, &favs); len(favs) != 1 || favs[0].Recording != first {
		t.Fatalf("favourite after recut %+v", favs)
	}

	// The source is gone: the take stays, the recut cannot.
	want(t, a.do("DELETE", f.path, nil, nil), 204)
	if code := a.do("GET", tPath+"/recut", nil, nil); code != 410 {
		t.Fatalf("recut without a source = %d", code)
	}
}

func TestRenameUnlinkedTake(t *testing.T) {
	f := newTakeFixture(t)
	delete(f.chapter(2), "omit")
	f.save(t)
	f.publish(t)
	pubs := f.takes(t)
	path := "/api/recordings/" + itoa(pubs[f.src.Chapters[2].ID].Take)
	var before, after recDoc
	want(t, f.b.do("GET", path, nil, &before), 200)
	var rc recutView
	want(t, f.a.do("GET", path+"/recut", nil, &rc), 200)
	rename := map[string]any{"rev": rc.Rev, "title": "Jam in F"}
	want(t, f.b.do("POST", path+"/recut", rename, nil), 403)
	want(t, f.c.do("POST", path+"/recut", rename, nil), 403)
	want(t, f.a.do("POST", path+"/recut", map[string]any{"rev": rc.Rev, "title": "  "}, nil), 400)
	linked := "/api/recordings/" + itoa(pubs[f.src.Chapters[0].ID].Take)
	want(t, f.a.do("POST", linked+"/recut", rename, nil), 400)
	want(t, f.a.do("POST", path+"/recut", rename, nil), 200)
	want(t, f.a.do("POST", path+"/recut", rename, nil), 409)
	want(t, f.b.do("GET", path, nil, &after), 200)
	want(t, f.a.do("GET", path+"/recut", nil, &rc), 200)
	if after.ID != before.ID || after.Rev <= before.Rev || after.Chapters[0].Title != "Jam in F" || rc.Chapter.Title != "Jam in F" || after.Duration != before.Duration || rc.Chapter.Song != 0 {
		t.Fatalf("renamed take %+v chapter %+v", after, rc.Chapter)
	}
	f.a.do("GET", f.path, nil, &f.src)
	f.chapter(2)["end"] = 2.8
	f.save(t)
	rename["rev"] = f.src.Rev
	want(t, f.a.do("POST", path+"/recut", rename, nil), 409)
}

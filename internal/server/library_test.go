package server

import (
	"encoding/json"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

type libDoc struct {
	Rows []struct {
		ID         int64
		Name       string
		Subtitle   string
		Song       int64
		Day        string
		Take       bool
		Batch      int64
		Visibility string
		Group      string
		Reference  bool
		Kept       bool
		Archived   bool
		State      string
		UploadedBy string `json:"uploaded_by"`
		Duration   float64
	}
	Total    int
	Count    int
	Next     int
	Archived int
	Groups   map[string]struct {
		Count      int
		Takes      int
		UploadedBy string `json:"uploaded_by"`
		Text       string
		Title      string
		Day        string
		Archived   bool
		ArchivedBy string `json:"archived_by"`
		Batches    []struct {
			ID         int64
			UploadedBy string `json:"uploaded_by"`
			Text       string
		}
		Recordings []struct {
			ID          int64
			Visibility  string
			Edit        bool
			Published   int
			Unpublished int
			Changed     int
		}
	}
	Hits map[string]struct {
		Hit *struct{ K string }
		T   *float64
	}
}

func lib(t *testing.T, c *client, q string) (libDoc, string) {
	t.Helper()
	var raw json.RawMessage
	if code := c.do("GET", "/api/recordings/library?"+q, nil, &raw); code != 200 {
		t.Fatalf("library?%s = %d %s", q, code, raw)
	}
	var d libDoc
	if err := json.Unmarshal(raw, &d); err != nil {
		t.Fatal(err)
	}
	return d, string(raw)
}

func ids(d libDoc) []int64 {
	out := []int64{}
	for _, r := range d.Rows {
		out = append(out, r.ID)
	}
	return out
}

// The Opnames library: paged, filtered, sorted and grouped on the server;
// a private source is never in a band list (not for a bandmate, not under
// any kind or filter), only in its uploader's and helpers' "bronnen".
func TestLibrary(t *testing.T) {
	f := newTakeFixture(t)
	a, b, c := f.a, f.b, f.c // Cor helps with Anna's source
	f.chapter(2)["omit"] = false
	f.save(t)
	var res publishResult
	if code := a.do("POST", f.path+"/publish", map[string]any{"rev": f.src.Rev, "text": "Lekker gespeeld"}, &res); code != 200 {
		t.Fatalf("publish = %d", code)
	}
	f.jobs.waitIdle()
	pubs := f.takes(t)
	t1, t2 := pubs[f.src.Chapters[0].ID].Take, pubs[f.src.Chapters[2].ID].Take
	if t1 == 0 || t2 == 0 {
		t.Fatalf("takes %+v", pubs)
	}
	// 30 band recordings by Bas over a few days, for paging and sorting.
	data := fakeMP3(1000)
	var band []int64
	for i := range 30 {
		var r struct{ ID int64 }
		b.do("POST", "/api/recordings", map[string]any{"name": fmt.Sprintf("Opname %02d", i), "day": fmt.Sprintf("2026-11-%02d", 1+i%20), "size": len(data)}, &r)
		chunk(b, r.ID, 0, data)
		b.do("POST", "/api/recordings/"+itoa(r.ID)+"/complete", nil, nil)
		share(t, b, r.ID)
		band = append(band, r.ID)
	}
	f.jobs.waitIdle()

	// Privacy: the source is nowhere for Bas, whatever he asks.
	for _, q := range []string{"", "kind=band", "kind=takes", "kind=bronnen", "kind=alles", "kind=alles&archived=all", "kind=alles&group=flat",
		"kind=alles&group=song", "kind=alles&q=Repetitie", "kind=alles&q=Geheim", "kind=alles&uploader=" + itoa(meID(a)), "kind=alles&song=" + itoa(f.song)} {
		d, raw := lib(t, b, q+"&limit=500")
		for _, id := range ids(d) {
			if id == f.src.ID {
				t.Fatalf("Bas sees the source in library?%s", q)
			}
		}
		for _, leak := range []string{`"source`, "Geheim"} {
			if strings.Contains(raw, leak) {
				t.Fatalf("library?%s leaks %s: %s", q, leak, raw)
			}
		}
	}
	// The uploader and the helper find it under their sources, never in the band's lists.
	for _, who := range []*client{a, c} {
		if d, _ := lib(t, who, "kind=bronnen"); d.Total != 1 || d.Count != 1 || d.Rows[0].ID != f.src.ID || d.Rows[0].Visibility != "private" {
			t.Fatalf("bronnen %+v", d)
		}
		for _, k := range []string{"band", "takes"} {
			for _, id := range ids(func() libDoc { d, _ := lib(t, who, "kind="+k+"&limit=500"); return d }()) {
				if id == f.src.ID {
					t.Fatalf("the source is in the band's list (%s)", k)
				}
			}
		}
	}
	if d, _ := lib(t, a, "kind=bronnen&q=Repetitie"); d.Total != 1 {
		t.Fatalf("the uploader finds her source by name: %+v", d)
	}

	// Paging: 32 rows in pages of 10 make the whole list once, in order.
	all, _ := lib(t, b, "group=flat&limit=500")
	if all.Total != 32 || len(all.Rows) != 32 || all.Next != 0 {
		t.Fatalf("all: total %d rows %d next %d", all.Total, len(all.Rows), all.Next)
	}
	var paged []int64
	for off := 0; ; {
		d, _ := lib(t, b, "group=flat&limit=10&offset="+itoa(int64(off)))
		if d.Total != 32 {
			t.Fatalf("total %d", d.Total)
		}
		paged = append(paged, ids(d)...)
		if d.Next == 0 {
			break
		}
		off = d.Next
	}
	if fmt.Sprint(paged) != fmt.Sprint(ids(all)) {
		t.Fatalf("pages %v != %v", paged, ids(all))
	}
	// Newest day first; sort by name; by length.
	for i := 1; i < len(all.Rows); i++ {
		if all.Rows[i-1].Day < all.Rows[i].Day {
			t.Fatalf("not newest first: %s before %s", all.Rows[i-1].Day, all.Rows[i].Day)
		}
	}
	byName, _ := lib(t, b, "group=flat&sort=name&limit=500")
	for i := 1; i < len(byName.Rows); i++ {
		if strings.ToLower(byName.Rows[i-1].Name) > strings.ToLower(byName.Rows[i].Name) {
			t.Fatalf("not by name: %q before %q", byName.Rows[i-1].Name, byName.Rows[i].Name)
		}
	}
	if d, _ := lib(t, b, "group=flat&sort=name&dir=desc&limit=1"); d.Rows[0].Name != "Twee" { // Twee > Opname 29 > Een
		t.Fatalf("name desc first %q", d.Rows[0].Name)
	}

	// Grouped by night: the two takes together, in the order of the night, with their batch inside.
	ses, raw := lib(t, b, "limit=500")
	var at int
	for i, r := range ses.Rows {
		if r.ID == t1 {
			at = i
		}
	}
	if ses.Rows[at].ID != t1 || ses.Rows[at+1].ID != t2 || ses.Rows[at].Group != ses.Rows[at+1].Group || ses.Rows[at].Group != "n2026-12-12__0" {
		t.Fatalf("sessie rows %s", raw)
	}
	g := ses.Groups[ses.Rows[at].Group]
	if g.Count != 2 || g.Takes != 2 || g.UploadedBy != "Anna" || g.Text != "Lekker gespeeld" || g.Day != "2026-12-12" ||
		len(g.Batches) != 1 || g.Batches[0].UploadedBy != "Anna" || g.Batches[0].Text != "Lekker gespeeld" || len(g.Recordings) != 0 {
		t.Fatalf("sessie group %+v", g)
	}
	// Takes by song: the song's take under the song's group with its title.
	bySong, _ := lib(t, b, "kind=takes&group=song")
	if bySong.Total != 2 || bySong.Rows[0].ID != t1 || bySong.Groups["s"+itoa(f.song)].Title != "Een" || bySong.Rows[1].Group != "s0" {
		t.Fatalf("per song %+v", bySong)
	}

	// Filters.
	if d, _ := lib(t, b, "song="+itoa(f.song)); d.Total != 1 || d.Rows[0].ID != t1 {
		t.Fatalf("song filter %+v", d)
	}
	if d, _ := lib(t, b, "uploader="+itoa(meID(a))); d.Total != 1 || d.Count != 2 {
		t.Fatalf("uploader filter %+v", d)
	}
	if d, _ := lib(t, b, "from=2026-11-05&to=2026-11-06&group=flat"); d.Total != 4 {
		t.Fatalf("period filter %+v", d)
	}
	if d, _ := lib(t, b, "batch="+itoa(ses.Rows[at].Batch)); d.Count != 2 {
		t.Fatalf("batch filter %+v", d)
	}
	// The sessie page's list: its takes in the order of the night, nothing else.
	var bl []struct{ ID int64 }
	if code := b.do("GET", "/api/recordings?batch="+itoa(ses.Rows[at].Batch), nil, &bl); code != 200 || len(bl) != 2 || bl[0].ID != t1 || bl[1].ID != t2 {
		t.Fatalf("GET ?batch: %d %+v (want %d, %d)", code, bl, t1, t2)
	}
	b.do("PUT", "/api/recordings/refs", map[string]any{"song": f.song, "recording": t1}, nil)
	b.do("PUT", "/api/recordings/"+itoa(band[3])+"/keep", map[string]any{"kept": true}, nil)
	if d, _ := lib(t, b, "flag=ref"); d.Total != 1 || d.Rows[0].ID != t1 || !d.Rows[0].Reference {
		t.Fatalf("reference filter %+v", d)
	}
	if d, _ := lib(t, b, "flag=kept"); d.Total != 1 || d.Rows[0].ID != band[3] || !d.Rows[0].Kept {
		t.Fatalf("kept filter %+v", d)
	}
	// Search: the global search's matcher (a marker of the take), with where it matched.
	if d, _ := lib(t, b, "q="+url.QueryEscape("solo")); d.Total != 1 || d.Rows[0].ID != t1 || d.Hits[itoa(t1)].T == nil || d.Hits[itoa(t1)].Hit == nil || d.Hits[itoa(t1)].Hit.K != "search.marker" {
		t.Fatalf("search %+v", d)
	}
	if d, _ := lib(t, b, "q=x"); d.Count != 32 {
		t.Fatalf("one letter does not search: %d", d.Total)
	}

	// Nothing archives by age: a very old night is in the list like any other.
	f.st.DB.Exec(`UPDATE recordings SET day = '2020-01-01' WHERE id IN (?, ?)`, band[0], band[3])
	d, _ := lib(t, b, "limit=500")
	if d.Archived != 0 || d.Total != 22 {
		t.Fatalf("old is not archived: total %d archived %d", d.Total, d.Archived)
	}
	// Archived by hand: out of the list, counted, under archived=only with who did it; band[3] is kept, so per row it stays.
	if code := b.do("PUT", "/api/recordings/archive", map[string]any{"night": "n2020-01-01__0", "archived": true}, nil); code != 200 {
		t.Fatalf("archive = %d", code)
	}
	if d, _ := lib(t, b, "limit=500"); d.Archived != 1 || d.Total != 21 {
		t.Fatalf("the archived night is counted, not listed: total %d archived %d", d.Total, d.Archived)
	}
	if d, _ := lib(t, b, "archived=only"); d.Total != 1 || len(d.Rows) != 2 || !d.Groups["n2020-01-01__0"].Archived || d.Groups["n2020-01-01__0"].ArchivedBy != "Bas" {
		t.Fatalf("archived=only %+v", d)
	}
	if d, _ := lib(t, b, "archived=all&limit=500"); d.Total != 22 || d.Rows[len(d.Rows)-1].Group != "n2020-01-01__0" {
		t.Fatalf("archived=all puts the archive last: %+v", d.Total)
	}
	if d, _ := lib(t, b, "group=flat&limit=500"); d.Total != 31 {
		t.Fatalf("flat: the kept one of the archived night stays, the other goes: %d", d.Total)
	}
	if d, _ := lib(t, b, "group=flat&archived=only&limit=500"); d.Total != 2 {
		t.Fatalf("flat archived=only %d", d.Total)
	}
	// Terughalen.
	b.do("PUT", "/api/recordings/archive", map[string]any{"night": "n2020-01-01__0", "archived": false}, nil)
	if d, _ := lib(t, b, "limit=500"); d.Archived != 0 || d.Total != 22 {
		t.Fatalf("back: %d %d", d.Total, d.Archived)
	}
}

// Sessions are nights: every recording the viewer sees belongs to exactly one
// (day, part, event), sources and takes from any uploader together, and the
// library pages by night without splitting one.
func TestLibrarySessions(t *testing.T) {
	f := newTakeFixture(t)
	a, b, c := f.a, f.b, f.c
	f.chapter(2)["omit"] = false
	f.save(t)
	if code := a.do("POST", f.path+"/publish", map[string]any{"rev": f.src.Rev, "text": "Lekker gespeeld"}, nil); code != 200 {
		t.Fatalf("publish = %d", code)
	}
	f.jobs.waitIdle()
	data := fakeMP3(1000)
	mk := func(who *client, name, day string, shareIt bool) int64 {
		var r struct{ ID int64 }
		who.do("POST", "/api/recordings", map[string]any{"name": name, "day": day, "size": len(data)}, &r)
		chunk(who, r.ID, 0, data)
		who.do("POST", "/api/recordings/"+itoa(r.ID)+"/complete", nil, nil)
		if shareIt {
			share(t, who, r.ID)
		}
		return r.ID
	}
	// Bas recorded the same night on his phone and shared it whole; Cor has a private round on another night, with no takes.
	bas := mk(b, "Telefoon Bas", "2026-12-12", true)
	cor := mk(c, "Eigen Cor", "2026-12-05", false)
	for i := range 12 {
		mk(b, fmt.Sprintf("Avond %02d", i), fmt.Sprintf("2026-10-%02d", 1+i%6), true)
	}
	f.jobs.waitIdle()

	// Every recording a member sees is in exactly one night, and paging by night covers them all once.
	for _, who := range []*client{a, b, c} {
		flat, _ := lib(t, who, "kind=alles&group=flat&archived=all&limit=500")
		want := map[int64]bool{}
		for _, id := range ids(flat) {
			want[id] = true
		}
		got := map[int64]string{}
		nights := map[string]bool{}
		for off := 0; ; {
			d, raw := lib(t, who, "kind=alles&archived=all&limit=3&offset="+itoa(int64(off)))
			if len(d.Groups) > 3 {
				t.Fatalf("a page of 3 nights holds %d", len(d.Groups))
			}
			for _, r := range d.Rows {
				if k, dup := got[r.ID]; dup {
					t.Fatalf("%d twice (%s)", r.ID, k)
				}
				if nights[r.Group] {
					t.Fatalf("night %s split over pages", r.Group)
				}
				got[r.ID] = r.Group
				if r.Group != "n"+r.Day+"__0" {
					t.Fatalf("row %d key %s on %s", r.ID, r.Group, r.Day)
				}
				if g, ok := d.Groups[r.Group]; !ok || g.Count < 1 {
					t.Fatalf("no group for %s: %s", r.Group, raw)
				}
			}
			for k := range d.Groups {
				nights[k] = true
			}
			if d.Next == 0 {
				break
			}
			off = d.Next
		}
		if len(got) != len(want) {
			t.Fatalf("paged %d recordings, flat %d", len(got), len(want))
		}
		for id := range want {
			if _, ok := got[id]; !ok {
				t.Fatalf("%d in no night", id)
			}
		}
	}

	// One night for 12 December: Anna's takes and Bas's whole recording; the source only for Anna and Cor.
	night := func(who *client) (libDoc, string) {
		return lib(t, who, "kind=alles&archived=all&night=n2026-12-12__0")
	}
	d, raw := night(b)
	g := d.Groups["n2026-12-12__0"]
	if d.Total != 1 || g.Count != 3 || g.Takes != 2 || len(g.Recordings) != 1 || g.Recordings[0].ID != bas || !g.Recordings[0].Edit ||
		!strings.Contains(g.UploadedBy, "Anna") || !strings.Contains(g.UploadedBy, "Bas") {
		t.Fatalf("Bas's night: %s", raw)
	}
	for _, id := range ids(d) {
		if id == f.src.ID {
			t.Fatal("Bas sees the source in the night")
		}
	}
	if strings.Contains(raw, "Geheim") {
		t.Fatalf("the night leaks the source: %s", raw)
	}
	d, raw = night(a)
	g = d.Groups["n2026-12-12__0"]
	if g.Count != 4 || len(g.Recordings) != 2 {
		t.Fatalf("Anna's night: %s", raw)
	}
	for _, s := range g.Recordings {
		if (s.ID == f.src.ID && (!s.Edit || s.Visibility != "private" || s.Published != 2 || s.Unpublished != 0)) || (s.ID == bas && s.Edit) {
			t.Fatalf("Anna's source in her night: %+v", s)
		}
	}
	// Cor helps: he sees the source in the night (and may edit it); his own round is a night of its own, only his.
	d, _ = night(c)
	if g := d.Groups["n2026-12-12__0"]; g.Count != 4 {
		t.Fatalf("Cor's night %+v", g)
	}
	if d, _ := lib(t, c, "kind=alles&night=n2026-12-05__0"); d.Total != 1 || d.Rows[0].ID != cor || d.Groups["n2026-12-05__0"].Takes != 0 ||
		len(d.Groups["n2026-12-05__0"].Recordings) != 1 || d.Groups["n2026-12-05__0"].Recordings[0].Unpublished != 0 {
		t.Fatalf("Cor's round %+v", d)
	}
	for _, who := range []*client{a, b} {
		if d, _ := lib(t, who, "kind=alles&night=n2026-12-05__0"); d.Total != 0 || len(d.Rows) != 0 {
			t.Fatalf("another's private round is no night: %+v", d)
		}
	}
	// Changed since publishing: the source's song moved, the night says so to Anna.
	f.chapter(0)["end"] = 0.9
	f.save(t)
	if d, _ := night(a); func() bool {
		for _, s := range d.Groups["n2026-12-12__0"].Recordings {
			if s.ID == f.src.ID {
				return s.Changed != 1
			}
		}
		return true
	}() {
		t.Fatalf("changed count %+v", d.Groups)
	}
}

// Archiving a session is by hand: any lid archives a night and anyone brings
// it back. Its takes leave the band's lists (the song panel, Luisteren and
// Meespelen read GET /api/recordings) except a favourite, a kept one or the
// reference; nothing is deleted and nothing archives by age.
func TestNightArchive(t *testing.T) {
	f := newTakeFixture(t)
	a, b := f.a, f.b
	var twee struct{ ID int64 }
	a.do("POST", "/api/songs", map[string]string{"body": "Title: Twee\n\n[Intro]\nG\n"}, &twee)
	f.chapter(2)["omit"] = false
	f.chapter(2)["song"] = twee.ID
	f.save(t)
	if code := a.do("POST", f.path+"/publish", map[string]any{"rev": f.src.Rev}, nil); code != 200 {
		t.Fatalf("publish = %d", code)
	}
	f.jobs.waitIdle()
	pubs := f.takes(t)
	t1, t2 := pubs[f.src.Chapters[0].ID].Take, pubs[f.src.Chapters[2].ID].Take
	var tk struct {
		Chapters []struct{ ID string }
	}
	b.do("GET", "/api/recordings/"+itoa(t1), nil, &tk)
	if code := b.do("PUT", "/api/recordings/takes", map[string]any{"song": f.song, "recording": t1, "chapter": tk.Chapters[0].ID}, nil); code != 200 {
		t.Fatalf("favourite = %d", code)
	}
	listed := func(c *client) map[int64]bool {
		var l []struct {
			ID       int64
			Archived bool
		}
		c.do("GET", "/api/recordings", nil, &l)
		out := map[int64]bool{}
		for _, r := range l {
			out[r.ID] = r.Archived
		}
		return out
	}
	// No age rule: years old, nothing kept, still listed.
	f.st.DB.Exec(`UPDATE recordings SET day = '2019-03-01' WHERE id IN (?, ?, ?)`, f.src.ID, t1, t2)
	if l := listed(b); len(l) != 2 || l[t1] || l[t2] {
		t.Fatalf("old takes are listed, not archived: %+v", l)
	}
	night := "n2019-03-01__0"
	// Only someone who sees the night archives it; nonsense is no night.
	for _, n := range []string{"n2019-03-02__0", "x", "n2019-03-01__0'--"} {
		if code := b.do("PUT", "/api/recordings/archive", map[string]any{"night": n, "archived": true}, nil); code != 404 {
			t.Fatalf("archive %q = %d", n, code)
		}
	}
	if code := b.do("PUT", "/api/recordings/archive", map[string]any{"night": night}, nil); code != 400 {
		t.Fatalf("archive without archived = %d", code)
	}
	if code := b.do("PUT", "/api/recordings/archive", map[string]any{"night": night, "archived": true}, nil); code != 200 {
		t.Fatalf("archive = %d", code)
	}
	// The favourite stays (marked), the other take leaves the lists; the per-song library agrees.
	if l := listed(b); len(l) != 1 || !l[t1] {
		t.Fatalf("after archiving: %+v", l)
	}
	if d, _ := lib(t, b, "kind=takes&group=song"); len(d.Rows) != 1 || d.Rows[0].ID != t1 {
		t.Fatalf("per song after archiving %+v", d)
	}
	if d, _ := lib(t, b, "song="+itoa(twee.ID)+"&group=flat"); d.Total != 0 {
		t.Fatalf("the song filter still finds the archived take %+v", d)
	}
	// Nothing deleted: the take, its audio and the sessie page are all there.
	if code := b.do("GET", "/api/recordings/"+itoa(t2), nil, nil); code != 200 {
		t.Fatalf("archived take = %d", code)
	}
	if code, _, _ := b.raw("GET", "/api/recordings/"+itoa(t2)+"/audio", nil, nil); code != 200 {
		t.Fatalf("archived take's audio: %d", code)
	}
	var tb struct{ Batch int64 }
	b.do("GET", "/api/recordings/"+itoa(t2), nil, &tb)
	var bl []struct{ ID int64 }
	if b.do("GET", "/api/recordings?batch="+itoa(tb.Batch), nil, &bl); len(bl) != 2 {
		t.Fatalf("the sessie page keeps its takes: %+v", bl)
	}
	// The reference spares a take too.
	b.do("PUT", "/api/recordings/refs", map[string]any{"song": twee.ID, "recording": t2}, nil)
	if l := listed(b); len(l) != 2 {
		t.Fatalf("the reference stays linked: %+v", l)
	}
	b.do("DELETE", "/api/recordings/refs?song="+itoa(twee.ID), nil, nil)
	// Anyone brings it back.
	if code := a.do("PUT", "/api/recordings/archive", map[string]any{"night": night, "archived": false}, nil); code != 200 {
		t.Fatalf("terughalen = %d", code)
	}
	if l := listed(b); len(l) != 2 || l[t1] || l[t2] {
		t.Fatalf("back: %+v", l)
	}
}

// Verder werken and Archief in Opnames → Liedjes (S88): flag=edit lists only
// the sources the viewer uploaded or helps with (an upload in progress only
// for its uploader), with what of them is not shared yet; archived=only lists
// a night only to someone who sees one of its recordings.
func TestLibraryUnfinishedAndArchive(t *testing.T) {
	f := newTakeFixture(t)
	a, b, c := f.a, f.b, f.c
	// Anna's cut: one piece for a song, not published yet.
	d, _ := lib(t, a, "kind=alles&group=sessie&flag=edit")
	if len(d.Rows) != 1 || d.Rows[0].ID != f.src.ID || d.Rows[0].State != "draft" {
		t.Fatalf("Anna's own unfinished source: %+v", d.Rows)
	}
	night := d.Rows[0].Group
	g := d.Groups[night]
	if len(g.Recordings) != 1 || !g.Recordings[0].Edit || g.Recordings[0].Unpublished != 1 {
		t.Fatalf("what of it is not shared yet: %+v", g.Recordings)
	}
	// Her helper sees it too; a bandmate sees none of it.
	if d, _ := lib(t, c, "kind=alles&group=sessie&flag=edit"); len(d.Rows) != 1 || d.Rows[0].ID != f.src.ID {
		t.Fatalf("the helper's list: %+v", d.Rows)
	}
	if d, raw := lib(t, b, "kind=alles&group=sessie&flag=edit"); d.Total != 0 || len(d.Rows) != 0 || strings.Contains(raw, "Repetitie") {
		t.Fatalf("a bandmate sees someone's draft: %s", raw)
	}
	// An upload that broke off: only its uploader's.
	var up struct{ ID int64 }
	a.do("POST", "/api/recordings", map[string]any{"name": "Onderweg", "day": "2026-12-20", "size": 4000}, &up)
	d, _ = lib(t, a, "kind=alles&group=sessie&flag=edit")
	found := false
	for _, r := range d.Rows {
		found = found || r.ID == up.ID && r.State == "uploading"
	}
	if !found {
		t.Fatalf("Anna's interrupted upload is not listed: %+v", d.Rows)
	}
	for _, cl := range []*client{b, c} {
		if d, _ := lib(t, cl, "kind=alles&group=sessie&flag=edit"); slicesContain(ids(d), up.ID) {
			t.Fatalf("someone else's upload in progress leaked: %+v", d.Rows)
		}
	}
	// A take is never a draft to continue.
	f.publish(t)
	if d, _ := lib(t, a, "kind=alles&group=flat&flag=edit"); len(d.Rows) != 2 {
		t.Fatalf("flag=edit holds only sources: %+v", d.Rows)
	}
	// Archief: a night that holds only Anna's private round never reaches Bas.
	f.st.DB.Exec(`DELETE FROM recordings WHERE source_rev > 0`)
	if code := a.do("PUT", "/api/recordings/archive", map[string]any{"night": night, "archived": true}, nil); code != 200 {
		t.Fatalf("archive = %d", code)
	}
	if d, _ := lib(t, a, "kind=alles&group=sessie&archived=only"); d.Total != 1 || !d.Groups[night].Archived || d.Groups[night].ArchivedBy != "Anna" {
		t.Fatalf("Anna's archive: %+v", d)
	}
	if d, raw := lib(t, b, "kind=alles&group=sessie&archived=only"); d.Total != 0 || strings.Contains(raw, night) {
		t.Fatalf("Bas sees an archived night with only a private round: %s", raw)
	}
	// An archived night's draft is not a draft to continue.
	if d, _ := lib(t, a, "kind=alles&group=sessie&flag=edit"); slicesContain(ids(d), f.src.ID) {
		t.Fatalf("an archived night's source in Verder werken: %+v", d.Rows)
	}
}

func slicesContain(l []int64, id int64) bool {
	for _, x := range l {
		if x == id {
			return true
		}
	}
	return false
}

// Take strips draw a waveform thumbnail from the take's stored peaks; the
// library hands it out only with rows it already lists for that member.
func TestLibraryThumbs(t *testing.T) {
	f := newTakeFixture(t)
	a, b := f.a, f.b
	var res publishResult
	if code := a.do("POST", f.path+"/publish", map[string]any{"rev": f.src.Rev}, &res); code != 200 {
		t.Fatalf("publish = %d", code)
	}
	f.jobs.waitIdle()
	take := f.takes(t)[f.src.Chapters[0].ID].Take
	if _, err := f.st.DB.Exec(`UPDATE recordings SET peaks_json='[0,20,0,40]' WHERE id IN (?,?)`, take, f.src.ID); err != nil {
		t.Fatal(err)
	}
	_, raw := lib(t, b, "kind=alles&group=flat&limit=500")
	var d struct {
		Rows []struct {
			ID    int64
			Thumb []int
		}
	}
	json.Unmarshal([]byte(raw), &d)
	found := false
	for _, r := range d.Rows {
		if r.ID == f.src.ID {
			t.Fatal("the private source is listed")
		}
		if r.ID == take {
			found = len(r.Thumb) == 2 && r.Thumb[0] == 49 && r.Thumb[1] == 99
		}
	}
	if !found {
		t.Fatalf("take thumb missing: %s", raw)
	}
	// A take the server rendered has no overview: the coarsest peak file stands in.
	if _, err := f.st.DB.Exec(`UPDATE recordings SET peaks_json='[]', peak_rate=8000 WHERE id=?`, take); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(f.dir, itoa(take)+".peaks.4096"), []byte{0x00, 0x20, 0xc0, 0x00}, 0o600); err != nil {
		t.Fatal(err)
	}
	_, raw = lib(t, b, "kind=alles&group=flat&limit=500")
	d.Rows = nil
	json.Unmarshal([]byte(raw), &d)
	for _, r := range d.Rows {
		if r.ID == take && (len(r.Thumb) != 2 || r.Thumb[0] != 49 || r.Thumb[1] != 99) {
			t.Fatalf("thumb from the peak file: %v", r.Thumb)
		}
	}
}

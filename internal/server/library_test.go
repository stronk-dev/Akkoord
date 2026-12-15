package server

import (
	"encoding/json"
	"fmt"
	"net/url"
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
		UploadedBy string `json:"uploaded_by"`
		Duration   float64
	}
	Total  int
	Next   int
	Groups map[string]struct {
		Count      int
		UploadedBy string `json:"uploaded_by"`
		Text       string
		Title      string
		Day        string
	}
	Hits map[string]struct {
		Hit string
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
		if d, _ := lib(t, who, "kind=bronnen"); d.Total != 1 || d.Rows[0].ID != f.src.ID || d.Rows[0].Visibility != "private" {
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

	// Grouped by sessie: the two takes together, in the order of the night, under their batch.
	ses, raw := lib(t, b, "limit=500")
	var at int
	for i, r := range ses.Rows {
		if r.ID == t1 {
			at = i
		}
	}
	if ses.Rows[at].ID != t1 || ses.Rows[at+1].ID != t2 || ses.Rows[at].Group != ses.Rows[at+1].Group || !strings.HasPrefix(ses.Rows[at].Group, "b") {
		t.Fatalf("sessie rows %s", raw)
	}
	g := ses.Groups[ses.Rows[at].Group]
	if g.Count != 2 || g.UploadedBy != "Anna" || g.Text != "Lekker gespeeld" || g.Day != "2026-12-12" {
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
	if d, _ := lib(t, b, "uploader="+itoa(meID(a))); d.Total != 2 {
		t.Fatalf("uploader filter %+v", d)
	}
	if d, _ := lib(t, b, "from=2026-11-05&to=2026-11-06&group=flat"); d.Total != 4 {
		t.Fatalf("period filter %+v", d)
	}
	if d, _ := lib(t, b, "batch="+itoa(ses.Rows[at].Batch)); d.Total != 2 {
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
	if d, _ := lib(t, b, "q="+url.QueryEscape("solo")); d.Total != 1 || d.Rows[0].ID != t1 || d.Hits[itoa(t1)].T == nil {
		t.Fatalf("search %+v", d)
	}
	if d, _ := lib(t, b, "q=x"); d.Total != 32 {
		t.Fatalf("one letter does not search: %d", d.Total)
	}

	// The archive: old and not kept is out of the list, under archived=only.
	f.st.DB.Exec(`UPDATE recordings SET day = '2020-01-01' WHERE id IN (?, ?)`, band[0], band[3])
	if d, _ := lib(t, b, "archived=only"); d.Total != 1 || d.Rows[0].ID != band[0] || !d.Rows[0].Archived {
		t.Fatalf("archive %+v", d)
	}
	if d, _ := lib(t, b, "limit=500"); d.Total != 31 {
		t.Fatalf("without the archive %d", d.Total)
	}
	if d, _ := lib(t, b, "archived=all&limit=500"); d.Total != 32 {
		t.Fatalf("with the archive %d", d.Total)
	}
}

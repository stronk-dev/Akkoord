package server

import (
	"context"
	"io"
	"net/http"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// A medley (E88) is consecutive songs played as one slot: a song carries
// "join" when it runs on from the song before it, and the first song may carry
// the medley's name. The server keeps both, and drops a mark that cannot apply
// (at the top, after a break, on a break) so a stale mark never shows as fact.
func TestSetlistMedley(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Kade")
	a := joined(t, ts, st, ws, "Sanne")
	ids := make([]int64, 3)
	for i, title := range []string{"Zomerregen", "Lantaarn", "Kademuur"} {
		var s struct{ ID int64 }
		if a.do("POST", "/api/songs", map[string]string{"body": "Title: " + title + "\nKey: G\n[Verse]\nG C"}, &s) != 201 {
			t.Fatal("song")
		}
		ids[i] = s.ID
	}
	items := []map[string]any{
		{"song": ids[0], "join": true, "medley": "top"},      // at the top: no run-on, no medley
		{"break": true, "join": true},                        // a break never runs on
		{"song": ids[0], "medley": "  Hollandse medley  ", "transpose": 2},
		{"song": ids[1], "join": true, "capo": 3},
		{"song": ids[2], "join": true, "medley": "inside"}, // a name inside a medley goes
		{"break": true},
		{"song": ids[1], "join": true}, // after a break
	}
	var d struct {
		ID    int64
		Rev   int64
		Items []map[string]any
	}
	if c := a.do("POST", "/api/setlists", map[string]any{"name": "Vrijdag", "items": items}, &d); c != 201 {
		t.Fatal(c)
	}
	var got struct{ Items []map[string]any }
	if a.do("GET", "/api/setlists/"+strconv.FormatInt(d.ID, 10), nil, &got) != 200 {
		t.Fatal("get")
	}
	want := []string{"song", "break", "song medley=Hollandse medley", "song join", "song join", "break", "song"}
	for i, it := range got.Items {
		s := "song"
		if it["break"] == true {
			s = "break"
		}
		if it["join"] == true {
			s += " join"
		}
		if m, ok := it["medley"].(string); ok {
			s += " medley=" + m
		}
		if s != want[i] {
			t.Fatalf("item %d: %q, want %q (%v)", i, s, want[i], got.Items)
		}
	}
	if got.Items[2]["transpose"] != float64(2) || got.Items[3]["capo"] != float64(3) {
		t.Fatalf("each song keeps its own gig settings: %v", got.Items)
	}
}

// The gig brief and the personal brief show a medley as one numbered slot,
// its songs in order with their own key; no lyrics on either (rule 1).
func TestBriefMedleySlot(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "De Band")
	a := joined(t, ts, st, ws, "Anneloes")
	one, _ := mkSong(t, a, "Title: Nachtbus\nKey: G\n\n[Couplet]\nG D\nvlinderkoorts in de stille straat\n")
	two, _ := mkSong(t, a, "Title: Lantaarn\nKey: A\n\n[Couplet]\nA E\nmaanzaadbrood en kaneel\n")
	three, _ := mkSong(t, a, "Title: Kademuur\nKey: D\n\n[Couplet]\nD A\nzilverspoor langs de gracht\n")
	var sl struct{ ID int64 }
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Winterset", "items": []any{
		map[string]any{"song": one},
		map[string]any{"song": two, "medley": "Hollandse medley"},
		map[string]any{"song": three, "join": true, "transpose": 2},
		map[string]any{"break": true},
		map[string]any{"song": one},
	}}, &sl), 201)
	day := time.Now().AddDate(0, 0, 10).Format("2006-01-02")
	var ev store.Event
	want(t, a.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "optreden", "start": "20:30", "place": "De Zaal", "setlist": sl.ID}, &ev), 201)
	base := "/api/planner/events/" + itoa(ev.ID) + "/briefs"
	type link struct{ Path string }
	var full, personal link
	want(t, a.do("POST", base, map[string]bool{"setlist": true}, &full), 201)
	want(t, a.do("POST", base, map[string]any{"person": map[string]any{"name": "Vera", "role": "drums"}}, &personal), 201)
	get := func(p string) string {
		t.Helper()
		res, err := http.Get(ts.URL + p)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		b, _ := io.ReadAll(res.Body)
		if res.StatusCode != 200 {
			t.Fatalf("%s = %d", p, res.StatusCode)
		}
		return string(b)
	}
	page := get(full.Path)
	set := page[strings.Index(page, `<ol class="set">`):]
	set = set[:strings.Index(set, `</ol>`)]
	if strings.Count(set, "<li>") != 3 || !strings.Contains(set, "<li>Medley · Hollandse medley: Lantaarn → Kademuur</li>") {
		t.Fatalf("brief set = %s", set)
	}
	page = get(personal.Path)
	over := page[strings.Index(page, `<ol class="over">`):]
	over = over[:strings.Index(over, `</ol>`)]
	if strings.Count(over, "<li>") != 3 || !strings.Contains(over, `Medley · Hollandse medley:</b> <a href="#s2">Lantaarn</a>`) || !strings.Contains(over, ` → <a href="#s3">Kademuur</a> <span>· E</span>`) {
		t.Fatalf("personal overview = %s", over)
	}
	for _, w := range []string{`<h3>2. Lantaarn</h3><p class="meta medley">Medley, 1 van 2`, `<h3>2. Kademuur</h3><p class="meta medley">Medley, 2 van 2`, `<h3>3. Nachtbus</h3>`} {
		if !strings.Contains(page, w) {
			t.Fatalf("personal page lacks %q:\n%s", w, page)
		}
	}
	for _, no := range []string{"vlinderkoorts", "maanzaadbrood", "zilverspoor"} {
		if strings.Contains(page, no) {
			t.Fatalf("personal page leaks %q", no)
		}
	}
}

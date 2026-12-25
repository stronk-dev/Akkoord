package server

import (
	"context"
	"io"
	"net/http"
	"net/http/cookiejar"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Achter de hand on the personal brief (W84, I15 R4): the evening's reserve
// (the band's list with the set's own adds, minus its leave-outs, the songs
// on the set and songs on Niet meer) follows the set on a personal link, by
// title, each as a scat sheet like the set's songs (rule 1), not counted in
// the set. The venue's brief and the date without a set never show it.
func TestPersonalBriefReserve(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Band")
	a := joined(t, ts, st, ws, "Anneloes")
	set, _ := mkSong(t, a, "Title: Nachtbus\nKey: G\nTempo: 128\n\n[Couplet]\nG D\nvlinderkoorts in de stille straat\n")
	haven, _ := mkSong(t, a, "Title: Havenlicht\nKey: D\nTempo: 96\n\n[Intro]\nD A\nzilvermeeuw boven het dok\n")
	zout, _ := mkSong(t, a, "Title: Zoutwater\nKey: E\n\n[Intro]\nE\n")
	kerst, _ := mkSong(t, a, "Title: Akkerlied\nKey: C\n\n[Refrein]\nC F\nsneeuwklokje in de wei\n")
	oud, _ := mkSong(t, a, "Title: Oud nummer\nKey: A\n\n[Intro]\nA\n")
	for _, id := range []int64{set, haven, zout, oud} {
		want(t, a.do("PUT", "/api/setlists/reserve/"+itoa(id), nil, nil), 204)
	}
	if _, err := st.DB.Exec(`UPDATE songs SET status='nietmeer', archived_at=1 WHERE id=?`, oud); err != nil {
		t.Fatal(err)
	}
	var sl struct{ ID int64 }
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Winterset", "items": []any{map[string]any{"song": set}},
		"reserve": map[string]any{"add": []int64{kerst}, "skip": []int64{zout}}}, &sl), 201)
	day := time.Now().AddDate(0, 0, 10).Format("2006-01-02")
	var ev store.Event
	want(t, a.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "optreden", "start": "20:30", "place": "De Zaal", "setlist": sl.ID}, &ev), 201)
	base := "/api/planner/events/" + itoa(ev.ID) + "/briefs"
	var ruben, tess, venue struct{ Path string }
	want(t, a.do("POST", base, map[string]any{"person": map[string]any{"name": "Ruben", "role": "gitaar"}}, &ruben), 201)
	want(t, a.do("POST", base, map[string]any{"person": map[string]any{"name": "Tess", "role": "zang", "lyrics": true}}, &tess), 201)
	want(t, a.do("POST", base, map[string]any{"setlist": true}, &venue), 201)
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

	page := get(ruben.Path)
	head := strings.Index(page, `<h2 id="reserve">Achter de hand</h2>`)
	if head < 0 {
		t.Fatalf("Ruben's brief has no Achter de hand:\n%s", page)
	}
	res := page[head:]
	// By title: Akkerlied (tonight only) before Havenlicht; key and tempo; the scat sheet's sections and chords.
	ak, hv := strings.Index(res, "Akkerlied"), strings.Index(res, "Havenlicht")
	if ak < 0 || hv < 0 || ak > hv || !strings.Contains(res, "96 bpm") || !strings.Contains(res, "telt niet mee") ||
		!strings.Contains(res, `id="r1"`) || !strings.Contains(res, `id="r2"`) || !strings.Contains(res, "Refrein") || !strings.Contains(res, "Intro") {
		t.Fatalf("the reserve part of the brief:\n%s", res)
	}
	// Left out tonight, on the set, on Niet meer: not there; never the words.
	for _, no := range []string{"Zoutwater", "Oud nummer", "Nachtbus", "zilvermeeuw", "sneeuwklokje", "vlinderkoorts"} {
		if strings.Contains(res, no) {
			t.Fatalf("the reserve part shows %q:\n%s", no, res)
		}
	}
	// The set's own numbering is untouched: one song in the set.
	if strings.Contains(page, "2. Havenlicht") || strings.Contains(page, "2. Akkerlied") || !strings.Contains(page, "1. Nachtbus") {
		t.Fatalf("the reserve is counted in the set:\n%s", page)
	}

	// Met echte tekst (W85, rule 1's one exception): that link alone shows the reserve's own words too,
	// once Tess taps Songtekst tonen in her browser (W91, brieftext.go); before that, scat there too.
	if tp := get(tess.Path); strings.Contains(tp, "zilvermeeuw") || !strings.Contains(tp, `class="gate"`) {
		t.Fatalf("Tess's ticked link shows the text before the tap:\n%s", tp)
	}
	jar, _ := cookiejar.New(nil)
	c := &http.Client{Jar: jar}
	for _, m := range []string{"POST", "GET"} {
		p := tess.Path
		if m == "POST" {
			p += "/tekst"
		}
		req, _ := http.NewRequest(m, ts.URL+p, nil)
		req.Header.Set("User-Agent", browserUA)
		res, err := c.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		b, _ := io.ReadAll(res.Body)
		res.Body.Close()
		if tp := string(b); m == "GET" && !strings.Contains(tp[max(strings.Index(tp, `id="reserve"`), 0):], "zilvermeeuw") {
			t.Fatalf("Tess's ticked link lacks the reserve's text:\n%s", tp)
		}
	}

	// The venue's brief: the set's titles, no reserve.
	vp := get(venue.Path)
	if !strings.Contains(vp, "Nachtbus") || strings.Contains(vp, "Havenlicht") || strings.Contains(vp, "Akkerlied") || strings.Contains(vp, "Achter de hand") {
		t.Fatalf("the venue's brief:\n%s", vp)
	}

	// An empty evening reserve: no block.
	for _, id := range []int64{haven, set, zout} {
		want(t, a.do("DELETE", "/api/setlists/reserve/"+itoa(id), nil, nil), 204)
	}
	var cur struct{ Rev int64 }
	want(t, a.do("GET", "/api/setlists/"+itoa(sl.ID), nil, &cur), 200)
	want(t, a.do("PUT", "/api/setlists/"+itoa(sl.ID), map[string]any{"name": "Winterset", "items": []any{map[string]any{"song": set}}, "reserve": map[string]any{}, "rev": cur.Rev}, nil), 200)
	if p := get(ruben.Path); strings.Contains(p, "Achter de hand") {
		t.Fatalf("an empty reserve still shows:\n%s", p)
	}
}

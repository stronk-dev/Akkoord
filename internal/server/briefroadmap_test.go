package server

import (
	"io"
	"net/http"
	"net/http/cookiejar"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The invaller's brief joins the part work around it (W99; A2 BC-6): its road
// map is the Vorm reading's (play order from Order:, the head's ×N, the bars
// of one pass, hits), and the reader's own sung lines stand out as they do on
// the signed-in sheet (W79). The brief stays scat unless the link is ticked
// (W85); then the road map uses the band's own section names.
func TestPersonalBriefRoadMapAndOwnLines(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ws, _ := st.CreateWorkspace(t.Context(), "De Band")
	a := joined(t, ts, st, ws, "Anneloes")
	body := "Title: Kustlijn\nKey: G\nOrder: Intro, Couplet: de dijk, Refrein, Couplet: de dijk, Refrein\n\n" +
		"[Intro] x2\n| G . . . | D . . . |\n\n" +
		"[Couplet: de dijk]\n> Zang: Noor\nG              D\nmeeuwengeschreeuw over de dijk\n> Zang: Merel\nC        G\nzilverzand onder de voet\n\n" +
		"[Refrein]\n> Zang: Noor + Merel\n| C | D | HIT | STOP |\nzoutkorrels op de lippen\n"
	song, _ := mkSong(t, a, body)
	var sl struct{ ID int64 }
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Set", "items": []any{map[string]any{"song": song}}}, &sl), 201)
	day := time.Now().AddDate(0, 0, 7).Format("2006-01-02")
	var ev store.Event
	want(t, a.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "optreden", "start": "20:30", "place": "De Zaal", "setlist": sl.ID}, &ev), 201)
	base := "/api/planner/events/" + itoa(ev.ID) + "/briefs"
	page := func(name, role string, lyrics bool) string {
		t.Helper()
		var l struct{ Path string }
		want(t, a.do("POST", base, map[string]any{"person": map[string]any{"name": name, "role": role, "lyrics": lyrics}}, &l), 201)
		// Signed out, in a browser, as the person reads it: a ticked link's
		// text shows once they tap Songtekst tonen (W91, brieftext_test.go).
		jar, _ := cookiejar.New(nil)
		c := &http.Client{Jar: jar}
		if lyrics {
			req, _ := http.NewRequest("POST", ts.URL+l.Path+"/tekst", nil)
			req.Header.Set("User-Agent", browserUA)
			if res, err := c.Do(req); err == nil {
				res.Body.Close()
			}
		}
		req, _ := http.NewRequest("GET", ts.URL+l.Path, nil)
		req.Header.Set("User-Agent", browserUA)
		res, err := c.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		b, _ := io.ReadAll(res.Body)
		if res.StatusCode != 200 {
			t.Fatalf("%s's page = %d", name, res.StatusCode)
		}
		s := string(b)
		i := strings.Index(s, `<section class="song"`)
		if i < 0 {
			t.Fatalf("no song section:\n%s", s)
		}
		return s[i:]
	}
	form := func(p string) string {
		t.Helper()
		m := regexp.MustCompile(`(?s)<ol class="form"[^>]*>(.*?)</ol>`).FindStringSubmatch(p)
		if m == nil {
			t.Fatalf("no road map:\n%s", p)
		}
		return m[1]
	}
	stops := func(f string) []string {
		var out []string
		for _, m := range regexp.MustCompile(`<li[^>]*>(.*?)</li>`).FindAllStringSubmatch(f, -1) {
			out = append(out, regexp.MustCompile(`<[^>]+>`).ReplaceAllString(m[1], ""))
		}
		return out
	}
	lyric := regexp.MustCompile(`meeuwen|dijk|zilverzand|voet|zoutkorrels|lippen`)

	// Noor sings: the road map plays in Order:, the Intro twice, the
	// Refrein's hits named; her cue and her lines are marked, Merel's not.
	noor := page("Noor", "zang", false)
	got := stops(form(noor))
	wantStops := []string{"Intro 2 maten ×2", "Couplet", "Refrein 4 maten HIT · STOP", "Couplet", "Refrein 4 maten HIT · STOP"}
	if strings.Join(got, "|") != strings.Join(wantStops, "|") {
		t.Fatalf("road map = %q, want %q", got, wantStops)
	}
	if m := lyric.FindString(noor); m != "" {
		t.Fatalf("Noor's unticked page leaks %q:\n%s", m, noor)
	}
	for _, w := range []string{`<div class="cue mine">Zang: Noor</div>`, `<div class="cue">Zang: Merel</div>`, `<div class="cue mine">Zang: Noor + Merel</div>`} {
		if !strings.Contains(noor, w) {
			t.Fatalf("Noor's page lacks %q:\n%s", w, noor)
		}
	}
	// The bars keep their beats and hits as bars, not as a line of text.
	for _, w := range []string{`<span class="bar">G  .  .  .</span>`, `<span class="bar">HIT</span><span class="bar">STOP</span>`} {
		if !strings.Contains(noor, w) {
			t.Fatalf("Noor's page lacks %q:\n%s", w, noor)
		}
	}
	mine := regexp.MustCompile(`<div class="ln mine">`).FindAllString(noor, -1)
	if len(mine) != 2 { // the couplet's first sung line and the refrein's
		t.Fatalf("Noor's own lines = %d, want 2:\n%s", len(mine), noor)
	}
	// Someone who does not sing sees no line marked.
	if g := page("Gijs", "gitaar", false); strings.Contains(g, " mine\"") {
		t.Fatalf("the guitarist's page marks sung lines:\n%s", g)
	}

	// Ticked: the band's own names on the road map and the real lines marked.
	merel := page("Merel", "zang", true)
	if f := stops(form(merel)); len(f) != 5 || f[1] != "Couplet: de dijk" {
		t.Fatalf("ticked road map = %q", f)
	}
	for _, w := range []string{`<div class="ly mine">zilverzand onder de voet</div>`, `<div class="ly">meeuwengeschreeuw over de dijk</div>`, `<div class="ly mine">zoutkorrels op de lippen</div>`} {
		if !strings.Contains(merel, w) {
			t.Fatalf("Merel's ticked page lacks %q:\n%s", w, merel)
		}
	}
}

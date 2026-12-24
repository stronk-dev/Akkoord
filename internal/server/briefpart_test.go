package server

import (
	"io"
	"net/http"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The invaller's brief follows their own part (W81; PERSONAS R4 and R5:
// "his part"). Without an account a trumpet player reads the chords and the
// horn line in B-flat, a drummer the drum lane open and the other parts
// folded, everyone the song's form before the sheet; any part folded away
// opens with a tap (no script). The text stays scat (rule 1).
func TestPersonalBriefOwnPart(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ws, _ := st.CreateWorkspace(t.Context(), "De Band")
	a := joined(t, ts, st, ws, "Anneloes")
	body := "Title: Drie sporen\nKey: C\nTempo: 100\n\n" +
		"[Intro]\n| C . . . | G . . . |\n\n" +
		"[Refrein]\nC            G\nzeppelinwolken boven het kanaal\n" +
		"Bas: stop op \"zeppelinwolken\"\nG|-----|-----|\nD|-----|-----|\nA|-3---|-----|\nE|-----|-3---|\n" +
		"C        G\nmarsepeinen lantaarns op de kade\n" +
		"Drums: let op \"lantaarns\"\nHH|x-x-x-x-|\nSD|--o---o-|\nBD|o---o---| x4\n" +
		"Blazers:\n| F#  A  B  . | A  .  .  . |\n\n" +
		"[Refrein]\nC            G\nzeppelinwolken boven het kanaal\n"
	song, _ := mkSong(t, a, body)
	var sl struct{ ID int64 }
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Set", "items": []any{map[string]any{"song": song}}}, &sl), 201)
	day := time.Now().AddDate(0, 0, 7).Format("2006-01-02")
	var ev store.Event
	want(t, a.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "optreden", "start": "20:30", "place": "De Zaal", "setlist": sl.ID}, &ev), 201)
	base := "/api/planner/events/" + itoa(ev.ID) + "/briefs"
	page := func(name, role string) string {
		t.Helper()
		var l struct{ Path string }
		want(t, a.do("POST", base, map[string]any{"person": map[string]any{"name": name, "role": role}}, &l), 201)
		res, err := http.Get(ts.URL + l.Path) // signed out
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		b, _ := io.ReadAll(res.Body)
		if res.StatusCode != 200 {
			t.Fatalf("%s's page = %d", name, res.StatusCode)
		}
		return string(b)
	}
	has := func(p, who string, ws ...string) {
		t.Helper()
		for _, w := range ws {
			if !strings.Contains(p, w) {
				t.Fatalf("%s's page lacks %q:\n%s", who, w, p)
			}
		}
	}
	hasNot := func(p, who string, ws ...string) {
		t.Helper()
		for _, w := range ws {
			if strings.Contains(p, w) {
				t.Fatalf("%s's page has %q:\n%s", who, w, p)
			}
		}
	}
	lyric := regexp.MustCompile(`(?i)zeppelin|wolken|kanaal|marsepein|lantaarn|kade\b|boven het`)
	section := func(p string) string { // the song's part of the page
		i := strings.Index(p, `<section class="song"`)
		if i < 0 {
			t.Fatalf("no song section:\n%s", p)
		}
		return p[i:]
	}

	// The trumpet reads in B-flat: C sounds as written D, the horn line moves
	// with it (F# to G#), the bass tab keeps its frets; the page says what
	// sounds. The horn lane is open, the drum and bass lanes are folded.
	tp := page("Tess", "trompet")
	s := section(tp)
	has(tp, "Tess", "Toonsoort D", "B♭ · klinkt in C")
	has(s, "Tess", `<span class="bar">D</span>`, "G#", "A|-3---|", `<details class="lane mine" open><summary>Blazers`, `<details class="lane"><summary>Drums`, `<details class="lane"><summary>Bas`)
	hasNot(s, "Tess", "F#", `<span class="bar">C</span>`)
	// Form first: the song's road map before its sheet, repeats counted, the
	// sections with the reader's own lane marked.
	form := strings.Index(s, `class="form"`)
	if form < 0 || form > strings.Index(s, `class="sec"`) {
		t.Fatalf("the form is not before the sheet:\n%s", s)
	}
	has(s, "Tess", `<li>Intro <span class="n">2 maten</span></li>`, `<li class="mine">Refrein`, `×2`)

	// The drummer: concert key, the drum lane open, the horn lane folded.
	dr := section(page("Dries", "drums"))
	has(dr, "Dries", `<span class="bar">C</span>`, "F#", `<details class="lane mine" open><summary>Drums`, `<details class="lane"><summary>Blazers`)
	hasNot(dr, "Dries", "klinkt in")

	// The alto sax reads in E-flat (C sounds as A); a "saxofoon" without a type
	// stays in concert and says so.
	as := page("Ali", "altsaxofoon")
	has(as, "Ali", "Toonsoort A", "E♭ · klinkt in C")
	sx := page("Sam", "saxofoon")
	has(sx, "Sam", "Toonsoort C", "concert")
	hasNot(sx, "Sam", "klinkt in")

	// Someone without a part sees every lane open, as before.
	nn := section(page("Noor", ""))
	hasNot(nn, "Noor", `<details class="lane">`, "lane mine")
	has(nn, "Noor", `<details class="lane" open><summary>Drums`, `<details class="lane" open><summary>Blazers`)

	// Never a word of the lyrics or a lane remark quoting them, for any part.
	for who, p := range map[string]string{"Tess": tp, "Dries": dr, "Ali": as, "Sam": sx, "Noor": nn} {
		if m := lyric.FindString(p); m != "" {
			t.Fatalf("%s's page leaks lyric text %q:\n%s", who, m, p)
		}
		hasNot(p, who, "stop op", "let op")
	}
}

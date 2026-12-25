package server

import (
	"io"
	"net/http"
	"net/http/cookiejar"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Real lyrics on a personal link when a lid ticks it (W85; AGENTS.md rule 1,
// band leader's decision 24 Dec 2026). A personal brief made for one named
// person shows the real text only with *Met echte tekst* ticked for that
// link; without the tick it stays scat. A revoked link shows nothing. Every
// other view without login stays scat: the crew's link, the open share
// link and the Lesbrief. The band's part cues (the keys sound) go along on
// the scat sheet as plain band text; a plain pencil note does not.
func TestPersonalBriefLyricsTick(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ws, _ := st.CreateWorkspace(t.Context(), "De Band")
	a := joined(t, ts, st, ws, "Anneloes")
	inv := newClient(t, ts.URL)
	inviteAs(t, a, a, inv, "invaller", "Invalster")
	vid := meID(inv)
	body := "Title: Nachtbus\nKey: G\n\n[Couplet]\n> Toetsen: orgel\nG              D\nvlinderkoorts in de stille straat\n> zachter\nC        G\nmaanzaadbrood en kaneel\n"
	song, _ := mkSong(t, a, body)
	var sl struct{ ID int64 }
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Winterset", "items": []any{map[string]any{"song": song}}}, &sl), 201)
	day := time.Now().AddDate(0, 0, 9).Format("2006-01-02")
	var ev store.Event
	want(t, a.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "optreden", "start": "20:30", "place": "De Zaal", "setlist": sl.ID}, &ev), 201)
	want(t, a.do("PUT", "/api/planner/events/"+itoa(ev.ID)+"/lineup", map[string]any{"slots": []store.LineupSlot{{Role: "bas", Member: vid}, {Role: "gitaar"}}}, nil), 200)
	base := "/api/planner/events/" + itoa(ev.ID) + "/briefs"
	type link struct{ Ref, Path string }
	person := func(member int64, name, role string, lyrics bool) map[string]any {
		return map[string]any{"person": map[string]any{"member": member, "name": name, "role": role, "lyrics": lyrics}}
	}
	// Signed out, in a browser, as the person reads it: a ticked link's text
	// shows once they tap Songtekst tonen (W91, brieftext_test.go).
	get := func(p string) (int, string) {
		t.Helper()
		jar, _ := cookiejar.New(nil)
		c := &http.Client{Jar: jar}
		if strings.HasPrefix(p, "/optreden/") {
			req, _ := http.NewRequest("POST", ts.URL+p+"/tekst", nil)
			req.Header.Set("User-Agent", browserUA)
			if res, err := c.Do(req); err == nil {
				res.Body.Close()
			}
		}
		req, _ := http.NewRequest("GET", ts.URL+p, nil)
		req.Header.Set("User-Agent", browserUA)
		res, err := c.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		b, _ := io.ReadAll(res.Body)
		return res.StatusCode, string(b)
	}
	lyric := regexp.MustCompile(`vlinderkoorts|stille straat|maanzaadbrood|kaneel`)

	// Ruben gets the real text, Tess (unticked) and the member's own link scat.
	var ruben, tess, vera link
	want(t, a.do("POST", base, person(0, "Ruben", "gitaar", true), &ruben), 201)
	want(t, a.do("POST", base, person(0, "Tess", "gitaar", false), &tess), 201)
	want(t, a.do("POST", base, person(vid, "", "bas", false), &vera), 201)

	// The tick is stored per link and the band sees it in the list.
	var list struct{ Links []store.BriefLink }
	want(t, a.do("GET", base, nil, &list), 200)
	for _, l := range list.Links {
		if (l.Ref == ruben.Ref) != l.Lyrics {
			t.Fatalf("link %s lyrics = %v", l.Name, l.Lyrics)
		}
	}

	code, page := get(ruben.Path)
	if code != 200 {
		t.Fatalf("Ruben's page = %d", code)
	}
	for _, w := range []string{"vlinderkoorts in de stille straat", "maanzaadbrood en kaneel", "Toetsen: orgel", "zachter", `name="robots" content="noindex"`, "Met de songtekst"} {
		if !strings.Contains(page, w) {
			t.Fatalf("Ruben's ticked page lacks %q:\n%s", w, page)
		}
	}
	if strings.Contains(page, "klanken (geen songtekst)") || strings.Contains(page, "Geen songteksten") {
		t.Fatalf("Ruben's ticked page still says it has no lyrics:\n%s", page)
	}

	// Unticked: scat, with the band's cue text as plain band text.
	for who, p := range map[string]string{"Tess": tess.Path, "Invalster": vera.Path} {
		code, page := get(p)
		if code != 200 {
			t.Fatalf("%s's page = %d", who, code)
		}
		if m := lyric.FindString(page); m != "" || strings.Contains(page, "zachter") {
			t.Fatalf("%s's unticked page leaks %q or the plain note:\n%s", who, m, page)
		}
		for _, w := range []string{"Toetsen: orgel", "klanken (geen songtekst)"} {
			if !strings.Contains(page, w) {
				t.Fatalf("%s's unticked page lacks %q:\n%s", who, w, page)
			}
		}
	}

	// The crew's link cannot carry the tick: the request's flag is ignored.
	var crew link
	want(t, a.do("POST", base, map[string]any{"setlist": true, "lyrics": true}, &crew), 201)
	list.Links = nil
	want(t, a.do("GET", base, nil, &list), 200)
	if i := slices.IndexFunc(list.Links, func(l store.BriefLink) bool { return l.Ref == crew.Ref }); i < 0 || list.Links[i].Lyrics {
		t.Fatalf("crew link = %+v", list.Links)
	}

	// Every other view without login stays scat.
	var share struct{ Token, Path string }
	want(t, a.do("POST", "/api/songs/"+itoa(song)+"/share", map[string]any{}, &share), 200)
	var les []string
	for _, scat := range []bool{true, false} {
		var l struct{ Path string }
		want(t, a.do("POST", "/api/setlists/"+itoa(sl.ID)+"/lesbrief", map[string]any{"times": "Dinsdag", "scat": scat}, &l), 201)
		les = append(les, l.Path)
	}
	for _, p := range append([]string{crew.Path, "/api/s/" + share.Token, share.Path}, les...) {
		code, page := get(p)
		if code != 200 {
			t.Fatalf("%s = %d", p, code)
		}
		if m := lyric.FindString(page); m != "" {
			t.Fatalf("%s leaks %q:\n%s", p, m, page)
		}
	}

	// A new link for Ruben without the tick replaces the ticked one; a revoked
	// ticked link shows nothing.
	var ruben2 link
	want(t, a.do("POST", base, person(0, "Ruben", "gitaar", false), &ruben2), 201)
	if code, page := get(ruben.Path); code != 404 || lyric.MatchString(page) {
		t.Fatalf("replaced ticked link = %d\n%s", code, page)
	}
	if _, page := get(ruben2.Path); lyric.MatchString(page) {
		t.Fatalf("Ruben's unticked new link leaks:\n%s", page)
	}
	var ruben3 link
	want(t, a.do("POST", base, person(0, "Ruben", "gitaar", true), &ruben3), 201)
	if _, page := get(ruben3.Path); !lyric.MatchString(page) {
		t.Fatalf("Ruben's ticked link without lyrics:\n%s", page)
	}
	want(t, a.do("DELETE", base+"/"+ruben3.Ref, nil, nil), 204)
	if code, page := get(ruben3.Path); code != 404 || lyric.MatchString(page) {
		t.Fatalf("revoked ticked link = %d\n%s", code, page)
	}
	// After the day after the gig a ticked link shows nothing either.
	var ruben4 link
	want(t, a.do("POST", base, person(0, "Ruben", "gitaar", true), &ruben4), 201)
	st.DB.Exec(`UPDATE events SET day=? WHERE id=?`, time.Now().AddDate(0, 0, -2).Format("2006-01-02"), ev.ID)
	if code, page := get(ruben4.Path); code != 404 || lyric.MatchString(page) {
		t.Fatalf("expired ticked link = %d\n%s", code, page)
	}
}

// The invaller's brief follows the per-song part (W86): the song's own
// Bezetting for that evening (after W71's date swap), not only the gig's
// roles. Ivo plays percussion on the evening and bass on one song only: on
// that song the bass lane is his and open, on the other it is folded. Pim
// is on no line-up role and plays bass on the first song only: that song is
// his, the other says he sits it out, and the page does not say he is off
// the line-up.
func TestPersonalBriefSongPart(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ws, _ := st.CreateWorkspace(t.Context(), "De Band")
	noor := joined(t, ts, st, ws, "Noor")
	sam := joined(t, ts, st, ws, "Sam")
	ivo := joined(t, ts, st, ws, "Ivo")
	pim := joined(t, ts, st, ws, "Pim")
	sid, iid, pid := meID(sam), meID(ivo), meID(pim)
	want(t, sam.do("PUT", "/api/planner/roles", map[string]any{"roles": []string{"bas"}}, nil), 200)
	want(t, ivo.do("PUT", "/api/planner/roles", map[string]any{"roles": []string{"percussie"}}, nil), 200)
	for _, id := range []int64{iid, pid} {
		want(t, noor.do("PUT", "/api/members/"+itoa(id)+"/tier", map[string]any{"tier": "invaller"}, nil), 200)
	}
	sheet := func(title string) string {
		return "Title: " + title + "\nKey: C\n\n[Couplet]\nC G\nla la la\n" +
			"Bas:\nG|-----|\nD|-----|\nA|-3---|\nE|-----|\n" +
			"Percussie:\nHH|x-x-x-x-|\n"
	}
	one, _ := mkSong(t, noor, sheet("Havenlicht"))
	two, _ := mkSong(t, noor, sheet("Dijkweg"))
	var set store.Setlist
	want(t, noor.do("POST", "/api/setlists", map[string]any{"name": "Set", "items": []SetItem{{Song: one}, {Song: two}}}, &set), 201)
	day := time.Now().AddDate(0, 0, 8).Format("2006-01-02")
	var ev store.Event
	want(t, noor.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "optreden", "start": "20:30", "setlist": set.ID}, &ev), 201)
	want(t, noor.do("PUT", "/api/planner/events/"+itoa(ev.ID)+"/lineup", map[string]any{"slots": []store.LineupSlot{{Role: "bas", Member: sid}, {Role: "percussie", Member: iid}}}, nil), 200)
	evening := "?set=" + itoa(set.ID) + "&event=" + itoa(ev.ID)
	// That evening: Ivo on bass in Dijkweg, Pim on bass in Havenlicht.
	giveBass := func(song, to int64) {
		t.Helper()
		var r store.SongRoles
		want(t, noor.do("GET", "/api/songroles/"+itoa(song)+evening, nil, &r), 200)
		i := slices.IndexFunc(r.Parts, func(p store.SongPart) bool { return p.Label == "bas" })
		if i < 0 {
			t.Fatalf("no bass part: %+v", r.Parts)
		}
		bas := r.Parts[i]
		bas.Players = []store.SongPlayer{{ID: to}}
		want(t, noor.do("PUT", "/api/songroles/"+itoa(song)+evening, store.RoleEdit{Base: r.Base, Key: bas.Key, Part: &bas}, nil), 200)
	}
	giveBass(two, iid)
	giveBass(one, pid)

	base := "/api/planner/events/" + itoa(ev.ID) + "/briefs"
	page := func(member int64) string {
		t.Helper()
		var l struct{ Path string }
		want(t, noor.do("POST", base, map[string]any{"person": map[string]any{"member": member}}, &l), 201)
		res, err := http.Get(ts.URL + l.Path)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		b, _ := io.ReadAll(res.Body)
		if res.StatusCode != 200 {
			t.Fatalf("page = %d", res.StatusCode)
		}
		return string(b)
	}
	songs := func(p string) (string, string) {
		t.Helper()
		i, j := strings.Index(p, `id="s1"`), strings.Index(p, `id="s2"`)
		if i < 0 || j < 0 {
			t.Fatalf("two songs expected:\n%s", p)
		}
		return p[i:j], p[j:]
	}
	has := func(s, what string, ws ...string) {
		t.Helper()
		for _, w := range ws {
			if !strings.Contains(s, w) {
				t.Fatalf("%s lacks %q:\n%s", what, w, s)
			}
		}
	}
	hasNot := func(s, what string, ws ...string) {
		t.Helper()
		for _, w := range ws {
			if strings.Contains(s, w) {
				t.Fatalf("%s has %q:\n%s", what, w, s)
			}
		}
	}

	ip := page(iid)
	i1, i2 := songs(ip)
	has(i1, "Ivo, Havenlicht", `<details class="lane mine" open><summary>Percussie`, `<details class="lane"><summary>Bas`)
	has(i2, "Ivo, Dijkweg", `<details class="lane mine" open><summary>Bas`, `<details class="lane mine" open><summary>Percussie`)

	pp := page(pid)
	p1, p2 := songs(pp)
	has(p1, "Pim, Havenlicht", `<details class="lane mine" open><summary>Bas`, `<details class="lane"><summary>Percussie`)
	has(p2, "Pim, Dijkweg", "niet mee", `<details class="lane"><summary>Bas`)
	hasNot(p2, "Pim, Dijkweg", "lane mine")
	hasNot(pp, "Pim's page", "niet in de bezetting")
	has(pp, "Pim's page", `<b class="role">bas</b>`)

}

package server

import (
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Open scat views number the singers (M31, band leader 25 Dec 2026:
// "Nummeren op open links"): the song's share link and the Lesbrief show
// "zanger 1", "zanger 2" where the band typed a name in a part cue, the same
// name the same number. A personal brief, made for one named person who
// plays with the band, keeps the names, as the band itself does.
func TestOpenViewsNumberSingers(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ws, _ := st.CreateWorkspace(t.Context(), "De Band")
	a := joined(t, ts, st, ws, "Anneloes")
	body := "Title: Havenlicht\nKey: G\n\n[Couplet]\n> Zang: Noor\nG              D\nmeeuwengeschreeuw over de dijk\n> Zang: Merel + 2e stem\nC        G\nzilverzand onder de voet\n\n[Refrein]\n> Zang: Noor\nC   G\nzoutkorrels op de lippen\n"
	song, _ := mkSong(t, a, body)
	var sl struct{ ID int64 }
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Set", "items": []any{map[string]any{"song": song}}}, &sl), 201)
	get := func(p string) string {
		t.Helper()
		res, err := http.Get(ts.URL + p) // signed out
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
	open := map[string]string{}
	var share struct{ Token string }
	want(t, a.do("POST", "/api/songs/"+itoa(song)+"/share", map[string]any{}, &share), 200)
	open["share link"] = get("/api/s/" + share.Token)
	var les struct{ Path string }
	want(t, a.do("POST", "/api/setlists/"+itoa(sl.ID)+"/lesbrief", map[string]any{"times": "Dinsdag", "scat": true}, &les), 201)
	open["lesbrief"] = get(les.Path)
	for what, page := range open {
		if strings.Contains(page, "Noor") || strings.Contains(page, "Merel") {
			t.Errorf("%s shows a singer's name:\n%s", what, page)
		}
		for _, w := range []string{"Zang: zanger 1", "Zang: zanger 2 + 2e stem"} {
			if !strings.Contains(page, w) {
				t.Errorf("%s lacks %q:\n%s", what, w, page)
			}
		}
	}

	// The personal brief keeps the names.
	day := time.Now().AddDate(0, 0, 7).Format("2006-01-02")
	var ev store.Event
	want(t, a.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "optreden", "start": "20:30", "place": "De Zaal", "setlist": sl.ID}, &ev), 201)
	var l struct{ Path string }
	want(t, a.do("POST", "/api/planner/events/"+itoa(ev.ID)+"/briefs", map[string]any{"person": map[string]any{"name": "Noor", "role": "zang"}}, &l), 201)
	page := get(l.Path)
	for _, w := range []string{"Zang: Noor", "Zang: Merel + 2e stem"} {
		if !strings.Contains(page, w) {
			t.Errorf("the personal brief lacks %q:\n%s", w, page)
		}
	}
	if strings.Contains(page, "zanger 1") {
		t.Errorf("the personal brief numbers the singers:\n%s", page)
	}
}

package server

import (
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// moveAway fences, packs and releases band ws for a move to the new
// server, as the CLI's steps do; redirect is the lids' tick.
func moveAway(t *testing.T, st *store.Store, ws int64, move string, redirect bool) {
	t.Helper()
	ctx := t.Context()
	if _, err := st.FenceForMove(ctx, ws, move, "https://nieuw.example", redirect); err != nil {
		t.Fatal(err)
	}
	if err := st.PackMove(ctx, move, `{"offer":1}`, nil); err != nil {
		t.Fatal(err)
	}
	if _, err := st.ReleaseMove(ctx, storeRelease(move)); err != nil {
		t.Fatal(err)
	}
}

// noFollowGet is pubGet without following redirects.
func noFollowGet(t *testing.T, url string) (int, string, http.Header) {
	t.Helper()
	client := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := client.Get(url)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return res.StatusCode, string(b), res.Header
}

// AGENTS.md rule 5, band moves: "The old server's secret links stop at the
// move." A secret listening link (/geheim) of a band that moved answers the
// calm moved page and plays nothing, like every other secret link.
func TestMovedSecretListenStops(t *testing.T) {
	f := newReleaseFixture(t)
	code, x := f.release(map[string]any{"recording": f.take, "audience": "aanhang", "title": "Avond", "note": "", "own_work": false})
	want(t, code, 201)
	makeAdmin(t, f.st, f.a)
	var p testPreview
	want(t, f.a.do("POST", "/api/band/releases/secret-links/"+relID(x), map[string]int{}, &p), 201)
	media := previewURL(t, f.ts.URL, p.Path) // plays before the move
	got, _, _ := pubGet(t, media, map[string]string{"Range": "bytes=0-1"})
	want(t, got, 206)

	move := strings.Repeat("ef", 16)
	moveAway(t, f.st, f.ws, move, true)
	got, page, h := pubGet(t, f.ts.URL+p.Path, nil)
	if got != 410 || !strings.Contains(page, "verhuisd") || strings.Contains(page, "/audio/") || strings.Contains(page, "Avond") || !strings.Contains(h.Get("Cache-Control"), "no-store") {
		t.Fatalf("a secret listen after the move: %d %s", got, page)
	}
	// The public page of the band is named, through the new server's resolver.
	if !strings.Contains(page, "https://nieuw.example/verhuisd/"+move+"/page/0") {
		t.Fatalf("the moved page names the band page on the new server: %s", page)
	}
	if got, _, _ := pubGet(t, media, map[string]string{"Range": "bytes=0-1"}); got == 206 || got == 200 {
		t.Fatalf("the audio of a secret listen plays after the move: %d", got)
	}
}

// AGENTS.md rule 5, band moves: "Its band paths point to the new server
// for 90 days … each opens only what the viewer may see there under the
// new server's rules." With the lids' tick, the old server keeps the new
// address whatever the page's state on the new server (an imported band
// page starts off there) and maps each path to its equivalent; without
// the tick it only says the band moved, and a feed stays a valid feed.
func TestMovedPublicPaths(t *testing.T) {
	f := newPublicFixture(t)
	slug := f.slug
	move := strings.Repeat("12", 16)
	moveAway(t, f.st, f.ws, move, true)
	res := "https://nieuw.example/verhuisd/" + move
	for path, to := range map[string]string{
		"/p/" + slug:                      res + "/page/0",
		"/p/" + slug + "/feed.rss":        res + "/feed/0",
		"/p/" + slug + "/agenda.ics":      res + "/agenda/0",
		"/p/" + slug + "/perskit":         res + "/perskit/0",
		"/p/" + slug + "/r/" + f.id:       res + "/page/0", // releases stay behind: the band page
		"/p/" + slug + "/take/1":          res + "/page/0",
		"/p/" + slug + "/agenda.ics?id=1": "", // one gig: no equivalent there, a calendar note
	} {
		code, body, h := noFollowGet(t, f.ts.URL+path)
		if to == "" {
			if code != 200 || !strings.HasPrefix(h.Get("Content-Type"), "text/calendar") || strings.Count(body, "BEGIN:VEVENT") != 1 || !strings.Contains(body, "verhuisd") {
				t.Fatalf("%s: a calendar note: %d %s", path, code, body)
			}
			continue
		}
		if code != 302 || h.Get("Location") != to {
			t.Fatalf("%s: %d → %q, want %q", path, code, h.Get("Location"), to)
		}
	}
}

// Without the tick: the page says the band moved, in words for a visitor
// (not for a member), and the feeds stay valid feeds with one note.
func TestMovedPublicPathsWithoutRedirect(t *testing.T) {
	f := newPublicFixture(t)
	slug := f.slug
	moveAway(t, f.st, f.ws, strings.Repeat("34", 16), false)
	code, body, _ := pubGet(t, f.ts.URL+"/p/"+slug, nil)
	if code != 410 || !strings.Contains(body, "Deze band is verhuisd") || strings.Contains(body, "Je band") || strings.Contains(body, "nieuw.example") {
		t.Fatalf("the old page without the tick: %d %s", code, body)
	}
	code, body, h := pubGet(t, f.ts.URL+"/p/"+slug+"/feed.rss", nil)
	if code != 200 || !strings.Contains(h.Get("Content-Type"), "xml") || strings.Count(body, "<item>") != 1 || strings.Contains(body, "nieuw.example") {
		t.Fatalf("the old feed: one item: %d %s", code, body)
	}
	code, body, h = pubGet(t, f.ts.URL+"/p/"+slug+"/agenda.ics", nil)
	if code != 200 || !strings.HasPrefix(h.Get("Content-Type"), "text/calendar") || strings.Count(body, "BEGIN:VEVENT") != 1 {
		t.Fatalf("the old calendar: one note: %d %s", code, body)
	}
}

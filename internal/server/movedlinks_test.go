package server

import (
	"context"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/fed"
)

// The band leader's decision of 25 Dec 2026 ("Mail wacht, links uitleggen"):
// after the wipe, old links explain where the band went, 90 days for
// outside links and 12 months for members' links, so their token hashes
// are kept that long. And PUB-8: /toestemming, /prik and /stemmen stop at
// the move like every other secret link.
func TestMovedLinksExplainAfterWipe(t *testing.T) {
	f := newReleaseFixture(t)
	ctx := context.Background()
	code, x := f.release(map[string]any{"recording": f.take, "audience": "aanhang", "title": "Avond", "note": "", "own_work": false})
	want(t, code, 201)
	makeAdmin(t, f.st, f.a)
	var p testPreview
	want(t, f.a.do("POST", "/api/band/releases/secret-links/"+relID(x), map[string]int{}, &p), 201)
	var feed struct{ Path string }
	want(t, f.a.do("POST", "/api/planner/feed", nil, &feed), 200)
	var r roundJSON
	want(t, f.a.do("POST", "/api/planner/rounds", map[string]any{"kind": "repetitie", "title": "Repetitie januari", "start": "19:30",
		"deadline": dayAhead(3), "options": []map[string]string{{"day": dayAhead(5), "part": "avond"}}}, &r), 201)
	th := mkThread(t, f.a, map[string]any{"kind": "add", "title": "Kadelicht", "artist": "De Golven", "text": "Zullen we?"})
	var vote struct{ Link string }
	want(t, f.a.do("GET", "/api/threads/"+itoa(th.ID)+"/link", nil, &vote), 200)
	if c, _, _ := noFollowGet(t, f.ts.URL+r.Link); c != 200 {
		t.Fatalf("the round link works before the move: %d", c)
	}

	move := strings.Repeat("a7", 16)
	moveAway(t, f.st, f.ws, move, false) // without the public-redirect tick

	check := func(when, path string, status int, has, hasNot []string) {
		t.Helper()
		c, body, _ := noFollowGet(t, f.ts.URL+path)
		if status != 0 && c != status {
			t.Fatalf("%s %s: %d, want %d: %s", when, path, c, status, body)
		}
		for _, s := range has {
			if !strings.Contains(body, s) {
				t.Fatalf("%s %s: no %q in %s", when, path, s, body)
			}
		}
		for _, s := range hasNot {
			if strings.Contains(body, s) {
				t.Fatalf("%s %s: %q in %s", when, path, s, body)
			}
		}
	}
	links := func(when string) {
		t.Helper()
		// Outside links: the band moved, no address without the tick.
		check(when, p.Path, 410, []string{"verhuisd"}, []string{"nieuw.example", "Avond"})
		// Members' links name the new server: the round, the vote, the calendar.
		check(when, r.Link, 410, []string{"verhuisd", "nieuw.example"}, []string{"Repetitie januari"})
		check(when, vote.Link, 410, []string{"verhuisd", "nieuw.example"}, []string{"Kadelicht"})
		check(when, feed.Path, 200, []string{"BEGIN:VEVENT", "nieuw.example"}, nil)
	}
	links("before the wipe")
	// A POST through the round link changes nothing either.
	res, err := http.Post(f.ts.URL+r.Link, "application/x-www-form-urlencoded", strings.NewReader("cel=1:1"))
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != 410 {
		t.Fatalf("a tap on the round link after the move: %d", res.StatusCode)
	}

	// The wipe: the band's rows go, the explanations stay.
	if _, err := f.st.DB.Exec(`UPDATE band_moves SET wipe_now = 1 WHERE move = ?`, move); err != nil {
		t.Fatal(err)
	}
	if _, err := f.st.WipeMovedBand(ctx, move); err != nil {
		t.Fatal(err)
	}
	links("after the wipe")

	// After 90 days an outside link answers as any gone link; the members'
	// links still explain until 12 months.
	f.st.Now = func() time.Time { return time.Now().Add(91 * 24 * time.Hour) }
	if err := f.st.SweepMoveTombstones(ctx); err != nil {
		t.Fatal(err)
	}
	check("after 91 days", p.Path, 0, nil, []string{"verhuisd"}) // the link's own answer: gone
	check("after 91 days", r.Link, 410, []string{"nieuw.example"}, nil)
	f.st.Now = func() time.Time { return time.Now().Add(366 * 24 * time.Hour) }
	if err := f.st.SweepMoveTombstones(ctx); err != nil {
		t.Fatal(err)
	}
	check("after 366 days", r.Link, 0, nil, []string{"verhuisd"})
	var kept int
	f.st.DB.QueryRow(`SELECT count(*) FROM band_moved_links`).Scan(&kept)
	if kept != 0 {
		t.Fatalf("hashes kept after their period: %d", kept)
	}
}

// With the tick an outside link names the band page through the new
// server's resolver, also after the wipe.
func TestMovedLinksWithRedirectAfterWipe(t *testing.T) {
	f := newReleaseFixture(t)
	code, x := f.release(map[string]any{"recording": f.take, "audience": "aanhang", "title": "Avond", "note": "", "own_work": false})
	want(t, code, 201)
	makeAdmin(t, f.st, f.a)
	var p testPreview
	want(t, f.a.do("POST", "/api/band/releases/secret-links/"+relID(x), map[string]int{}, &p), 201)
	move := strings.Repeat("b8", 16)
	moveAway(t, f.st, f.ws, move, true)
	f.st.DB.Exec(`UPDATE band_moves SET wipe_now = 1 WHERE move = ?`, move)
	if _, err := f.st.WipeMovedBand(t.Context(), move); err != nil {
		t.Fatal(err)
	}
	c, body, _ := noFollowGet(t, f.ts.URL+p.Path)
	if c != 410 || !strings.Contains(body, "https://nieuw.example/verhuisd/"+move+"/page/0") {
		t.Fatalf("a secret listen after the wipe: %d %s", c, body)
	}
}

// OPR-7: the key check compares schemas; the older server is updated first.
func TestMoveSkew(t *testing.T) {
	for _, c := range []struct {
		schema int
		want   string
	}{{db.Latest(), ""}, {db.Latest() - 1, "there"}, {0, "there"}, {db.Latest() + 1, "here"}} {
		if got := moveSkew(fed.Document{Schema: c.schema}); got != c.want {
			t.Fatalf("schema %d: %q, want %q", c.schema, got, c.want)
		}
	}
}

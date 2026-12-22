package server

import (
	"context"
	"encoding/json"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

type numbersOut struct {
	Followers int
	Week      string
	Releases  []struct {
		ID    int64
		Total int
		Weeks []store.WeekPlays
	}
}

func (o numbersOut) plays(id string) int {
	for _, r := range o.Releases {
		if itoa(r.ID) == id {
			return r.Total
		}
	}
	return 0
}

// The band's own numbers (DESIGN §7.0.5, U29): a play is a start of the
// file by a listener outside the band, once per listener per release per
// hour; a crawler, a seek into the middle, a HEAD and the band's own players
// do not count. Lids read plays per week and the follower total; an
// invaller and the aanhang are refused.
func TestReleasePlays(t *testing.T) {
	f := newReleaseFixture(t)
	code, rel := f.release(map[string]any{"recording": f.take, "title": "Nachtbus", "audience": "scene"})
	if code != 201 {
		t.Fatalf("release = %d %v", code, rel)
	}
	id := relID(rel)
	audio := "/api/releases/" + id + "/audio"
	play := func(c *client, hdr map[string]string) {
		t.Helper()
		h := map[string]string{"User-Agent": browserUA}
		for k, v := range hdr {
			h[k] = v
		}
		if code, _, _ := c.raw("GET", audio, nil, h); code != 200 && code != 206 {
			t.Fatalf("play = %d", code)
		}
	}
	numbers := func(c *client) numbersOut {
		t.Helper()
		var o numbersOut
		want(t, c.do("GET", "/api/band/numbers", nil, &o), 200)
		return o
	}

	play(f.other, nil)                                      // a listener of another band: 1
	play(f.other, map[string]string{"Range": "bytes=0-15"}) // the same start again within the hour
	play(f.other, map[string]string{"Range": "bytes=10-"})  // a seek is not a play
	play(f.fan, map[string]string{"Range": "bytes=0-"})     // the aanhang: 2
	play(f.a, nil)                                          // the band's own lid
	play(f.b, nil)
	bot := joined(t, f.ts, f.st, mustWorkspace(t, f.st, "Five"), "Robot")
	play(bot, map[string]string{"User-Agent": "Mozilla/5.0 (compatible; Googlebot/2.1)"})
	if code, _, _ := bot.raw("HEAD", audio, nil, nil); code != 200 {
		t.Fatalf("HEAD = %d", code)
	}

	o := numbers(f.a)
	if got := o.plays(id); got != 2 || o.Week != store.ISOWeek(time.Now()) {
		t.Fatalf("plays = %d (week %s), want 2: %+v", got, o.Week, o)
	}
	if len(o.Releases) != 1 || len(o.Releases[0].Weeks) != 1 || o.Releases[0].Weeks[0].Week != o.Week {
		t.Fatalf("weeks = %+v", o.Releases)
	}
	var ov struct {
		Releases struct {
			WeekPlays int `json:"week_plays"`
		}
	}
	want(t, f.a.do("GET", "/api/band/overzicht", nil, &ov), 200)
	if ov.Releases.WeekPlays != 2 {
		t.Fatalf("overview tile = %+v", ov)
	}

	// Followers: a number only. The aanhang follows the band from joining.
	if o.Followers != 1 {
		t.Fatalf("followers = %d", o.Followers)
	}
	want(t, f.other.do("PUT", "/api/scene/follow/"+itoa(f.ws), map[string]any{"on": true}, nil), 200)
	want(t, f.fan.do("PUT", "/api/scene/follow/"+itoa(f.ws), map[string]any{"on": true}, nil), 200)
	if got := numbers(f.b).Followers; got != 2 {
		t.Fatalf("followers for the second lid = %d, want 2", got)
	}

	// Only lids.
	want(t, f.a.do("PUT", "/api/members/"+itoa(memberID(t, f.c))+"/tier", map[string]string{"tier": "invaller"}, nil), 200)
	for name, c := range map[string]*client{"invaller": f.c, "aanhang": f.fan, "other band": f.other} {
		var body map[string]any
		code := c.do("GET", "/api/band/numbers", nil, &body)
		if name == "other band" {
			// Their own band's numbers, never band One's.
			if code != 200 || body["followers"] != float64(0) || len(body["releases"].([]any)) != 0 {
				t.Errorf("%s = %d %v", name, code, body)
			}
			continue
		}
		if code != 403 {
			t.Errorf("%s = %d, want 403", name, code)
		}
	}
	var ovInv map[string]any
	want(t, f.c.do("GET", "/api/band/overzicht", nil, &ovInv), 200)
	if _, ok := ovInv["releases"]; ok {
		t.Errorf("the invaller's overview carries release numbers: %v", ovInv)
	}

	// The 53-week prune.
	ctx := context.Background()
	old := time.Now().AddDate(0, 0, -7*(store.PlayWeeks+2))
	if err := f.st.CountPlay(ctx, mustInt(t, id), old); err != nil {
		t.Fatal(err)
	}
	if err := f.st.PrunePlays(ctx, time.Now()); err != nil {
		t.Fatal(err)
	}
	if got := numbers(f.a); got.plays(id) != 2 || len(got.Releases[0].Weeks) != 1 {
		t.Fatalf("after the prune = %+v", got)
	}
}

// Never who (DESIGN §7.0.5): release_plays has no column but the release,
// the week and the count; the numbers response holds only counts, weeks and
// release ids; and nothing a listener or follower is known by (account id,
// name, address) is written next to a play.
func TestReleasePlaysNeverWho(t *testing.T) {
	f := newReleaseFixture(t)
	_, rel := f.release(map[string]any{"recording": f.take, "title": "Nachtbus", "audience": "scene"})
	id := relID(rel)
	f.other.raw("GET", "/api/releases/"+id+"/audio", nil, map[string]string{"User-Agent": browserUA})
	f.other.do("PUT", "/api/scene/follow/"+itoa(f.ws), map[string]any{"on": true}, nil)

	rows, err := f.st.DB.Query(`SELECT name FROM pragma_table_info('release_plays') ORDER BY cid`)
	if err != nil {
		t.Fatal(err)
	}
	var cols []string
	for rows.Next() {
		var c string
		rows.Scan(&c)
		cols = append(cols, c)
	}
	rows.Close()
	if !slices.Equal(cols, []string{"release_id", "week", "plays"}) {
		t.Fatalf("release_plays columns = %v", cols)
	}
	var n int
	f.st.DB.QueryRow(`SELECT count(*) FROM sqlite_master WHERE sql LIKE '%release_plays%' AND type = 'table'`).Scan(&n)
	if n != 1 {
		t.Fatalf("tables mentioning release_plays = %d", n)
	}

	code, body, _ := f.a.raw("GET", "/api/band/numbers", nil, nil)
	if code != 200 {
		t.Fatalf("numbers = %d", code)
	}
	var v any
	if err := json.Unmarshal(body, &v); err != nil {
		t.Fatal(err)
	}
	keys := map[string]bool{}
	var walk func(any)
	walk = func(x any) {
		switch x := x.(type) {
		case map[string]any:
			for k, y := range x {
				keys[k] = true
				walk(y)
			}
		case []any:
			for _, y := range x {
				walk(y)
			}
		}
	}
	walk(v)
	for k := range keys {
		if !slices.Contains([]string{"followers", "week", "releases", "id", "total", "weeks", "plays"}, k) {
			t.Errorf("the numbers carry %q", k)
		}
	}
	if s := string(body); strings.Contains(s, "Olga") || strings.Contains(s, "Two") || strings.Contains(s, "127.0.0.1") {
		t.Fatalf("the numbers name a listener or follower: %s", s)
	}
}

// browserUA: a listener's browser (Go's own client reads as a fetch tool).
const browserUA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"

func mustWorkspace(t *testing.T, st *store.Store, name string) int64 {
	t.Helper()
	ws, err := st.CreateWorkspace(context.Background(), name)
	if err != nil {
		t.Fatal(err)
	}
	return ws
}

func mustInt(t *testing.T, s string) int64 {
	t.Helper()
	var n int64
	if err := json.Unmarshal([]byte(s), &n); err != nil {
		t.Fatal(err)
	}
	return n
}

// A visitor without an account on the public page: the same start twice in
// the hour is one play; the page itself, the feed and a crawler are none.
func TestReleasePlaysPublic(t *testing.T) {
	f := newPublicFixture(t)
	_, page, _ := pubGet(t, f.ts.URL+f.pub, nil)
	var audio string
	for _, l := range srcRe.FindAllStringSubmatch(page, -1) {
		if strings.Contains(l[1], "/audio?") {
			audio = strings.ReplaceAll(l[1], "&amp;", "&")
		}
	}
	if audio == "" {
		t.Fatalf("no audio link on %s", page)
	}
	for _, ua := range []string{browserUA, browserUA, "facebookexternalhit/1.1"} {
		if code, _, _ := pubGet(t, f.ts.URL+audio, map[string]string{"User-Agent": ua}); code != 200 {
			t.Fatalf("public audio = %d", code)
		}
	}
	var o numbersOut
	want(t, f.a.do("GET", "/api/band/numbers", nil, &o), 200)
	if got := o.plays(f.id); got != 1 {
		t.Fatalf("public plays = %d, want 1: %+v", got, o)
	}
}

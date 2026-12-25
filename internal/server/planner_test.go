package server

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/store"
)

type plan struct {
	Members      []store.PlanMember
	Required     []string
	Availability []store.Availability
	Events       []store.Event
	Feed         bool
}

const dec = "/api/planner?from=2026-12-01&to=2026-12-31"

func answers(p plan) map[string]string {
	out := map[string]string{}
	for _, a := range p.Availability {
		out[itoa(a.Member)+" "+a.Day+" "+a.Part] = a.Answer
	}
	return out
}

func meID(c *client) int64 {
	var me store.Member
	c.do("GET", "/api/me", nil, &me)
	return me.ID
}

func TestPlannerAvailabilityAndRoles(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws1, _ := st.CreateWorkspace(ctx, "One")
	ws2, _ := st.CreateWorkspace(ctx, "Two")
	a := joined(t, ts, st, ws1, "Anna")
	b := joined(t, ts, st, ws1, "Bas")
	x := joined(t, ts, st, ws2, "X")
	aid, bid := meID(a), meID(b)

	set := func(c *client, day, part string, ans any) int {
		return c.do("PUT", "/api/planner/availability", map[string]any{"day": day, "part": part, "answer": ans}, nil)
	}
	// Cycle kan -> misschien -> niet -> (no answer).
	for _, ans := range []any{"kan", "misschien", "niet"} {
		if code := set(a, "2026-12-20", "avond", ans); code != 204 {
			t.Fatalf("set %v = %d", ans, code)
		}
		var p plan
		b.do("GET", dec, nil, &p)
		if got := answers(p)[itoa(aid)+" 2026-12-20 avond"]; got != ans {
			t.Fatalf("B sees %q, want %v", got, ans)
		}
	}
	if code := set(a, "2026-12-20", "avond", nil); code != 204 {
		t.Fatalf("clear = %d", code)
	}
	set(a, "2026-12-20", "middag", "kan")
	set(b, "2026-12-20", "middag", "misschien")
	set(b, "2027-01-03", "avond", "kan") // outside the range
	var p plan
	a.do("GET", dec, nil, &p)
	if got := answers(p); len(got) != 2 || got[itoa(aid)+" 2026-12-20 middag"] != "kan" || got[itoa(bid)+" 2026-12-20 middag"] != "misschien" {
		t.Fatalf("answers = %v", got)
	}
	if len(p.Members) != 2 {
		t.Fatalf("members = %+v", p.Members)
	}

	// Other band sees nothing.
	var px plan
	if code := x.do("GET", dec, nil, &px); code != 200 || len(px.Availability) != 0 || len(px.Members) != 1 {
		t.Fatalf("other band = %d %+v", code, px)
	}

	// Validation.
	for _, bad := range []map[string]any{
		{"day": "2026-13-01", "part": "avond", "answer": "kan"},
		{"day": "2026-12-01", "part": "nacht", "answer": "kan"},
		{"day": "2026-12-01", "part": "avond", "answer": "ja"},
		{"day": "20-12-2026", "part": "avond", "answer": "kan"},
	} {
		if code := a.do("PUT", "/api/planner/availability", bad, nil); code != 400 {
			t.Fatalf("bad %v = %d", bad, code)
		}
	}
	for _, q := range []string{"?from=2026-12-01", "?from=2026-12-31&to=2026-12-01", "?from=2026-01-01&to=2027-12-31"} {
		if code := a.do("GET", "/api/planner"+q, nil, nil); code != 400 {
			t.Fatalf("GET %s = %d", q, code)
		}
	}

	// Roles: own roles, normalized; required roles band-wide.
	var rr struct{ Roles []string }
	if code := a.do("PUT", "/api/planner/roles", map[string]any{"roles": []string{" Zang ", "gitaar", "zang", ""}}, &rr); code != 200 || strings.Join(rr.Roles, ",") != "zang,gitaar" {
		t.Fatalf("roles = %d %v", code, rr)
	}
	if code := b.do("PUT", "/api/planner/required", map[string]any{"roles": []string{"zang", "drums"}}, nil); code != 200 {
		t.Fatalf("required = %d", code)
	}
	if code := a.do("PUT", "/api/planner/roles", map[string]any{"roles": make([]string, 13)}, nil); code != 400 {
		t.Fatalf("too many roles = %d", code)
	}
	a.do("GET", dec, nil, &p)
	if strings.Join(p.Required, ",") != "drums,zang" || strings.Join(p.Members[0].Roles, ",") != "gitaar,zang" || len(p.Members[1].Roles) != 0 {
		t.Fatalf("roles in planner = %+v %+v", p.Required, p.Members)
	}
	x.do("GET", dec, nil, &px)
	if len(px.Required) != 0 {
		t.Fatalf("required leaked to other band: %v", px.Required)
	}
}

func TestPlannerEventsAndFeed(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws1, _ := st.CreateWorkspace(ctx, "De Band")
	ws2, _ := st.CreateWorkspace(ctx, "Two")
	a := joined(t, ts, st, ws1, "Anna")
	b := joined(t, ts, st, ws1, "Bas")
	x := joined(t, ts, st, ws2, "X")

	var sl struct{ ID int64 }
	a.do("POST", "/api/setlists", map[string]any{"name": "Kerst", "items": []any{}}, &sl)
	var xsl struct{ ID int64 }
	x.do("POST", "/api/setlists", map[string]any{"name": "Theirs", "items": []any{}}, &xsl)

	day := time.Now().AddDate(0, 0, 7).Format("2006-01-02")
	ev := map[string]any{"day": day, "part": "avond", "kind": "optreden", "start": "20:30", "place": "Café de Zon, Utrecht", "note": "Soundcheck 19:00", "setlist": sl.ID}
	var e store.Event
	if code := a.do("POST", "/api/planner/events", ev, &e); code != 201 || e.Kind != "optreden" || e.SetlistName != "Kerst" || e.CreatedBy != "Anna" || e.Rev != 1 {
		t.Fatalf("create = %d %+v", code, e)
	}
	path := "/api/planner/events/" + itoa(e.ID)

	// Validation, and a setlist of another band is refused.
	for _, bad := range []map[string]any{
		{"day": day, "part": "avond", "kind": "feest"},
		{"day": day, "part": "ochtend", "kind": "repetitie"},
		{"day": day, "part": "avond", "kind": "repetitie", "start": "25:00"},
		{"day": "2026-02-30", "part": "avond", "kind": "repetitie"},
	} {
		if code := a.do("POST", "/api/planner/events", bad, nil); code != 400 {
			t.Fatalf("bad %v = %d", bad, code)
		}
	}
	if code := a.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "repetitie", "setlist": xsl.ID}, nil); code != 404 {
		t.Fatalf("foreign setlist = %d", code)
	}

	// Edit on current rev; stale edit gets 409 + current.
	ev["rev"] = e.Rev
	ev["kind"] = "repetitie"
	var e2 store.Event
	if code := b.do("PUT", path, ev, &e2); code != 200 || e2.Rev != 2 || e2.Kind != "repetitie" {
		t.Fatalf("put = %d %+v", code, e2)
	}
	var conflict struct{ Current store.Event }
	if code := a.do("PUT", path, ev, &conflict); code != 409 || conflict.Current.Rev != 2 {
		t.Fatalf("stale put = %d %+v", code, conflict)
	}
	if code := x.do("PUT", path, map[string]any{"day": day, "part": "avond", "kind": "repetitie", "rev": 2}, nil); code != 404 {
		t.Fatalf("other band put = %d", code)
	}
	if code := x.do("DELETE", path, nil, nil); code != 404 {
		t.Fatalf("other band delete = %d", code)
	}

	// Calendar feed.
	var feed struct{ Path, URL string }
	if code := a.do("POST", "/api/planner/feed", nil, &feed); code != 200 || !strings.HasPrefix(feed.Path, "/cal/") || !strings.HasSuffix(feed.URL, feed.Path) {
		t.Fatalf("feed = %d %+v", code, feed)
	}
	get := func(p string) (int, string, string) {
		res, err := http.Get(ts.URL + p)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		body, _ := io.ReadAll(res.Body)
		return res.StatusCode, res.Header.Get("Content-Type"), string(body)
	}
	code, ct, body := get(feed.Path)
	start := strings.ReplaceAll(day, "-", "") + "T203000"
	if code != 200 || !strings.HasPrefix(ct, "text/calendar") || !strings.Contains(body, "BEGIN:VCALENDAR\r\n") ||
		!strings.Contains(body, "DTSTART;TZID=Europe/Amsterdam:"+start) || !strings.Contains(body, `LOCATION:Café de Zon\, Utrecht`) ||
		!strings.Contains(body, "SUMMARY:Repetitie · De Band") || !strings.Contains(body, `DESCRIPTION:Setlijst: Kerst\nSoundcheck 19:00`) {
		t.Fatalf("ics = %d %s\n%s", code, ct, body)
	}
	var p plan
	a.do("GET", "/api/planner?from="+day+"&to="+day, nil, &p)
	if !p.Feed || len(p.Events) != 1 {
		t.Fatalf("planner = %+v", p)
	}
	// A new link replaces the old one; revoking kills it.
	var feed2 struct{ Path string }
	b.do("POST", "/api/planner/feed", nil, &feed2)
	if code, _, _ := get(feed.Path); code != 404 {
		t.Fatalf("replaced feed = %d", code)
	}
	if code, _, _ := get(feed2.Path); code != 200 {
		t.Fatalf("new feed = %d", code)
	}
	if code := a.do("DELETE", "/api/planner/feed", nil, nil); code != 204 {
		t.Fatalf("revoke = %d", code)
	}
	if code, _, _ := get(feed2.Path); code != 404 {
		t.Fatalf("revoked feed = %d", code)
	}
	if code, _, _ := get("/cal/nonsense"); code != 404 {
		t.Fatalf("no .ics = %d", code)
	}

	if code := a.do("DELETE", path, nil, nil); code != 204 {
		t.Fatalf("delete = %d", code)
	}
	if code := a.do("DELETE", path, nil, nil); code != 404 {
		t.Fatalf("delete again = %d", code)
	}
}

func TestICSFolding(t *testing.T) {
	long := strings.Repeat("é", 60)
	out := ics("B", "h", []store.Event{{ID: 1, Day: "2026-12-20", Part: "middag", Kind: "repetitie", Note: long, Rev: 1}}, nil)
	for _, l := range strings.Split(out, "\r\n") {
		if len(l) > 75 {
			t.Fatalf("line longer than 75 octets: %q", l)
		}
	}
	if !strings.Contains(out, "DTSTART;VALUE=DATE:20261220") || !strings.Contains(out, "DTEND;VALUE=DATE:20261221") || !strings.Contains(out, "SUMMARY:Repetitie (middag) · B") {
		t.Fatal(out)
	}
}

func TestDuplicateNameAndMerge(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws1, _ := st.CreateWorkspace(ctx, "One")
	ws2, _ := st.CreateWorkspace(ctx, "Two")
	a := joined(t, ts, st, ws1, "Anna")
	b := joined(t, ts, st, ws1, "Bas")
	x := joined(t, ts, st, ws2, "X")

	// Joining with an existing name warns first, then allows it when forced.
	tok, _ := st.CreateSetup(ctx, ws1, time.Hour)
	a2 := newClient(t, ts.URL)
	var warn struct {
		NameTaken bool `json:"name_taken"`
	}
	if code := a2.do("POST", "/api/join", map[string]any{"token": tok, "name": " anna ", "age16": true}, &warn); code != 409 || !warn.NameTaken {
		t.Fatalf("dup join = %d %+v", code, warn)
	}
	if code := a2.do("GET", "/api/me", nil, nil); code != 401 {
		t.Fatalf("warned join must not log in: %d", code)
	}
	if code := a2.do("POST", "/api/join", map[string]any{"token": tok, "name": "anna", "force": true, "age16": true}, nil); code != 200 {
		t.Fatalf("forced join = %d", code)
	}
	aid, a2id, bid := meID(a), meID(a2), meID(b)

	// Both Annas answered; the second Anna has roles and an extra answer.
	set := func(c *client, day, part, ans string) {
		c.do("PUT", "/api/planner/availability", map[string]any{"day": day, "part": part, "answer": ans}, nil)
	}
	set(a, "2026-12-20", "avond", "kan")
	set(a2, "2026-12-20", "avond", "niet")
	set(a2, "2026-12-21", "middag", "misschien")
	a.do("PUT", "/api/planner/roles", map[string]any{"roles": []string{"zang"}}, nil)
	a2.do("PUT", "/api/planner/roles", map[string]any{"roles": []string{"gitaar", "zang"}}, nil)
	var e store.Event
	a2.do("POST", "/api/planner/events", map[string]any{"day": "2026-12-22", "part": "avond", "kind": "repetitie"}, &e)

	// Ink: both Annas drew on song 1, only the second on song 2.
	var s1, s2 struct{ ID int64 }
	a.do("POST", "/api/songs", map[string]string{"body": "Title: S1\n"}, &s1)
	a.do("POST", "/api/songs", map[string]string{"body": "Title: S2\n"}, &s2)
	stroke := func(id string) map[string]any {
		return map[string]any{"id": id, "tool": "pen", "w": 0.1, "s": "", "o": 0, "k": "", "p": [][]float64{{0, 0}, {1, 1}}}
	}
	a.do("PUT", "/api/ink/"+itoa(s1.ID)+"/"+itoa(aid), map[string]any{"base": 0, "strokes": []any{stroke("a1")}}, nil)
	a2.do("PUT", "/api/ink/"+itoa(s1.ID)+"/"+itoa(a2id), map[string]any{"base": 0, "strokes": []any{stroke("b1"), stroke("b2")}}, nil)
	a2.do("PUT", "/api/ink/"+itoa(s2.ID)+"/"+itoa(a2id), map[string]any{"base": 0, "strokes": []any{stroke("c1")}}, nil)
	var s3 struct{ ID int64 }
	a2.do("POST", "/api/songs", map[string]string{"body": "Title: S3\n"}, &s3)
	a2.do("POST", "/api/convs", map[string]any{"kind": "topic", "title": "Onderwerp", "text": "Bericht van de tweede Anna"}, nil)

	// Cross-band and self merges are refused.
	if code := x.do("POST", "/api/members/"+itoa(a2id)+"/merge", map[string]any{"into": aid}, nil); code != 404 {
		t.Fatalf("cross-band merge = %d", code)
	}
	if code := a.do("POST", "/api/members/"+itoa(a2id)+"/merge", map[string]any{"into": meID(x)}, nil); code != 404 {
		t.Fatalf("merge into other band = %d", code)
	}
	if code := a.do("POST", "/api/members/"+itoa(aid)+"/merge", map[string]any{"into": aid}, nil); code != 400 {
		t.Fatalf("self merge = %d", code)
	}

	path := "/api/members/" + itoa(a2id) + "/merge"
	want(t, b.do("POST", path, map[string]any{"into": aid}, nil), 404)
	want(t, a.do("POST", path, map[string]any{"into": aid}, nil), 404)
	var proof struct{ Proof string }
	want(t, a2.do("POST", "/api/account/merge-proof", map[string]any{"into": aid}, &proof), 200)
	payload := map[string]any{"into": aid, "proof": proof.Proof}
	want(t, b.do("POST", path, payload, nil), 404)
	want(t, b.do("POST", path, map[string]any{"into": bid, "proof": proof.Proof}, nil), 404)
	want(t, a.do("POST", path, payload, nil), 204)
	// Only the seat merged: a band never moves an account (band leader,
	// 20 Dec 2026), so the second account stays its owner's and signed in.
	want(t, a2.do("GET", "/api/me", nil, nil), 200)
	var left int
	st.DB.QueryRow(`SELECT count(*) FROM members WHERE id = ?`, a2id).Scan(&left)
	if left != 0 {
		t.Fatal("the merged seat is still there")
	}
	// What the second Anna made in the band is the first Anna's account's now.
	if miss, err := db.MissingOwners(ctx, st.DB); err != nil || len(miss) > 0 {
		t.Fatalf("after merge, rows without their author's account: %v %v", miss, err)
	}
	var moved int
	st.DB.QueryRow(`SELECT (SELECT count(*) FROM revisions r JOIN songs s ON s.id = r.song_id WHERE s.id = ?1 AND r.author_account = a.account_id)
		+ (SELECT count(*) FROM messages WHERE body = 'Bericht van de tweede Anna' AND author_account = a.account_id)
		FROM members a WHERE a.id = ?2`, s3.ID, aid).Scan(&moved)
	if moved != 2 {
		t.Fatalf("after merge %d of 2 rows are the first Anna's", moved)
	}
	want(t, a.do("POST", path, payload, nil), 404)
	var p plan
	b.do("GET", dec, nil, &p)
	got := answers(p)
	if len(p.Members) != 2 || got[itoa(aid)+" 2026-12-20 avond"] != "kan" || got[itoa(aid)+" 2026-12-21 middag"] != "misschien" || len(got) != 2 {
		t.Fatalf("after merge: members %+v answers %v", p.Members, got)
	}
	for _, m := range p.Members {
		if m.ID == aid && strings.Join(m.Roles, ",") != "gitaar,zang" {
			t.Fatalf("roles not merged: %+v", m)
		}
	}
	if len(p.Events) != 1 || p.Events[0].CreatedBy != "Anna" {
		t.Fatalf("event author not moved: %+v", p.Events)
	}
	type inkLayer struct {
		Layer   int64
		Strokes []map[string]any
	}
	for song, want := range map[int64]int{s1.ID: 3, s2.ID: 1} {
		var ls []inkLayer
		b.do("GET", "/api/ink/"+itoa(song), nil, &ls)
		if len(ls) != 1 || ls[0].Layer != aid || len(ls[0].Strokes) != want {
			t.Fatalf("ink after merge, song %d: %+v", song, ls)
		}
	}
	var n int
	st.DB.QueryRow(`SELECT count(*) FROM members WHERE id = ?`, a2id).Scan(&n)
	if n != 0 {
		t.Fatal("merged member still exists")
	}
	if code := b.do("POST", "/api/members/"+itoa(a2id)+"/merge", map[string]any{"into": bid}, nil); code != 404 {
		t.Fatalf("merge gone member = %d", code)
	}
}

func TestPlannerChangesSeenAndStale(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws1, _ := st.CreateWorkspace(ctx, "One")
	ws2, _ := st.CreateWorkspace(ctx, "Two")
	a := joined(t, ts, st, ws1, "Anna")
	b := joined(t, ts, st, ws1, "Bas")
	x := joined(t, ts, st, ws2, "X")
	aid, bid := meID(a), meID(b)
	// What is new since the last visit, as the Planner marks it: changes by
	// others after last_seen, nothing before a first visit (a peek, no seen=1).
	unseen := func(c *client) int {
		var p struct {
			LastSeen int64 `json:"last_seen"`
			First    bool  `json:"first_visit"`
			Changes  []store.Change
		}
		if code := c.do("GET", dec, nil, &p); code != 200 {
			t.Fatalf("planner = %d", code)
		}
		if p.First {
			return 0
		}
		n := 0
		for _, ch := range p.Changes {
			if ch.At > p.LastSeen {
				n++
			}
		}
		return n
	}
	set := func(c *client, day, part string, ans any) {
		if code := c.do("PUT", "/api/planner/availability", map[string]any{"day": day, "part": part, "answer": ans}, nil); code != 204 {
			t.Fatalf("set = %d", code)
		}
	}
	type full struct {
		plan
		LastSeen  int64 `json:"last_seen"`
		Changes   []store.Change
		StaleDays int `json:"stale_days"`
		First     bool `json:"first_visit"`
	}

	// A opens the planner (marks seen); B changes things afterwards.
	var p0 full
	a.do("GET", dec+"&seen=1", nil, &p0)
	if p0.StaleDays != 42 || len(p0.Changes) != 0 || !p0.First {
		t.Fatalf("first visit = %+v", p0)
	}
	time.Sleep(5 * time.Millisecond)
	set(b, "2026-12-20", "avond", "kan")
	set(b, "2026-12-20", "avond", "misschien") // replaces the earlier change
	set(b, "2026-12-21", "middag", "niet")
	var e store.Event
	b.do("POST", "/api/planner/events", map[string]any{"day": "2026-12-22", "part": "avond", "kind": "repetitie"}, &e)
	b.do("DELETE", "/api/planner/events/"+itoa(e.ID), nil, nil)
	set(a, "2026-12-20", "middag", "kan") // own changes never count

	if n := unseen(a); n != 4 {
		t.Fatalf("A unseen = %d, want 4", n)
	}
	if n := unseen(b); n != 0 {
		t.Fatalf("B unseen before a first visit = %d, want 0", n)
	}
	if n := unseen(x); n != 0 {
		t.Fatalf("other band unseen = %d", n)
	}

	// Without seen=1 the visit isn't recorded; last_seen stays put.
	var p1 full
	a.do("GET", dec, nil, &p1)
	if p1.LastSeen < p0.LastSeen || len(p1.Changes) != 4 || unseen(a) != 4 || p1.First {
		t.Fatalf("peek = last_seen %d->%d changes %+v", p0.LastSeen, p1.LastSeen, p1.Changes)
	}
	newer := 0
	for _, c := range p1.Changes {
		if c.Member != bid || c.Name != "Bas" {
			t.Fatalf("change by %+v", c)
		}
		if c.At > p1.LastSeen {
			newer++
		}
	}
	if newer != 4 || p1.Changes[0].What != "geschrapt" || p1.Changes[0].EventKind != "repetitie" {
		t.Fatalf("changes = %+v", p1.Changes)
	}
	// Opening with seen=1 returns the old last_seen, then the badge is clear.
	var p2 full
	a.do("GET", dec+"&seen=1", nil, &p2)
	if p2.LastSeen != p1.LastSeen || len(p2.Changes) != 4 {
		t.Fatalf("open = %d %d", p2.LastSeen, len(p2.Changes))
	}
	if n := unseen(a); n != 0 {
		t.Fatalf("after visit unseen = %d", n)
	}
	var p3 full
	a.do("GET", dec+"&seen=1", nil, &p3)
	if p3.LastSeen <= p2.LastSeen {
		t.Fatalf("last_seen did not move: %d", p3.LastSeen)
	}
	for _, c := range p3.Changes {
		if c.At > p3.LastSeen {
			t.Fatalf("still unseen after visit: %+v", c)
		}
	}
	if len(p3.Changes) != 4 {
		t.Fatalf("recent changes (3 days) should still be listed: %d", len(p3.Changes))
	}
	b.do("POST", "/api/planner/seen", nil, nil)
	if n := unseen(b); n != 0 {
		t.Fatalf("B after seen = %d", n)
	}

	// Staleness: an old answer stays old until confirmed; confirming is not a change.
	future := time.Now().AddDate(0, 1, 0).Format("2006-01-02")
	past := time.Now().AddDate(0, 0, -3).Format("2006-01-02")
	set(a, future, "avond", "kan")
	set(a, past, "avond", "kan")
	old := time.Now().Add(-60 * 24 * time.Hour).Unix()
	st.DB.Exec(`UPDATE availability SET updated_at = ?, confirmed_at = ? WHERE member_id = ?`, old, old, aid)
	b.do("POST", "/api/planner/seen", nil, nil)
	before := unseen(b)
	var stale struct {
		MyStale int `json:"my_stale"`
	}
	var future0 int
	st.DB.QueryRow(`SELECT count(*) FROM availability WHERE member_id = ? AND day >= ?`, aid, time.Now().Format("2006-01-02")).Scan(&future0)
	a.do("GET", dec, nil, &stale)
	if stale.MyStale != future0 || future0 < 1 {
		t.Fatalf("my_stale = %d, want %d (the past one doesn't count)", stale.MyStale, future0)
	}
	var conf struct{ Confirmed int64 }
	today := time.Now().Format("2006-01-02")
	if code := a.do("POST", "/api/planner/confirm", map[string]any{"today": today, "month": future[:7]}, &conf); code != 200 || conf.Confirmed != 1 {
		t.Fatalf("confirm month = %d %+v", code, conf)
	}
	if code := a.do("POST", "/api/planner/confirm", map[string]any{"today": "x"}, nil); code != 400 {
		t.Fatalf("bad confirm = %d", code)
	}
	var p4 full
	a.do("GET", "/api/planner?from="+past+"&to="+future, nil, &p4)
	for _, av := range p4.Availability {
		if av.Member != aid {
			continue
		}
		if av.Updated != old {
			t.Fatalf("confirm changed updated_at: %+v", av)
		}
		switch av.Day {
		case future:
			if av.Confirmed <= old {
				t.Fatalf("future answer not confirmed: %+v", av)
			}
		case past:
			if av.Confirmed != old {
				t.Fatalf("past answer was confirmed: %+v", av)
			}
		}
	}
	if n := unseen(b); n != before {
		t.Fatalf("confirming showed up as a change: %d -> %d", before, n)
	}
	a.do("POST", "/api/planner/confirm", map[string]any{"today": today}, nil)
	a.do("GET", dec, nil, &stale)
	if stale.MyStale != 0 {
		t.Fatalf("my_stale after confirm = %d", stale.MyStale)
	}
	// Repeating the same answer also only confirms.
	set(a, future, "avond", "kan")
	if n := unseen(b); n != before {
		t.Fatalf("same answer showed up as a change: %d -> %d", before, n)
	}
	// Confirm without a month: all answers from today on (not the past one).
	set(a, future, "middag", "niet")
	var want int64
	st.DB.QueryRow(`SELECT count(*) FROM availability WHERE member_id = ? AND day >= ?`, aid, today).Scan(&want)
	st.DB.Exec(`UPDATE availability SET confirmed_at = ? WHERE member_id = ?`, old, aid)
	if a.do("POST", "/api/planner/confirm", map[string]any{"today": today}, &conf); conf.Confirmed != want || want < 2 {
		t.Fatalf("confirm all = %+v", conf)
	}
}

// A background job can finish while a member submits a planner response.
// Hold the writer across the request so SQLite must wait before reading.
func TestPlannerAnswerDuringWrite(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, err := st.CreateWorkspace(ctx, "Planner")
	if err != nil {
		t.Fatal(err)
	}
	c := joined(t, ts, st, ws, "Test")
	var m store.Member
	want(t, c.do("GET", "/api/me", nil, &m), 200)
	tx, err := st.DB.BeginTx(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, "UPDATE accounts SET admin_at=admin_at"); err != nil {
		t.Fatal(err)
	}
	result := make(chan error, 1)
	go func() { result <- st.SetAvailability(ctx, m, "2026-12-20", "avond", "kan") }()
	select {
	case err := <-result:
		t.Fatalf("answer before writer finished: %v", err)
	case <-time.After(60 * time.Millisecond):
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	if err := <-result; err != nil {
		t.Fatal(err)
	}
	var p plan
	want(t, c.do("GET", dec, nil, &p), 200)
	if got := answers(p)[itoa(m.ID)+" 2026-12-20 avond"]; got != "kan" {
		t.Fatalf("answer = %q", got)
	}
}

// The bar badge counts what needs me (the one rule, UX §4ad *Kom je?*):
// day parts in the next 30 days with an event that is not geschrapt and no
// answer of mine, never changes by others. The list behind the count feeds
// Komend's line and the day sheet's Volgende.
func TestPlannerOpenAsks(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Een")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	open := func(c *client, today string) int {
		var u struct{ Count int }
		if code := c.do("GET", "/api/planner/open?today="+today, nil, &u); code != 200 {
			t.Fatalf("open = %d", code)
		}
		return u.Count
	}
	if n := open(a, "2026-12-19"); n != 0 {
		t.Fatalf("nothing planned = %d", n)
	}
	var e1, e2, far store.Event
	a.do("POST", "/api/planner/events", map[string]any{"day": "2026-12-22", "part": "avond", "kind": "repetitie"}, &e1)
	a.do("POST", "/api/planner/events", map[string]any{"day": "2026-12-27", "part": "avond", "kind": "optreden"}, &e2)
	a.do("POST", "/api/planner/events", map[string]any{"day": "2027-03-01", "part": "avond", "kind": "repetitie"}, &far)
	if e1.ID == 0 || e2.ID == 0 || far.ID == 0 {
		t.Fatal("setup events")
	}
	if n := open(b, "2026-12-19"); n != 2 {
		t.Fatalf("two asks within 30 days = %d", n)
	}
	var l struct {
		Count int
		Asks  []store.OpenAsk
	}
	b.do("GET", "/api/planner/open?today=2026-12-19", nil, &l)
	if l.Count != 2 || len(l.Asks) != 2 || l.Asks[0].Event != e1.ID || l.Asks[0].Day != "2026-12-22" || l.Asks[0].Kind != "repetitie" || l.Asks[1].Event != e2.ID || l.Asks[1].Kind != "optreden" {
		t.Fatalf("asks = %+v", l)
	}
	// A cancelled event asks nothing.
	var e3 store.Event
	a.do("POST", "/api/planner/events", map[string]any{"day": "2026-12-29", "part": "avond", "kind": "repetitie"}, &e3)
	if n := open(b, "2026-12-19"); n != 3 {
		t.Fatalf("a third ask = %d", n)
	}
	a.do("PUT", "/api/planner/events/"+itoa(e3.ID)+"/state", map[string]any{"state": "geschrapt", "rev": e3.Rev}, nil)
	if n := open(b, "2026-12-19"); n != 2 {
		t.Fatalf("geschrapt still asks = %d", n)
	}
	// Others answering is a change, not a to-do for Bas.
	a.do("PUT", "/api/planner/availability", map[string]any{"day": "2026-12-22", "part": "avond", "answer": "kan"}, nil)
	if n := open(b, "2026-12-19"); n != 2 {
		t.Fatalf("Anna's answer changes Bas's count = %d", n)
	}
	if n := open(a, "2026-12-19"); n != 1 {
		t.Fatalf("Anna answered one = %d", n)
	}
	b.do("PUT", "/api/planner/availability", map[string]any{"day": "2026-12-27", "part": "avond", "answer": "misschien"}, nil)
	if n := open(b, "2026-12-19"); n != 1 {
		t.Fatalf("Bas answered the gig = %d", n)
	}
	// Past days do not ask.
	if n := open(b, "2026-12-23"); n != 0 {
		t.Fatalf("after the rehearsal = %d", n)
	}
	if code := b.do("GET", "/api/planner/open?today=gisteren", nil, nil); code != 400 {
		t.Fatalf("bad today = %d", code)
	}
}

// Calendar entries carry their zone (a phone in another zone shows the right
// hour), an end (the set's end, or three hours) and a URL back to the page.
func TestICSZonedWithURL(t *testing.T) {
	evs := []store.Event{
		{ID: 1, Day: "2027-01-14", Part: "avond", Kind: "optreden", Start: "20:30", Place: "De Kroeg", Rev: 1, Details: &store.GigDetails{SetEnd: "00:30"}},
		{ID: 2, Day: "2027-07-01", Part: "avond", Kind: "repetitie", Start: "19:30", Rev: 1},
		{ID: 3, Day: "2027-07-02", Part: "middag", Kind: "repetitie", Rev: 1},
	}
	out := ics("B", "h", evs, func(e store.Event) string { return "https://akkoord.example/b/b/afspraak/" + itoa(e.ID) })
	for _, want := range []string{
		"BEGIN:VTIMEZONE\r\nTZID:Europe/Amsterdam\r\n", "TZNAME:CEST", "TZNAME:CET", "END:VTIMEZONE",
		"DTSTART;TZID=Europe/Amsterdam:20270114T203000\r\nDTEND;TZID=Europe/Amsterdam:20270115T003000\r\n",
		"DTSTART;TZID=Europe/Amsterdam:20270701T193000\r\nDTEND;TZID=Europe/Amsterdam:20270701T223000\r\n",
		"DTSTART;VALUE=DATE:20270702\r\nDTEND;VALUE=DATE:20270703\r\n",
		"URL:https://akkoord.example/b/b/afspraak/1\r\n", "URL:https://akkoord.example/b/b/afspraak/3\r\n",
	} {
		if !strings.Contains(out, want) {
			t.Errorf("missing %q in\n%s", want, out)
		}
	}
	if strings.Contains(out, "\r\nDURATION:") || strings.Contains(out, "DTSTART:2027") {
		t.Errorf("floating time or DURATION:\n%s", out)
	}
	if strings.Index(out, "END:VTIMEZONE") > strings.Index(out, "BEGIN:VEVENT") {
		t.Error("VTIMEZONE after the first VEVENT")
	}
}

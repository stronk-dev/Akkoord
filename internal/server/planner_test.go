package server

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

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
		!strings.Contains(body, "DTSTART:"+start) || !strings.Contains(body, `LOCATION:Café de Zon\, Utrecht`) ||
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
	out := ics("B", "h", []store.Event{{ID: 1, Day: "2026-12-20", Part: "middag", Kind: "repetitie", Note: long, Rev: 1}}, time.Now())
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
	if code := a2.do("POST", "/api/join", map[string]any{"token": tok, "name": " anna "}, &warn); code != 409 || !warn.NameTaken {
		t.Fatalf("dup join = %d %+v", code, warn)
	}
	if code := a2.do("GET", "/api/me", nil, nil); code != 401 {
		t.Fatalf("warned join must not log in: %d", code)
	}
	if code := a2.do("POST", "/api/join", map[string]any{"token": tok, "name": "anna", "force": true}, nil); code != 200 {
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

	if code := b.do("POST", "/api/members/"+itoa(a2id)+"/merge", map[string]any{"into": aid}, nil); code != 204 {
		t.Fatalf("merge = %d", code)
	}
	// The second device is now Anna.
	if id := meID(a2); id != aid {
		t.Fatalf("merged device is member %d, want %d", id, aid)
	}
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
	var n int
	st.DB.QueryRow(`SELECT count(*) FROM members WHERE id = ?`, a2id).Scan(&n)
	if n != 0 {
		t.Fatal("merged member still exists")
	}
	if code := b.do("POST", "/api/members/"+itoa(a2id)+"/merge", map[string]any{"into": bid}, nil); code != 404 {
		t.Fatalf("merge gone member = %d", code)
	}
}

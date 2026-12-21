package server

import (
	"bufio"
	"context"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"testing"
	"time"
)

// stream opens /api/live for c and returns a channel of decoded events.
func stream(t *testing.T, c *client, id string) (<-chan liveEvent, func()) {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	req, _ := http.NewRequestWithContext(ctx, "GET", c.url+"/api/live?client="+id+"&where=/liedjes", nil)
	res, err := c.c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	if res.StatusCode != 200 || !strings.HasPrefix(res.Header.Get("Content-Type"), "text/event-stream") {
		t.Fatalf("live = %d %q", res.StatusCode, res.Header.Get("Content-Type"))
	}
	ch := make(chan liveEvent, 32)
	go func() {
		defer close(ch)
		sc := bufio.NewScanner(res.Body)
		for sc.Scan() {
			if d, ok := strings.CutPrefix(sc.Text(), "data: "); ok {
				var ev liveEvent
				json.Unmarshal([]byte(d), &ev)
				ch <- ev
			}
		}
	}()
	return ch, func() { cancel(); res.Body.Close() }
}

// next returns the first event of the given type within a second.
func next(t *testing.T, ch <-chan liveEvent, typ string) (liveEvent, bool) {
	t.Helper()
	end := time.After(time.Second)
	for {
		select {
		case ev, ok := <-ch:
			if !ok {
				return liveEvent{}, false
			}
			if ev.Type == typ {
				return ev, true
			}
		case <-end:
			return liveEvent{}, false
		}
	}
}

func TestLive(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws1, _ := st.CreateWorkspace(ctx, "One")
	ws2, _ := st.CreateWorkspace(ctx, "Two")
	a := joined(t, ts, st, ws1, "Anna")
	b := joined(t, ts, st, ws1, "Bas")
	x := joined(t, ts, st, ws2, "X")

	if code := newClient(t, ts.URL).do("GET", "/api/live", nil, nil); code != 401 {
		t.Fatalf("anonymous live = %d", code)
	}
	ach, aclose := stream(t, a, "pageA")
	defer aclose()
	xch, xclose := stream(t, x, "pageX")
	defer xclose()
	if ev, ok := next(t, ach, "presence"); !ok || len(ev.Here) != 1 || ev.Here[0].Name != "Anna" || ev.Here[0].Where != "/liedjes" {
		t.Fatalf("presence = %+v", ev)
	}

	// A save by Bas reaches Anna's page, not the other band's.
	var doc struct{ ID int64 }
	if code := b.do("POST", "/api/songs", map[string]string{"body": "Title: Live\n"}, &doc); code != 201 {
		t.Fatalf("create = %d", code)
	}
	ev, ok := next(t, ach, "changed")
	if !ok || ev.Topic != "songs" || ev.By != "Bas" {
		t.Fatalf("changed = %+v %v", ev, ok)
	}
	if ev, ok := next(t, xch, "changed"); ok {
		t.Fatalf("other band got %+v", ev)
	}
	// Failed writes say nothing.
	if code := b.do("PUT", "/api/songs/"+itoa(doc.ID), map[string]any{"body": "x", "base": 99}, nil); code != 409 {
		t.Fatalf("stale = %d", code)
	}
	if ev, ok := next(t, ach, "changed"); ok {
		t.Fatalf("stale write announced: %+v", ev)
	}

	// Relay: an ephemeral pointer from Bas, with his name added by the server.
	if code := b.do("POST", "/api/live", map[string]any{"data": map[string]any{"kind": "pointer", "song": doc.ID}}, nil); code != 204 {
		t.Fatalf("relay = %d", code)
	}
	ev, ok = next(t, ach, "relay")
	if !ok || ev.By != "Bas" || !strings.Contains(string(ev.Data), `"pointer"`) {
		t.Fatalf("relay = %+v", ev)
	}
	if ev, ok := next(t, xch, "relay"); ok {
		t.Fatalf("other band got relay %+v", ev)
	}
	big := strings.Repeat("x", liveMaxBody)
	if code := b.do("POST", "/api/live", map[string]any{"data": big}, nil); code != 400 {
		t.Fatalf("oversized relay = %d", code)
	}
}

// postWhere sends a presence update for page id: {where, doing}.
func postWhere(t *testing.T, c *client, id string, body map[string]any) int {
	t.Helper()
	b, _ := json.Marshal(body)
	req, _ := http.NewRequest("POST", c.url+"/api/live", strings.NewReader(string(b)))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Akkoord", "1")
	req.Header.Set("X-Akkoord-Client", id)
	res, err := c.c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	return res.StatusCode
}

// presenceOf waits for a presence event in which member name's page matches ok.
func presenceOf(t *testing.T, ch <-chan liveEvent, name string, ok func(livePresence) bool) (livePresence, bool) {
	t.Helper()
	end := time.After(2 * time.Second)
	var last livePresence
	for {
		select {
		case ev, open := <-ch:
			if !open {
				return last, false
			}
			if ev.Type != "presence" {
				continue
			}
			for _, h := range ev.Here {
				if h.Name == name {
					last = h
					if ok(h) {
						return h, true
					}
				}
			}
		case <-end:
			return last, false
		}
	}
}

// Presence detail (16 Dec): where a page is and what it does, validated,
// only within the band, only to full members, and never when the person
// switched it off under Ik → Privacy.
func TestLivePresenceDetail(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws1, _ := st.CreateWorkspace(ctx, "One")
	ws2, _ := st.CreateWorkspace(ctx, "Two")
	a := joined(t, ts, st, ws1, "Anna")
	k := joined(t, ts, st, ws1, "Kees")
	l := joined(t, ts, st, ws1, "Lotte")
	setTierDB(t, st, l, "aanhang")
	x := joined(t, ts, st, ws2, "X")

	kch, kclose := stream(t, k, "pageK")
	defer kclose()
	lch, lclose := stream(t, l, "pageL")
	defer lclose()
	xch, xclose := stream(t, x, "pageX")
	defer xclose()
	_, aclose := stream(t, a, "pageA")
	defer aclose()

	// doing is an enum; where must be an app path.
	for _, bad := range []string{"typing", "EDIT", "edit "} {
		if code := postWhere(t, a, "pageA", map[string]any{"doing": bad}); code != 400 {
			t.Fatalf("doing %q = %d", bad, code)
		}
	}
	if code := postWhere(t, a, "pageA", map[string]any{"where": "/liedjes/7", "doing": "edit"}); code != 204 {
		t.Fatalf("where = %d", code)
	}
	if p, ok := presenceOf(t, kch, "Anna", func(p livePresence) bool { return p.Doing == "edit" }); !ok || p.Where != "/liedjes/7" {
		t.Fatalf("Kees sees %+v", p)
	}
	for _, step := range []struct{ path, doing string }{
		{"/liedjes/7", "play"}, {"/liedjes/7", "sing"}, {"/liedjes/7", "play"},
		{"/liedjes/7", ""}, {"/oefenen", "practice"}, {"/oefenen", ""},
	} {
		want(t, postWhere(t, a, "pageA", map[string]any{"where": step.path, "doing": step.doing}), 204)
		if p, ok := presenceOf(t, kch, "Anna", func(p livePresence) bool {
			return p.Where == step.path && p.Doing == step.doing
		}); !ok {
			t.Fatalf("expected %+v, Kees saw %+v", step, p)
		}
	}
	for _, bad := range []string{"https://evil.example/x", "liedjes", "/" + strings.Repeat("x", 130)} {
		postWhere(t, a, "pageA", map[string]any{"where": bad})
		if p, ok := presenceOf(t, kch, "Anna", func(p livePresence) bool { return p.Where == "" }); !ok {
			t.Fatalf("where %q kept: %+v", bad, p)
		}
		postWhere(t, a, "pageA", map[string]any{"where": "/liedjes/7"})
		presenceOf(t, kch, "Anna", func(p livePresence) bool { return p.Where == "/liedjes/7" })
	}
	// Aanhang see who is there, not where or what.
	if p, ok := presenceOf(t, lch, "Anna", func(livePresence) bool { return true }); !ok || p.Where != "" || p.Doing != "" {
		t.Fatalf("aanhang sees %+v %v", p, ok)
	}
	// Another band hears nothing of it.
	for end := time.After(300 * time.Millisecond); ; {
		select {
		case ev := <-xch:
			for _, h := range ev.Here {
				if h.Name != "X" {
					t.Fatalf("other band got %+v", ev)
				}
			}
			continue
		case <-end:
		}
		break
	}

	// Switched off: open pages drop where and doing at once, new posts too.
	want(t, a.do("PUT", "/api/me/privacy", map[string]any{"show_where": false}, nil), 200)
	if p, ok := presenceOf(t, kch, "Anna", func(p livePresence) bool { return p.Where == "" && p.Doing == "" }); !ok {
		t.Fatalf("hidden, Kees still sees %+v", p)
	}
	want(t, postWhere(t, a, "pageA", map[string]any{"where": "/opnames/3", "doing": "listen"}), 204)
	want(t, postWhere(t, a, "pageA", map[string]any{"where": "/liedjes/7", "doing": "sing"}), 204)
	want(t, postWhere(t, a, "pageA", map[string]any{"where": "/oefenen", "doing": "practice"}), 204)
	_, a2close := stream(t, a, "pageA2") // a new page: its ?where= is dropped too
	defer a2close()
	if p, ok := presenceOf(t, kch, "Anna", func(p livePresence) bool { return p.Where != "" || p.Doing != "" }); ok {
		t.Fatalf("hidden, Kees sees %+v", p)
	}
	var pv struct {
		Privacy struct {
			ShowWhere bool `json:"show_where"`
		}
	}
	want(t, a.do("GET", "/api/me/privacy", nil, &pv), 200)
	if pv.Privacy.ShowWhere {
		t.Fatal("show_where still on")
	}
	want(t, a.do("PUT", "/api/me/privacy", map[string]any{"show_where": true}, nil), 200)
	want(t, postWhere(t, a, "pageA", map[string]any{"where": "/planner"}), 204)
	if p, ok := presenceOf(t, kch, "Anna", func(p livePresence) bool { return p.Where == "/planner" }); !ok {
		t.Fatalf("back on, Kees sees %+v", p)
	}
}

// Presence states: a hidden page stays listed as away (no where, no doing),
// a dropped page shows its member as left for the grace and then not at all,
// a quick reconnect shows nothing in between, and a hidden page stops
// counting after the away limit and is told so.
func TestLivePresenceStates(t *testing.T) {
	ts, st := setupWith(t, WithPresence(900*time.Millisecond, 2500*time.Millisecond))
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	a := joined(t, ts, st, ws, "Anna")
	k := joined(t, ts, st, ws, "Kees")
	kch, kclose := stream(t, k, "pageK")
	defer kclose()
	open := func(q string) (<-chan liveEvent, func()) {
		t.Helper()
		ctx, cancel := context.WithCancel(context.Background())
		req, _ := http.NewRequestWithContext(ctx, "GET", a.url+"/api/live?client=pageA&"+q, nil)
		res, err := a.c.Do(req)
		if err != nil || res.StatusCode != 200 {
			t.Fatalf("live %s: %v", q, err)
		}
		ch := make(chan liveEvent, 32)
		go func() {
			defer close(ch)
			sc := bufio.NewScanner(res.Body)
			for sc.Scan() {
				if d, ok := strings.CutPrefix(sc.Text(), "data: "); ok {
					var ev liveEvent
					json.Unmarshal([]byte(d), &ev)
					ch <- ev
				}
			}
		}()
		stop := func() { cancel(); res.Body.Close() }
		t.Cleanup(stop) // a failed check must not leave a stream that keeps the test server open
		return ch, stop
	}
	gone := func(why string) {
		t.Helper()
		end := time.After(3 * time.Second)
		for {
			select {
			case ev := <-kch:
				if ev.Type != "presence" {
					continue
				}
				found := false
				for _, h := range ev.Here {
					found = found || h.Name == "Anna"
				}
				if !found {
					return
				}
			case <-end:
				t.Fatal(why)
			}
		}
	}
	now := func() string { return strconv.FormatInt(time.Now().UnixMilli(), 10) }

	_, aclose := open("where=/liedjes/7")
	if _, ok := presenceOf(t, kch, "Anna", func(p livePresence) bool { return p.State == "" && p.Where == "/liedjes/7" }); !ok {
		t.Fatal("visible page not listed")
	}
	// Tab switch: the visible stream closes and a hidden one opens at once.
	aclose()
	ach, aclose := open("away=" + now() + "&where=/liedjes/7")
	if p, ok := presenceOf(t, kch, "Anna", func(p livePresence) bool { return p.State != "" }); !ok || p.State != "away" || p.Where != "" || p.Doing != "" {
		t.Fatalf("hidden page = %+v %v", p, ok)
	}
	postWhere(t, a, "pageA", map[string]any{"where": "/opnames/3", "doing": "listen"})
	for end := time.After(400 * time.Millisecond); ; {
		select {
		case ev := <-kch:
			for _, h := range ev.Here {
				if h.Name == "Anna" && (h.Where != "" || h.Doing != "" || h.State != "away") {
					t.Fatalf("hidden page leaks %+v", h)
				}
			}
			continue
		case <-end:
		}
		break
	}
	// The away limit: the band stops seeing it, without "net nog hier", and the page is told.
	gone("expired hidden page still listed")
	if _, ok := next(t, ach, "away"); !ok {
		t.Fatal("hidden page not told its time is up")
	}
	aclose()
	if p, ok := presenceOf(t, kch, "Anna", func(livePresence) bool { return true }); ok {
		t.Fatalf("expired page left a mark: %+v", p)
	}
	// An old timestamp is expired at once; bg=1 never counts.
	_, oclose := open("away=1000")
	if p, ok := presenceOf(t, kch, "Anna", func(livePresence) bool { return true }); ok {
		t.Fatalf("stale hidden page listed: %+v", p)
	}
	oclose()

	// A dropped stream: left after the rejoin window, then gone after the grace.
	_, aclose = open("where=/liedjes")
	presenceOf(t, kch, "Anna", func(p livePresence) bool { return p.State == "" })
	aclose()
	if p, ok := presenceOf(t, kch, "Anna", func(p livePresence) bool { return p.State == "left" }); !ok || p.Where != "" {
		t.Fatalf("dropped page = %+v %v", p, ok)
	}
	gone("left mark outlived the grace")

	// Sign-out ends pages on purpose: no mark.
	_, aclose = open("where=/liedjes")
	defer aclose()
	presenceOf(t, kch, "Anna", func(p livePresence) bool { return p.State == "" })
	want(t, a.do("POST", "/api/logout", nil, nil), 204)
	if p, ok := presenceOf(t, kch, "Anna", func(p livePresence) bool { return p.State == "left" }); ok {
		t.Fatalf("signed out shows %+v", p)
	}
}

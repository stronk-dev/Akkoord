package server

import (
	"bufio"
	"context"
	"encoding/json"
	"net/http"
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

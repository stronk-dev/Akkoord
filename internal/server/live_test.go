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

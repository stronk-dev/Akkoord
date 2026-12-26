package server

import (
	"bufio"
	"context"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
	"github.com/stronk-dev/akkoord/internal/store"
)

// A band's event visits only that band's streams, however many other bands
// are connected, and leaving cleans every index.
func TestLiveFanoutOnlyToTheBand(t *testing.T) {
	h := newHub()
	defer h.close()
	var all []*liveConn
	join := func(band, member int64) *liveConn {
		c := &liveConn{ws: band, acct: member, tier: "lid", pres: livePresence{Member: member}, mine: map[int64]bool{member: true}, sess: "s" + strconv.FormatInt(member, 10), ch: make(chan []byte, 4), revoked: make(chan struct{})}
		if !h.add(c) {
			t.Fatal("hub full")
		}
		all = append(all, c)
		return c
	}
	mine := []*liveConn{join(1, 1), join(1, 2), join(1, 3)}
	for i := range int64(2000) {
		join(2+i%50, 100+i)
	}
	visited := 0
	h.publishTo(1, liveEvent{Type: "changed", Topic: "songs"}, func(int64) bool { visited++; return true })
	if visited != len(mine) {
		t.Fatalf("publish to a band of %d visited %d streams", len(mine), visited)
	}
	for _, c := range all {
		want := 0
		if c.ws == 1 {
			want = 1
		}
		if len(c.ch) != want {
			t.Fatalf("member %d in band %d got %d events", c.pres.Member, c.ws, len(c.ch))
		}
	}
	if !h.sessionOpen("s2") || h.sessionOpen("nobody") {
		t.Fatal("session index")
	}
	for _, c := range all {
		h.leave(c)
	}
	if h.count() != 0 || len(h.byWS) != 0 || len(h.byMember) != 0 || len(h.byMine) != 0 || len(h.byAcct) != 0 || len(h.bySess) != 0 {
		t.Fatalf("indexes not empty after everyone left: %d %d %d %d %d %d", h.count(), len(h.byWS), len(h.byMember), len(h.byMine), len(h.byAcct), len(h.bySess))
	}
}

func setupLive(t *testing.T, opts ...Option) (*httptest.Server, *store.Store) {
	conn, err := dbtest.Open(context.Background(), filepath.Join(t.TempDir(), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	h := New(conn, opts...).(Handler)
	ts := httptest.NewServer(h)
	t.Cleanup(func() { h.Close(); ts.Close() })
	return ts, &store.Store{DB: conn}
}

// openLive opens a stream and returns its status, Retry-After, the retry
// delay it asked for (ms) and a closer.
func openLive(t *testing.T, c *client, id string) (int, string, int, func()) {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	req, _ := http.NewRequestWithContext(ctx, "GET", c.url+"/api/live?client="+id, nil)
	res, err := c.c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	retry := -1
	if res.StatusCode == 200 {
		line, _ := bufio.NewReader(res.Body).ReadString('\n')
		if v, ok := strings.CutPrefix(strings.TrimSpace(line), "retry: "); ok {
			retry, _ = strconv.Atoi(v)
		}
	}
	return res.StatusCode, res.Header.Get("Retry-After"), retry, func() { cancel(); res.Body.Close() }
}

// The cap is configurable; past it a stream gets 503 with a Retry-After, and
// a closed stream frees its place.
func TestLiveCap(t *testing.T) {
	ts, st := setupLive(t, WithLiveMax(2))
	ws, _ := st.CreateWorkspace(context.Background(), "Band")
	a := joined(t, ts, st, ws, "Anna")
	code1, _, _, close1 := openLive(t, a, "p1")
	code2, _, _, close2 := openLive(t, a, "p2")
	defer close2()
	code3, after, _, close3 := openLive(t, a, "p3")
	close3()
	if code1 != 200 || code2 != 200 || code3 != 503 {
		t.Fatalf("streams = %d %d %d, want 200 200 503", code1, code2, code3)
	}
	if n, err := strconv.Atoi(after); err != nil || n < 2 || n > 60 {
		t.Fatalf("Retry-After = %q", after)
	}
	close1()
	deadline := time.Now().Add(2 * time.Second)
	for {
		code, _, _, c := openLive(t, a, "p4")
		c()
		if code == 200 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("a freed place stays taken: %d", code)
		}
		time.Sleep(20 * time.Millisecond)
	}
	// No limit at all when asked for.
	ts2, st2 := setupLive(t, WithLiveMax(-1))
	ws2, _ := st2.CreateWorkspace(context.Background(), "Band")
	b := joined(t, ts2, st2, ws2, "Bas")
	for i := range 5 {
		code, _, _, c := openLive(t, b, "q"+strconv.Itoa(i))
		defer c()
		if code != 200 {
			t.Fatalf("unlimited: stream %d = %d", i, code)
		}
	}
}

// Every stream asks for its own reconnect delay, so a restart does not bring
// all pages back in the same second.
func TestLiveReconnectJitter(t *testing.T) {
	span := func(n int) (time.Duration, time.Duration) {
		lo, hi := time.Hour, time.Duration(0)
		for range 2000 {
			d := liveRetry(n)
			lo, hi = min(lo, d), max(hi, d)
		}
		return lo, hi
	}
	if lo, hi := span(10); lo < liveRetryMin || hi >= liveRetryMin+liveRetrySpread || hi-lo < liveRetrySpread*3/4 {
		t.Fatalf("10 streams: retry delays span %v..%v", lo, hi)
	}
	// Many streams: spread wide enough that they come back at about 250 a second.
	if lo, hi := span(10000); lo < liveRetryMin || hi >= liveRetryMin+40*time.Second || hi < liveRetryMin+30*time.Second {
		t.Fatalf("10000 streams: retry delays span %v..%v", lo, hi)
	}
	ts, st := setupLive(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Band")
	a := joined(t, ts, st, ws, "Anna")
	seen := map[int]bool{}
	for i := range 6 {
		code, _, retry, c := openLive(t, a, "p"+strconv.Itoa(i))
		c()
		if code != 200 || retry < int(liveRetryMin.Milliseconds()) || retry >= int((liveRetryMin+liveRetrySpread).Milliseconds()) {
			t.Fatalf("stream %d: %d, retry %d", i, code, retry)
		}
		seen[retry] = true
	}
	if len(seen) < 2 {
		t.Fatalf("six streams asked for the same retry delay: %v", seen)
	}
}

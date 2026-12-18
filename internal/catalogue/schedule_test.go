package catalogue

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/netcheck"
)

// A restart resumes within a minute; causes that may pass by themselves
// back off from 5 minutes to 6 hours; causes that need someone wait 12 h.
func TestRetryBackoff(t *testing.T) {
	cases := []struct {
		cause    string
		attempts int
		want     time.Duration
	}{
		{causeInterrupted, 0, time.Minute},
		{causeInterrupted, 9, time.Minute},
		{causeStalled, 1, 5 * time.Minute},
		{netcheck.Blocked, 2, 15 * time.Minute},
		{netcheck.DNS, 3, time.Hour},
		{netcheck.HTTP, 4, 6 * time.Hour},
		{netcheck.Other, 40, 6 * time.Hour},
		{causeStalled, 0, 5 * time.Minute}, // a state from before attempts were counted
		{causeSpace, 1, 12 * time.Hour},
		{causePolicy, 1, 12 * time.Hour},
		{causeFormat, 1, 12 * time.Hour},
		{causeChecksum, 1, 12 * time.Hour},
	}
	for _, c := range cases {
		if got := retryAfter(c.cause, c.attempts); got != c.want {
			t.Errorf("%s after %d: %v, want %v", c.cause, c.attempts, got, c.want)
		}
	}
}

// The production case: a build a restart interrupted during the import
// resumes at the next start without waiting for any cadence, reuses the
// finished download and imports from scratch. A failure backs off and
// says when it retries; Retry starts that one dataset at once.
func TestScheduleResumesAndRetries(t *testing.T) {
	csvData, _, pins := chordFixtures(t)
	cfg := &liveConfig{c: Config{Chordonomicon: true, Scope: "links", Cadence: "monthly"}}
	var gets atomic.Int64
	var fail atomic.Bool
	h := &http.Client{Transport: transport(func(r *http.Request) (*http.Response, error) {
		gets.Add(1)
		if fail.Load() {
			return nil, &netcheck.HostError{Host: "huggingface.co", Err: errors.New("connection refused")}
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(csvData)), ContentLength: int64(len(csvData)), Request: r}, nil
	})}
	clk := newClock()
	m := Manager{Dir: t.TempDir(), HTTP: h, Pinned: pins, Tick: 5 * time.Millisecond, Config: cfg.get, Now: clk.now,
		Free: func(string) (uint64, bool) { return 45 << 30, true }}
	ctx := t.Context()

	// Interrupted during the import, with the download complete on disk.
	r, err := m.resolve(ctx, h, "chordonomicon")
	if err != nil {
		t.Fatal(err)
	}
	if err = download(ctx, h, r, m.Dir+"/chordonomicon.part", nil); err != nil {
		t.Fatal(err)
	}
	writeDigest(t, m.Dir+"/chordonomicon.part.digest", r.digest)
	s := m.state("chordonomicon")
	s.Cause, s.Host, s.Error = explain(context.Canceled, "import", DefaultStall)
	s.Checked, s.Failed = clk.now().Unix(), clk.now().Unix()
	s.Progress = &Progress{Phase: "import", Step: 4, Steps: 5}
	if err = m.save(s); err != nil {
		t.Fatal(err)
	}
	d := m.Status(ctx)[1]
	if d.Cause != causeInterrupted || d.Next != clk.now().Unix()+60 || d.Error == "" {
		t.Fatalf("interrupted: %+v", d)
	}
	if want := "begint het importeren opnieuw"; !bytes.Contains([]byte(d.Error), []byte(want)) {
		t.Fatalf("interrupted text %q", d.Error)
	}
	if m.Due(ctx) {
		t.Fatal("due before its minute")
	}
	clk.add(time.Minute)
	if !m.Due(ctx) {
		t.Fatal("an interrupted build is not due after a minute")
	}

	// Loop: the first pass after a start resumes it.
	prior, priorEvery := StartDelay, CheckEvery
	StartDelay, CheckEvery = 10*time.Millisecond, time.Hour
	defer func() { StartDelay, CheckEvery = prior, priorEvery }()
	loopCtx, stop := context.WithCancel(ctx)
	var wg sync.WaitGroup
	wake := make(chan Request, 1)
	ran := make(chan struct{})
	go func() { Loop(loopCtx, wake, func() (Manager, bool) { return m, true }, &wg); close(ran) }()
	defer func() { stop(); <-ran; wg.Wait() }()
	before := gets.Load()
	waitFor(t, "resumed build", func() bool { x := m.Status(ctx)[1]; return x.Rows == 1 && !x.Running && x.Error == "" })
	if gets.Load() != before {
		t.Fatal("the finished download was fetched again", gets.Load()-before)
	}

	// A failure that may pass by itself backs off 5 minutes, then 15.
	fail.Store(true)
	if err = m.Retry(ctx, "chordonomicon"); err != nil {
		t.Fatal("unchanged release retried", err) // same digest: nothing to do
	}
	pins["chordonomicon"] = Source{ID: "chordonomicon", URL: pins["chordonomicon"].URL, Digest: "aa" + pins["chordonomicon"].Digest[2:], Size: pins["chordonomicon"].Size}
	if err = m.Retry(ctx, "chordonomicon"); err == nil {
		t.Fatal("failure not reported")
	}
	d = m.Status(ctx)[1]
	if d.Cause != netcheck.Other || d.Attempts != 1 || d.Next != clk.now().Unix()+300 || d.Rows != 1 {
		t.Fatalf("first failure: %+v", d)
	}
	clk.add(4 * time.Minute)
	if m.Due(ctx) {
		t.Fatal("due inside the backoff")
	}
	clk.add(time.Minute)
	if !m.Due(ctx) {
		t.Fatal("not due after the backoff")
	}
	_ = m.Refresh(ctx, false)
	if d = m.Status(ctx)[1]; d.Attempts != 2 || d.Next != clk.now().Unix()+900 {
		t.Fatalf("second failure: %+v", d)
	}
	// Opnieuw proberen does not wait for the backoff and resets it.
	fail.Store(false)
	pins["chordonomicon"] = Source{ID: "chordonomicon", URL: pins["chordonomicon"].URL, Digest: digestOf(csvData), Size: int64(len(csvData))}
	wake <- Request{ID: "chordonomicon"}
	waitFor(t, "retried build", func() bool { x := m.Status(ctx)[1]; return x.Error == "" && !x.Running })
	if d = m.Status(ctx)[1]; d.Attempts != 0 || d.Next != 0 {
		t.Fatalf("after retry: %+v", d)
	}
	if err = m.Retry(ctx, "choco"); err == nil {
		t.Fatal("a disabled dataset retried")
	}
	if err = m.Retry(ctx, "other"); err == nil {
		t.Fatal("an unknown dataset retried")
	}
}

// The machine's retry operation: a strict body, a known and enabled
// dataset, and busy when it already builds.
func TestServiceRetry(t *testing.T) {
	s, err := OpenService(t.TempDir(), 50<<30, func(string) (uint64, bool) { return 45 << 30, true })
	if err != nil {
		t.Fatal(err)
	}
	if _, code := call(t, s, "retry", map[string]string{"id": "musicbrainz"}); code != "refused" {
		t.Fatal("retry before configure", code)
	}
	s.state = remoteState{Configured: true, Config: Config{MusicBrainz: true, Scope: "links", Cadence: "monthly"}}
	if _, code := s.Handle(t.Context(), "retry", []byte(`{"id":"musicbrainz","force":true}`)); code != "conflict" {
		t.Fatal("unknown field accepted", code)
	}
	if _, code := call(t, s, "retry", map[string]string{"id": "other"}); code != "conflict" {
		t.Fatal("unknown dataset", code)
	}
	if _, code := call(t, s, "retry", map[string]string{"id": "choco"}); code != "refused" {
		t.Fatal("disabled dataset", code)
	}
	b, code := call(t, s, "retry", map[string]string{"id": "musicbrainz"})
	var out struct{ Busy bool }
	if code != "" || json.Unmarshal(b, &out) != nil || out.Busy {
		t.Fatal("retry", code, string(b))
	}
	if r := <-s.wake; r.ID != "musicbrainz" || r.Force {
		t.Fatal("request", r)
	}
	unlock, err := s.manager().lock(t.Context(), "musicbrainz")
	if err != nil {
		t.Fatal(err)
	}
	defer unlock()
	b, _ = call(t, s, "retry", map[string]string{"id": "musicbrainz"})
	if json.Unmarshal(b, &out) != nil || !out.Busy || len(s.wake) != 0 {
		t.Fatal("busy dataset", string(b))
	}
}

func waitFor(t *testing.T, label string, ok func() bool) {
	t.Helper()
	for end := time.Now().Add(10 * time.Second); !ok(); time.Sleep(10 * time.Millisecond) {
		if time.Now().After(end) {
			t.Fatal(label)
		}
	}
}

func digestOf(b []byte) string { return fmt.Sprintf("%x", sha256.Sum256(b)) }
func writeDigest(t *testing.T, path, digest string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(digest), 0600); err != nil {
		t.Fatal(err)
	}
}

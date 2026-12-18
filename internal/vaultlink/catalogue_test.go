//go:build linux || darwin

package vaultlink

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"errors"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/vaultdisk"
	"github.com/stronk-dev/akkoord/internal/vaulttest"
)

// fakeCatalogue answers queries at once, echoes the body, and holds a
// "refresh" for the given time like a long build would hold its lane.
type fakeCatalogue struct {
	hold time.Duration
	seen chan string
}

func (f *fakeCatalogue) Handle(ctx context.Context, op string, body []byte) ([]byte, string) {
	select {
	case f.seen <- op:
	default:
	}
	switch op {
	case "refresh":
		select {
		case <-time.After(f.hold):
		case <-ctx.Done():
		}
		return []byte("{}"), ""
	case "records":
		if bytes.Contains(body, []byte(`"rev":1`)) {
			return nil, "stale"
		}
		return append([]byte(`{"echo":`), append(body, '}')...), ""
	case "drop":
		return nil, "refused"
	}
	return []byte("{}"), ""
}

type pair struct {
	hub  *Hub
	stop func()
}

// startPair starts an app hub and an in-process worker over mutual TLS on
// loopback. cat == nil is a v1 worker: objects only, no capabilities.
func startPair(t *testing.T, cat CatalogueService) pair {
	t.Helper()
	serverDir, workerDir, _ := vaulttest.Certificates(t)
	l, err := net.Listen("tcp4", "127.0.0.1:0")
	processCheck(t, err)
	addr := l.Addr().String()
	processCheck(t, l.Close())
	cfg := Config{ID: "0123456789abcdef0123456789abcdef", Listen: addr, PeerIP: "127.0.0.1", Enabled: true}
	h, err := Start(serverDir, cfg)
	processCheck(t, err)
	root := filepath.Join(workerDir, "fixture")
	processCheck(t, os.Mkdir(root, 0700))
	dc := vaultdisk.Config{Root: root, ID: cfg.ID, Budget: 64 << 20}
	processCheck(t, vaultdisk.Init(dc))
	disk, err := vaultdisk.Open(dc)
	processCheck(t, err)
	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan error, 1)
	go func() { done <- Run(ctx, workerDir, WorkerConfig{ID: cfg.ID, Server: addr}, disk, cat) }()
	stop := func() { cancel(); <-done; h.Close() }
	t.Cleanup(func() {
		if ctx.Err() == nil {
			stop()
		}
	})
	processWait(t, "worker connected", func() bool { return h.Status().Healthy })
	return pair{h, stop}
}

func TestCatalogueLanes(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), time.Minute)
	defer cancel()

	// A v1 worker advertises nothing and is treated as objects-only.
	old := startPair(t, nil)
	if s := old.hub.Status(); len(s.Caps) != 1 || s.Caps[0] != "objects" || old.hub.HasCatalogue() {
		t.Fatalf("v1 worker caps %v", s.Caps)
	}
	if _, err := old.hub.Catalogue(ctx, "records", []byte(`{}`)); !errors.Is(err, ErrNoCatalogue) {
		t.Fatal("catalogue asked of an objects-only worker", err)
	}
	old.stop()

	cat := &fakeCatalogue{hold: 6 * time.Second, seen: make(chan string, 16)}
	p := startPair(t, cat)
	h := p.hub
	if !h.HasCatalogue() || !slices.Equal(h.Status().Caps, []string{"objects", "catalogue"}) {
		t.Fatalf("caps %v", h.Status().Caps)
	}
	out, err := h.Catalogue(ctx, "records", []byte(`{"rev":2,"title":"x"}`))
	if err != nil || string(out) != `{"echo":{"rev":2,"title":"x"}}` {
		t.Fatal("records", string(out), err)
	}
	if _, err := h.Catalogue(ctx, "records", []byte(`{"rev":1}`)); !errors.Is(err, ErrStale) {
		t.Fatal("stale reply", err)
	}
	if _, err := h.Catalogue(ctx, "drop", []byte(`{}`)); !errors.Is(err, ErrRefused) {
		t.Fatal("refused reply", err)
	}
	// Bodies are capped at 64 KiB, and only allowlisted ops skip the key.
	if _, err := h.Catalogue(ctx, "records", make([]byte, maxBody+1)); !errors.Is(err, os.ErrInvalid) {
		t.Fatal("oversized body sent", err)
	}
	for _, op := range []string{"list", "stat", "delete", "evil"} {
		if _, err := h.Catalogue(ctx, op, nil); !errors.Is(err, os.ErrInvalid) {
			t.Fatal("non-catalogue op through the catalogue call", op, err)
		}
	}
	// An object op sent down a catalogue lane is refused by the worker.
	if _, err := h.call(ctx, catalog, frame{Op: "stat", Key: rand.Text()}); !errors.Is(err, ErrIntegrity) {
		t.Fatal("object op on the catalogue lane", err)
	}
	if _, err := h.call(ctx, query, frame{Op: "configure"}); !errors.Is(err, os.ErrInvalid) {
		t.Fatal("configure on a query lane", err)
	}
	w := &worker{cat: cat}
	for _, f := range []frame{{Op: "records", Key: rand.Text()}, {Op: "records", Data: make([]byte, maxBody+1)}, {Op: "configure"}, {Op: "evil"}} {
		if got := w.apply(ctx, query, f); got.Code != "conflict" {
			t.Fatalf("worker accepted %s on the query lane: %q", f.Op, got.Code)
		}
	}
	if got := (&worker{}).apply(ctx, query, frame{Op: "records"}); got.Code != "refused" {
		t.Fatal("worker without catalogue answered", got.Code)
	}

	// A long build holds only its own lane: heartbeats continue and a
	// search answers, also while a 4 MiB transfer runs.
	building := make(chan error, 1)
	go func() { _, err := h.Catalogue(ctx, "refresh", []byte(`{}`)); building <- err }()
	for op := ""; op != "refresh"; op = <-cat.seen {
	}
	seen := h.Status().Seen
	large := bytes.Repeat([]byte("synthetic-vault!"), (writeSize*3/2)/16)
	moving := make(chan error, 1)
	go func() {
		moving <- h.Put(ctx, rand.Text(), bytes.NewReader(large), int64(len(large)), fmt.Sprintf("%x", sha256.Sum256(large)))
	}()
	var slowest time.Duration
	for range 20 {
		start := time.Now()
		if _, err := h.Catalogue(ctx, "records", []byte(`{"rev":2}`)); err != nil {
			t.Fatal("search during build and transfer", err)
		}
		slowest = max(slowest, time.Since(start))
	}
	if slowest > 100*time.Millisecond {
		t.Fatal("search waited on another lane", slowest)
	}
	processCheck(t, <-moving)
	processWait(t, "heartbeat during the build", func() bool { return h.Status().Seen > seen })
	if !h.Status().Connected {
		t.Fatal("worker looked offline during a build")
	}
	processCheck(t, <-building)
}

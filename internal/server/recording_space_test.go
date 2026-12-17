package server

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/http"
	"sync/atomic"
	"testing"
)

func TestRecordingSpace(t *testing.T) {
	ctx := t.Context()
	const reserve = 1 << 30
	var free atomic.Uint64
	free.Store(reserve + 100_000)
	ts, st := setupWith(t, WithRecordings(t.TempDir(), 1<<20), WithRecordingReserve(reserve), func(s *server) {
		s.recFree = func(string) (uint64, bool) { return free.Load(), true }
	})
	s := ts.Config.Handler.(Handler).jobs.s
	ws1, _ := st.CreateWorkspace(ctx, "One")
	ws2, _ := st.CreateWorkspace(ctx, "Two")
	a, b := joined(t, ts, st, ws1, "Anna"), joined(t, ts, st, ws2, "Bas")
	check := func(pending uint64, paused bool) {
		t.Helper()
		d, err := s.recordingSpace(ctx)
		if err != nil || !d.Known || d.Reserve != reserve || d.Free != free.Load() || d.Pending != pending || d.Paused != paused {
			t.Fatalf("space %+v, %v, want %d pending and paused=%v", d, err, pending, paused)
		}
	}
	// The last 100 kB above the floor is still available for an upload.
	check(0, true)
	if err := s.roomFor(1); !errors.Is(err, errDiskFull) {
		t.Fatalf("derived work should wait: %v", err)
	}
	var rec recDoc
	data := fakeMP3(100_000)
	req := map[string]any{"name": "Repetitie", "day": "2026-12-12", "size": len(data), "type": "audio/mpeg"}
	if code := a.do("POST", "/api/recordings", req, &rec); code != 201 {
		t.Fatalf("first upload = %d", code)
	}
	check(100_000, true)
	if code := b.do("POST", "/api/recordings", req, nil); code != 507 {
		t.Fatalf("overcommit across bands = %d", code)
	}
	if code, got := chunk(a, rec.ID, 0, data[:40_000]); code != 200 || got != 40_000 {
		t.Fatalf("partial upload = %d %d", code, got)
	}
	free.Store(reserve + 60_000)
	check(60_000, true)
	free.Store(reserve + 60_000 + maxChunk + 10)
	check(60_000, false)
	if s.roomFor(10) != nil || !errors.Is(s.roomFor(11), errDiskFull) {
		t.Fatal("derived budget did not account for remaining upload bytes")
	}
	// Even after unrelated writes eat into the reserve, the accepted upload
	// can resume, finish and release its reservation.
	free.Store(reserve - 1)
	if code, got := chunk(a, rec.ID, 40_000, data[40_000:]); code != 200 || got != 100_000 {
		t.Fatalf("final chunk = %d %d", code, got)
	}
	if code := a.do("POST", "/api/recordings/"+itoa(rec.ID)+"/complete", nil, nil); code != 200 {
		t.Fatalf("complete = %d", code)
	}
	check(0, true)
	// Two bands race for the same remaining space after recovery.
	free.Store(reserve + 100_000)
	body, err := json.Marshal(req)
	if err != nil {
		t.Fatal(err)
	}
	codes := make(chan int, 2)
	for _, c := range []*client{a, b} {
		r, err := http.NewRequestWithContext(ctx, "POST", ts.URL+"/api/recordings", bytes.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		r.Header.Set("X-Akkoord", "1")
		r.Header.Set("Content-Type", "application/json")
		go func() {
			res, err := c.c.Do(r)
			if err != nil {
				codes <- 0
				return
			}
			res.Body.Close()
			codes <- res.StatusCode
		}()
	}
	if x, y := <-codes, <-codes; min(x, y) != 201 || max(x, y) != 507 {
		t.Fatalf("concurrent uploads = %d, %d", x, y)
	}
	check(100_000, true)
}

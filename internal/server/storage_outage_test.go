package server

import (
	"bytes"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
	"github.com/stronk-dev/akkoord/internal/recstore"
	"github.com/stronk-dev/akkoord/internal/store"
)

// Block the first PUT while both local workers run. Lose the response to
// the second PUT, take down the target and restart both HTTP services.
func TestStorageOutage(t *testing.T) {
	ctx := t.Context()
	data := partFixture()
	var objects sync.Map
	var writes atomic.Int32
	hold := make(chan struct{})
	started := make(chan struct{})
	var once sync.Once
	release := func() { once.Do(func() { close(hold) }) }
	bucketHandler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "PUT" {
			b, err := io.ReadAll(r.Body)
			if err != nil {
				w.WriteHeader(500)
				return
			}
			objects.Store(r.URL.Path, b)
			switch writes.Add(1) {
			case 1:
				close(started)
				select {
				case <-hold:
				case <-r.Context().Done():
				}
			case 2:
				w.WriteHeader(503)
			}
			return
		}
		b, ok := objects.Load(r.URL.Path)
		if !ok {
			w.WriteHeader(404)
			return
		}
		http.ServeContent(w, r, "", time.Time{}, bytes.NewReader(b.([]byte)))
	})
	bucket := httptest.NewServer(bucketHandler)
	defer bucket.Close()
	defer release()
	addr := bucket.Listener.Addr().String()
	config := recstore.Config{Endpoint: bucket.URL, Bucket: "private", Region: "fixture", Access: "test", Secret: "secret-fixture"}
	fakeTools(t)
	ff, fp := FindFFmpeg("", "")
	dir, path := t.TempDir(), filepath.Join(t.TempDir(), "test.db")
	start := func() (*server, *httptest.Server, func()) {
		remote, err := recstore.NewS3(config)
		if err != nil {
			t.Fatal(err)
		}
		conn, err := dbtest.Open(ctx, path)
		if err != nil {
			t.Fatal(err)
		}
		h := New(conn, WithRecordings(dir, 1<<20), WithS3(remote), WithFakeParts(true), WithFFmpeg(ff, fp), func(s *server) { s.fakeDelay = 10 * time.Millisecond }).(Handler)
		ts := httptest.NewServer(h)
		stop := sync.OnceFunc(func() { ts.Close(); h.Close(); conn.Close() })
		t.Cleanup(stop)
		return h.jobs.s, ts, stop
	}
	s, ts, stop := start()
	ws, err := s.st.CreateWorkspace(ctx, "One")
	if err != nil {
		t.Fatal(err)
	}
	a := joined(t, ts, s.st, ws, "Anna")
	b := joined(t, ts, s.st, ws, "Bas")
	if err = s.st.SetPlacement(ctx, store.Actor{}, ws, "local+s3"); err != nil {
		t.Fatal(err)
	}
	url, id := partUpload(t, a, data)
	select {
	case <-started:
	case <-time.After(4 * time.Second):
		t.Fatal("transfer never started")
	}
	local := awaitPart(t, s, ws, id, "local")
	wait := func(kind, state string, attempt int) {
		t.Helper()
		for until := time.Now().Add(4 * time.Second); time.Now().Before(until); {
			var status string
			var n, failures, after int64
			if s.st.DB.QueryRow("SELECT state,attempt,failures,not_before FROM jobs WHERE kind=? AND recording_id=?", kind, id).Scan(&status, &n, &failures, &after) == nil &&
				status == state && n >= int64(attempt) && failures == 0 && (state != "queued" || after > time.Now().UnixMilli()) {
				return
			}
			time.Sleep(10 * time.Millisecond)
		}
		t.Fatalf("%s never reached %s on attempt %d", kind, state, attempt)
	}
	wait("proxy", "done", 1)
	for _, tail := range []string{"/audio", "/audio?v=part:bass"} {
		code, body, _ := a.raw("GET", url+tail, nil, map[string]string{"Range": "bytes=8-11"})
		if code != 206 || string(body) != "WAVE" {
			t.Fatalf("range %s: %d %q", tail, code, body)
		}
		want(t, b.do("GET", url+tail, nil, nil), 404)
	}
	release()
	wait("storage", "queued", 1)
	bucket.Close()
	retry := func() {
		if _, err := s.st.DB.Exec("UPDATE jobs SET not_before=0 WHERE kind='storage' AND state='queued'"); err != nil {
			t.Fatal(err)
		}
		s.transfers.signal()
	}
	for attempt := 2; attempt <= 5; attempt++ {
		retry()
		wait("storage", "queued", attempt)
	}
	report, err := s.st.PlacementReport(ctx, s.target)
	if err != nil || report.Transfers.Waiting != 1 {
		t.Fatal("delayed retry missing", report.Transfers, err)
	}
	want(t, a.do("GET", url+"/audio?v=part:bass", nil, nil), 200)
	// While the pool is unreachable, exercise both playback paths and
	// downloads before and after a real audience change.
	share(t, a, id)
	for _, tail := range []string{"/audio", "/audio?v=proxy", "/audio?v=part:bass&download=1"} {
		code, body, h := b.raw("GET", url+tail, nil, nil)
		if code != 200 || len(body) == 0 || tail == "/audio?v=part:bass&download=1" && h.Get("Content-Disposition") == "" {
			t.Fatalf("outage playback %s: %d bytes=%d", tail, code, len(body))
		}
	}
	want(t, a.do("POST", url+"/share", map[string]any{"band": false}, nil), 200)
	for _, tail := range []string{"/audio", "/audio?v=proxy", "/audio?v=part:bass&download=1", "/parts"} {
		want(t, b.do("GET", url+tail, nil, nil), 404)
	}
	stop()
	bucket = httptest.NewUnstartedServer(bucketHandler)
	bucket.Listener.Close()
	bucket.Listener, err = net.Listen("tcp", addr)
	if err != nil {
		t.Fatal(err)
	}
	bucket.Start()
	defer bucket.Close()
	s, _, _ = start()
	retry()
	wait("storage", "done", 6)
	dual := awaitPart(t, s, ws, id, "local+s3")
	if dual.Key != local.Key || dual.MadeAt != local.MadeAt || dual.Attempt != local.Attempt || dual.Digest != local.Digest || writes.Load() != 2 {
		t.Fatalf("duplicate installation or upload: %d writes", writes.Load())
	}
}

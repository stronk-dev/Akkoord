package server

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db"
)

func TestStemsLoopback(t *testing.T) {
	ctx := t.Context()
	dir := t.TempDir()
	const secret = "fixture-only-123456789-123456789-123456789"
	token := filepath.Join(dir, "token")
	if err := os.WriteFile(token, []byte(secret+"\n"), 0600); err != nil {
		t.Fatal(err)
	}
	for _, addr := range []string{"0.0.0.0:0", "localhost:0", "[::]:0", "192.0.2.1:42"} {
		if _, err := StemsOption(addr, token, false); err == nil {
			t.Fatal("non-loopback", addr)
		}
	}
	opt, err := StemsOption("127.0.0.1:0", token, false)
	if err != nil {
		t.Fatal(err)
	}
	conn, err := db.Open(ctx, filepath.Join(dir, "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	// The old installation already has a queued private recording.
	recDir := t.TempDir()
	old := New(conn, WithRecordings(recDir, 1<<20)).(Handler)
	ws, err := old.jobs.s.st.CreateWorkspace(ctx, "Test")
	if err != nil {
		t.Fatal(err)
	}
	ts := httptest.NewServer(old)
	artist := joined(t, ts, old.jobs.s.st, ws, "One")
	data := partFixture()
	path, id := partUpload(t, artist, data)
	ts.Close()
	old.Close()
	_, fp := FindFFmpeg("none", "")
	now := New(conn, WithRecordings(recDir, 1<<20), WithFFmpeg("", fp), opt).(Handler)
	closed := false
	defer func() {
		if !closed {
			now.Close()
		}
	}()
	app := httptest.NewServer(now)
	defer app.Close()
	s := now.jobs.s
	endpoint := "http://" + s.stems.listener.Addr().String()
	var lease, sizes, hash string
	call := func(route string, body []byte, code int) []byte {
		t.Helper()
		method := "POST"
		if route == "/source" {
			method = "GET"
		}
		req, e := http.NewRequestWithContext(ctx, method, endpoint+route, bytes.NewReader(body))
		if e != nil {
			t.Fatal(e)
		}
		req.Header.Set("Authorization", "Bearer "+secret)
		req.Header.Set("X-Lease", lease)
		req.Header.Set("X-Model", stemsModel)
		req.Header.Set("X-Sizes", sizes)
		req.Header.Set("X-SHA256", hash)
		res, e := http.DefaultClient.Do(req)
		if e != nil {
			t.Fatal(e)
		}
		defer res.Body.Close()
		got, e := io.ReadAll(res.Body)
		if e != nil || res.StatusCode != code {
			t.Fatalf("%s got %d want %d %v", route, res.StatusCode, code, e)
		}
		return got
	}
	res, err := http.Get(endpoint + "/source")
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != 403 {
		t.Fatal("missing worker token accepted")
	}
	res, err = http.Post(app.URL+"/claim", "application/json", strings.NewReader("{}"))
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode < 400 {
		t.Fatal("worker route exposed on app")
	}
	if s.partsAvailable() {
		t.Fatal("no telemetry yet")
	}
	call("/status", []byte(`{"device":"unexpected"}`), 400)
	call("/status", []byte(`{"device":"cpu","devices":[{"id":"cpu"}]}`), 204)
	if totals, e := s.st.PartsQueue(ctx); e != nil || totals["queued"] != 1 {
		t.Fatal(totals, e)
	}
	if !s.partsAvailable() {
		t.Fatal("missing worker status")
	}
	claim := func() string {
		t.Helper()
		raw := call("/claim", []byte("{}"), 200)
		var v struct {
			Lease, Key string
			Size       int
		}
		if json.Unmarshal(raw, &v) != nil || v.Size != len(data) || len(v.Key) != 64 || v.Lease == "" || bytes.Contains(raw, []byte("Private")) {
			t.Fatal("bad claim")
		}
		lease = v.Lease
		return v.Key
	}
	key := claim()
	call("/claim", []byte("{}"), 204)
	if !bytes.Equal(call("/source", nil, 200), data) {
		t.Fatal("bad source")
	}
	call("/heartbeat", []byte(`{"progress":0.3}`), 204)
	call("/yield", nil, 204)
	call("/source", nil, 409)
	first := lease
	if _, err = conn.Exec("UPDATE jobs SET not_before=0 WHERE kind='parts'"); err != nil {
		t.Fatal(err)
	}
	if key != claim() || lease == first {
		t.Fatal("checkpoint key or lease did not rotate correctly")
	}
	current := lease
	lease = first
	call("/heartbeat", []byte("{}"), 409)
	lease = current
	call("/complete", []byte("corrupt"), 422)
	call("/fail", nil, 204)
	if _, err = conn.Exec("UPDATE jobs SET not_before=0 WHERE kind='parts'"); err != nil {
		t.Fatal(err)
	}
	if key != claim() {
		t.Fatal("job identity changed")
	}
	if ff, _ := FindFFmpeg("", ""); ff != "" {
		file := filepath.Join(dir, "audio.m4a")
		cmd := exec.CommandContext(ctx, ff, "-nostdin", "-v", "error", "-i", "pipe:0", "-c:a", "aac", "-ac", "2", "-ar", "44100", "-movflags", "+faststart", file)
		cmd.Stdin = bytes.NewReader(data)
		if out, e := cmd.CombinedOutput(); e != nil {
			t.Fatal(string(out), e)
		}
		part, e := os.ReadFile(file)
		if e != nil {
			t.Fatal(e)
		}
		bundle := bytes.Repeat(part, len(partNames))
		sizes = strings.TrimSuffix(strings.Repeat(fmt.Sprintf("%d,", len(part)), len(partNames)), ",")
		hash = strings.Repeat("0", 64)
		call("/complete", bundle, 422)
		if p, _ := s.st.Parts(ctx, ws, id, 0); p.Key != "" {
			t.Fatal("corrupt result installed")
		}
		hash = fmt.Sprintf("%x", sha256.Sum256(bundle))
		call("/complete", bundle, 204)
		p := awaitPart(t, s, ws, id, "local")
		if totals, e := s.st.PartsQueue(ctx); e != nil || totals["done"] != 1 || totals["queued"] != 0 {
			t.Fatal(totals, e)
		}
		if len(p.Files) != 8 || p.Runner != "stems" || p.Model != stemsModel || p.Gen != stemsGeneration || p.Bytes != int64(len(bundle)) {
			t.Fatal("incomplete set")
		}
		call("/complete", bundle, 409)
		s.scheduleParts(0)
		call("/claim", []byte("{}"), 204)
		anon := newClient(t, app.URL)
		want(t, anon.do("GET", path+"/audio?v=part:bass", nil, nil), 401)
	}
	// A planned app restart returns the active job to the queue.

	if _, err = conn.Exec("UPDATE recordings SET audio_rev=audio_rev+1 WHERE id=?", id); err != nil {
		t.Fatal(err)
	}
	s.scheduleParts(id)
	claim()
	s.stems.mu.Lock()
	s.stems.last = time.Now().Add(-2 * time.Minute)
	s.stems.mu.Unlock()
	if s.partsAvailable() {
		t.Fatal("stale worker still advertised")
	}
	now.Close()
	closed = true
	if totals, e := s.st.PartsQueue(ctx); e != nil || totals["queued"] != 1 || totals["running"] != 0 {
		t.Fatal("shutdown left a lease", totals, e)
	}
}

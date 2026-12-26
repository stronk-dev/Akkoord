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
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
	"github.com/stronk-dev/akkoord/internal/recstore"
	"github.com/stronk-dev/akkoord/internal/store"
)

func TestStoragePlacement(t *testing.T) {
	ctx := t.Context()
	var objects sync.Map
	var corrupt, down atomic.Bool
	var requests, ranges, puts atomic.Int32
	const prefix = "/private/akkoord/originals/"
	bucket := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests.Add(1)
		if !strings.HasPrefix(r.Header.Get("Authorization"), "AWS4-HMAC-SHA256 Credential=test/") || r.Header.Get("X-Amz-Date") == "" {
			t.Error("unsigned request")
			w.WriteHeader(403)
			return
		}
		if down.Load() {
			w.WriteHeader(503)
			return
		}
		if r.URL.Path == "/private" && r.URL.Query().Get("list-type") == "2" {
			fmt.Fprint(w, "<ListBucketResult>")
			objects.Range(func(k, v any) bool {
				fmt.Fprintf(w, "<Contents><Key>akkoord/originals/%s</Key></Contents>", k)
				return true
			})
			fmt.Fprint(w, "</ListBucketResult>")
			return
		}
		key, ok := strings.CutPrefix(r.URL.Path, prefix)
		if !ok || len(key) < 20 || strings.Contains(key, "Secret") {
			t.Error("non-opaque object path")
			w.WriteHeader(400)
			return
		}
		switch r.Method {
		case "PUT":
			puts.Add(1)
			data, _ := io.ReadAll(r.Body)
			if fmt.Sprintf("%x", sha256.Sum256(data)) != r.Header.Get("X-Amz-Content-Sha256") {
				t.Error("wrong payload hash")
			}
			if corrupt.Load() {
				data[3] ^= 42
			}
			objects.Store(key, data)
		case "DELETE":
			objects.Delete(key)
			w.WriteHeader(204)
		case "HEAD", "GET":
			b, ok := objects.Load(key)
			if !ok {
				w.WriteHeader(404)
				return
			}
			if r.Header.Get("Range") != "" {
				ranges.Add(1)
			}
			w.Header().Set("Content-Type", "audio/mpeg")
			http.ServeContent(w, r, "", time.Time{}, bytes.NewReader(b.([]byte)))
		default:
			w.WriteHeader(405)
		}
	}))
	defer bucket.Close()
	remote, err := recstore.NewS3(recstore.Config{Endpoint: bucket.URL, Bucket: "private", Region: "garage", Access: "test", Secret: "secret-fixture"})
	if err != nil {
		t.Fatal(err)
	}
	conn, err := dbtest.Open(ctx, filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	dir := t.TempDir()
	h := New(conn, WithRecordings(dir, 1<<20), WithS3(remote)).(Handler)
	defer h.Close()
	ts := httptest.NewServer(h)
	defer ts.Close()
	s := h.jobs.s
	st := s.st
	ws, _ := st.CreateWorkspace(ctx, "Test")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	makeAdmin(t, st, a)
	const admin = "/api/admin/storage"
	want(t, b.do("GET", admin, nil, nil), 404)
	want(t, b.do("PUT", admin, map[string]any{"policy": "s3"}, nil), 404)
	policy := func(band int64, p string) {
		var report store.PlacementReport
		want(t, a.do("PUT", admin, map[string]any{"band": band, "policy": p}, &report), 200)
		if !report.S3 || len(report.Bands) != 1 {
			t.Fatalf("bad report %+v", report)
		}
	}
	want(t, a.do("PUT", admin, map[string]any{"policy": "bogus"}, nil), 400)
	data := fakeMP3(18000)
	var rec recDoc
	want(t, a.do("POST", "/api/recordings", map[string]any{"name": "Secret", "day": "2026-12-12", "size": len(data)}, &rec), 201)
	path := "/api/recordings/" + itoa(rec.ID)
	chunk(a, rec.ID, 0, data)
	want(t, a.do("POST", path+"/complete", nil, &rec), 200)
	file := s.audioPath(rec.ID, rec.Ext)
	read := func() {
		code, body, h := a.raw("GET", path+"/audio", nil, map[string]string{"Range": "bytes=42-95"})
		if code != 206 || !bytes.Equal(body, data[42:96]) || h.Get("Content-Range") != "bytes 42-95/18000" {
			t.Fatalf("bad range %d, %d bytes", code, len(body))
		}
	}
	await := func(state string) {
		t.Helper()
		var got, detail string
		until := time.Now().Add(5 * time.Second)
		for time.Now().Before(until) {
			_ = conn.QueryRow("SELECT state,error FROM jobs WHERE kind='storage' AND recording_id=?", rec.ID).Scan(&got, &detail)
			if state == got {
				return
			}
			time.Sleep(time.Millisecond * 15)
		}
		t.Fatalf("want %s, got %s (%s)", state, got, detail)
	}
	p := func() store.Placement {
		x, err := st.Placement(ctx, rec.ID)
		if err != nil {
			t.Fatal(err)
		}
		return x
	}
	read()
	policy(ws, "local")
	policy(0, "s3")
	if requests.Load() != 0 || p().Policy != "local" {
		t.Fatal("default or band override sent bytes")
	}
	corrupt.Store(true)
	policy(ws, "")
	// First attempt fails SHA verification, no retirement even for S3 only.
	awaitFailure := func() {
		t.Helper()
		for until := time.Now().Add(3 * time.Second); time.Now().Before(until); {
			var n int
			if conn.QueryRow("SELECT failures FROM jobs WHERE kind='storage' AND recording_id=?", rec.ID).Scan(&n) == nil && n > 0 {
				return
			}
			time.Sleep(10 * time.Millisecond)
		}
		t.Fatal("expected a failed storage attempt")
	}
	awaitFailure()
	if p().Remote || p().Key == "" {
		t.Fatal("corrupt copy advertised")
	}
	read()
	if b, err := os.ReadFile(file); err != nil || !bytes.Equal(b, data) {
		t.Fatal("lost last verified copy")
	}
	corrupt.Store(false)
	policy(ws, "local+s3")
	await("done")
	if !p().Remote || !p().Local {
		t.Fatal("dual copy not verified")
	}
	keys, err := remote.List(ctx)
	if err != nil || len(keys) != 1 || keys[0] != p().Key {
		t.Fatalf("list %v %v", keys, err)
	}
	if err := os.Remove(file); err != nil {
		t.Fatal(err)
	}
	read()
	if ranges.Load() == 0 {
		t.Fatal("remote Range not used")
	}
	await("done")
	if b, err := os.ReadFile(file); err != nil || !bytes.Equal(b, data) {
		t.Fatal("local repair failed")
	}
	old := p()
	policy(ws, "s3+local")
	down.Store(true)
	read()
	down.Store(false)
	if !p().Remote {
		t.Fatal("outage marked the remote copy missing")
	}

	// A confirmed 404 must invalidate the remote report. Keep the requested
	// range intact but damage the tail, so only a full digest catches it.
	objects.Delete(old.Key)
	bad := bytes.Clone(data)
	bad[len(bad)-1] ^= 1
	if err := os.WriteFile(file, bad, 0600); err != nil {
		t.Fatal(err)
	}
	beforeRepair := puts.Load()
	read()
	var report store.PlacementReport
	want(t, a.do("GET", admin, nil, &report), 200)
	if p().Remote || len(report.Bands) != 1 || report.Bands[0].Remote != 0 {
		t.Fatal("missing remote still advertised after local fallback")
	}
	awaitFailure()
	if puts.Load() != beforeRepair {
		t.Fatal("uploaded corrupt local bytes")
	}
	if err := os.WriteFile(file, data, 0600); err != nil {
		t.Fatal(err)
	}
	await("done")
	// The bucket holds it sealed (W90): compare what the codec reads.
	repaired := func() bool {
		f, err := s.remote.Get(ctx, old.Key)
		if err != nil {
			return false
		}
		defer f.Close()
		b, err := io.ReadAll(f)
		return err == nil && bytes.Equal(b, data)
	}
	if _, ok := objects.Load(old.Key); !ok || !repaired() || !p().Remote || !p().Local {
		t.Fatal("remote copy not repaired and verified on retry")
	}
	want(t, a.do("GET", admin, nil, &report), 200)
	if len(report.Bands) != 1 || report.Bands[0].Remote != 1 {
		t.Fatal("verified repair missing in admin report")
	}

	// A policy move can also be the first to observe a missing object.
	objects.Delete(old.Key)
	policy(ws, "s3")
	awaitFailure()
	if b, err := os.ReadFile(file); err != nil || !bytes.Equal(b, data) || p().Remote {
		t.Fatal("missing backup not flagged before local retirement")
	}
	await("done")
	if _, err := os.Stat(file); !os.IsNotExist(err) || p().Local || !p().Remote {
		t.Fatal("local placement not retired")
	}
	before := requests.Load()
	code, _, _ := b.raw("GET", path+"/audio", nil, nil)
	if code != 404 || requests.Load() != before {
		t.Fatal("private recording leaked")
	}
	// No fallback exists for this generation. An operator restore must
	// make the same key readable again without a database edit.
	objects.Delete(old.Key)
	code, _, _ = a.raw("GET", path+"/audio", nil, nil)
	want(t, code, 404)
	objects.Store(old.Key, data)
	read()
	tmp, err := s.stage(ctx, p(), rec.Size)
	if err != nil {
		t.Fatal(err)
	}
	if b, err := os.ReadFile(tmp); err != nil || !bytes.Equal(b, data) {
		t.Fatal("bad staged ffmpeg input")
	}
	os.Remove(tmp)
	share(t, a, rec.ID)
	code, zip, _ := b.raw("GET", "/api/band/export", nil, nil)
	want(t, code, 200)
	found := false
	for path, b := range unzip(t, zip) {
		if strings.HasPrefix(path, "opnames/") && bytes.Equal(b, data) {
			found = true
		}
	}
	if !found {
		t.Fatal("remote original missing in band export")
	}
	out, err := st.BandData(ctx, ws)
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(out)
	if bytes.Contains(raw, []byte(old.Key)) || bytes.Contains(raw, []byte("secret-fixture")) {
		t.Fatal("export exposed credentials or object key")
	}
	policy(ws, "local")
	await("done")
	if p().Key != "" || !p().Local {
		t.Fatal("local recovery failed")
	}
	read()
	if err := os.Remove(file); err != nil {
		t.Fatal(err)
	}
	s.cleanRetired(ctx)
	if _, ok := objects.Load(old.Key); !ok {
		t.Fatal("remote retired without live local successor")
	}
	if err := os.WriteFile(file, data, 0600); err != nil {
		t.Fatal(err)
	}
	s.cleanRetired(ctx)
	if _, ok := objects.Load(old.Key); ok {
		t.Fatal("old policy kept object")
	}
	policy(ws, "s3+local")
	await("done")
	if p().Key == old.Key {
		t.Fatal("generation reused")
	}
	if err := st.MissingRemote(ctx, rec.ID, old.Key); err != nil || !p().Remote {
		t.Fatal("late 404 invalidated the new remote generation")
	}
	policy(ws, "")
	await("done")
	want(t, a.do("DELETE", path, nil, nil), 204)
	s.cleanRetired(ctx)
	if keys, err := remote.List(ctx); err != nil || len(keys) != 0 {
		t.Fatal("explicit recording deletion left copies")
	}
}

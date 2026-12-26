package server

import (
	"bytes"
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
	"github.com/stronk-dev/akkoord/internal/machine"
	"github.com/stronk-dev/akkoord/internal/recstore"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/vaultdisk"
)

// fakeBucket is a path-style S3 bucket in memory.
type fakeBucket struct {
	objects        sync.Map
	corrupt, down  atomic.Bool
	ranges, writes atomic.Int32
}

func (b *fakeBucket) serve(t *testing.T) (*recstore.S3, func()) {
	const prefix = "/private/akkoord/originals/"
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if b.down.Load() {
			w.WriteHeader(503)
			return
		}
		if r.URL.Path == "/private" && r.URL.Query().Get("list-type") == "2" {
			fmt.Fprint(w, "<ListBucketResult>")
			b.objects.Range(func(k, _ any) bool {
				fmt.Fprintf(w, "<Contents><Key>akkoord/originals/%s</Key></Contents>", k)
				return true
			})
			fmt.Fprint(w, "</ListBucketResult>")
			return
		}
		key, ok := strings.CutPrefix(r.URL.Path, prefix)
		if !ok || len(key) < 20 {
			t.Error("non-opaque object path", r.URL.Path)
			w.WriteHeader(400)
			return
		}
		switch r.Method {
		case "PUT":
			b.writes.Add(1)
			data, _ := io.ReadAll(r.Body)
			if b.corrupt.Load() {
				data[3] ^= 42
			}
			b.objects.Store(key, data)
		case "DELETE":
			b.objects.Delete(key)
			w.WriteHeader(204)
		case "HEAD", "GET":
			v, ok := b.objects.Load(key)
			if !ok {
				w.WriteHeader(404)
				return
			}
			if r.Header.Get("Range") != "" {
				b.ranges.Add(1)
			}
			http.ServeContent(w, r, "", time.Time{}, bytes.NewReader(v.([]byte)))
		default:
			w.WriteHeader(405)
		}
	}))
	remote, err := recstore.NewS3(recstore.Config{Endpoint: srv.URL, Bucket: "private", Region: "garage", Access: "test", Secret: "secret-fixture"})
	if err != nil {
		t.Fatal(err)
	}
	return remote, srv.Close
}

func (b *fakeBucket) all() map[string][]byte {
	out := map[string][]byte{}
	b.objects.Range(func(k, v any) bool { out[k.(string)] = v.([]byte); return true })
	return out
}

// Session photos follow the recording placement on an S3 target: a verified
// copy, Range reads from either side, a repair of a lost local original,
// remote-only and back, last-copy safety, deletion, the inventory, and the
// location rule (an original that still has its location never leaves).
func TestMediaPlacement(t *testing.T) {
	ctx := t.Context()
	bucket := &fakeBucket{}
	remote, stop := bucket.serve(t)
	defer stop()
	conn, err := dbtest.Open(ctx, filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	mdir := filepath.Join(t.TempDir(), "media")
	h := New(conn, WithRecordings(t.TempDir(), 1<<20), WithS3(remote), WithMedia(mdir, 0, 0, "")).(Handler)
	defer h.Close()
	ts := httptest.NewServer(h)
	defer ts.Close()
	s := h.jobs.s
	st := s.st
	ws, _ := st.CreateWorkspace(ctx, "Test")
	a := joined(t, ts, st, ws, "Anna")
	makeAdmin(t, st, a)
	policy := func(p string) {
		t.Helper()
		want(t, a.do("PUT", "/api/admin/storage", map[string]any{"band": ws, "policy": p}, nil), 200)
	}
	const night = "n2026-12-12_avond_0"
	photo := upload(t, a, night, "solo", photoJPEG(t, 64, 48, 1), nil)
	kept := upload(t, a, night, "kept", photoJPEG(t, 48, 64, 1), nil)
	// An original whose location could not be removed stays on this server.
	if _, err := conn.Exec("UPDATE media SET warn='meta' WHERE id=?", kept.ID); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(mdir, mOrig(photo.ID, "jpg"))
	local, err := os.ReadFile(file)
	if err != nil || bytes.Contains(local, []byte("GPS")) {
		t.Fatalf("stored original not cleaned: %v", err)
	}
	place := func() store.MediaPlacement {
		t.Helper()
		p, err := st.MediaPlacement(ctx, photo.ID)
		if err != nil {
			t.Fatal(err)
		}
		return p
	}
	until := func(label string, ok func() bool) {
		t.Helper()
		for end := time.Now().Add(6 * time.Second); time.Now().Before(end); {
			if ok() {
				return
			}
			time.Sleep(15 * time.Millisecond)
		}
		var state, msg string
		conn.QueryRow("SELECT state,error FROM jobs WHERE kind='storage' AND media_id=?", photo.ID).Scan(&state, &msg)
		t.Fatalf("%s: %+v job %s %s", label, place(), state, msg)
	}
	read := func() {
		t.Helper()
		code, body, hd := a.raw("GET", "/api/media/"+itoa(photo.ID)+"/file?v=o", nil, map[string]string{"Range": "bytes=10-41"})
		if code != 206 || !bytes.Equal(body, local[10:42]) || hd.Get("Content-Range") != fmt.Sprintf("bytes 10-41/%d", len(local)) {
			t.Fatalf("range read %d %q", code, hd.Get("Content-Range"))
		}
	}
	read()
	if len(bucket.all()) != 0 {
		t.Fatal("bytes left this server under the local policy")
	}

	// Last-copy safety: a copy that does not read back is never trusted, and
	// the local original stays.
	bucket.corrupt.Store(true)
	policy("s3")
	until("failed verification", func() bool {
		var n int
		return conn.QueryRow("SELECT failures FROM jobs WHERE kind='storage' AND media_id=?", photo.ID).Scan(&n) == nil && n > 0
	})
	if p := place(); p.Remote || !p.Local {
		t.Fatalf("corrupt copy trusted: %+v", p)
	}
	if b, err := os.ReadFile(file); err != nil || !bytes.Equal(b, local) {
		t.Fatal("lost the last verified copy")
	}
	read()
	bucket.corrupt.Store(false)

	// Local primary with a verified copy.
	policy("local+s3")
	until("dual copy", func() bool { p := place(); return p.Remote && p.Local })
	objects := bucket.all()
	// The bucket holds the photo sealed (W90); read through the codec it
	// is the cleaned local original.
	if len(objects) != 1 || string(objects[place().Key][:8]) != "AKVLT001" {
		t.Fatalf("bucket holds %d objects, not one sealed copy", len(objects))
	}
	if f, err := s.remote.Get(ctx, place().Key); err != nil {
		t.Fatal(err)
	} else if b, _ := io.ReadAll(f); !bytes.Equal(b, local) {
		f.Close()
		t.Fatal("the sealed copy does not read back as the original")
	} else {
		f.Close()
	}
	for _, b := range objects {
		if bytes.Contains(b, []byte("GPS")) || bytes.Contains(b, []byte("Utrecht")) {
			t.Fatal("location data left the server")
		}
	}
	var n int
	conn.QueryRow("SELECT count(*) FROM jobs WHERE kind='storage' AND media_id=?", kept.ID).Scan(&n)
	conn.QueryRow("SELECT count(*)+? FROM media_copies WHERE media_id=?", n, kept.ID).Scan(&n)
	if n != 0 {
		t.Fatal("an original with its location was scheduled for the target")
	}
	// Derived files never leave.
	for _, k := range []string{mDisplay(photo.ID), mThumb(photo.ID)} {
		if _, err := os.Stat(filepath.Join(mdir, k)); err != nil {
			t.Fatal("derived file missing locally", k)
		}
	}
	var report store.PlacementReport
	want(t, a.do("GET", "/api/admin/storage", nil, &report), 200)
	if b := report.Bands[0]; b.Media != 1 || b.RemoteMedia != 1 || b.LocalMedia != 1 || b.KeptMedia != 1 || b.RemoteMediaBytes != int64(len(local)) {
		t.Fatalf("report %+v", b)
	}
	var files filesView
	want(t, a.do("GET", "/api/media/"+itoa(photo.ID)+"/files", nil, &files), 200)
	if files.Files[0].Where != "server+storage" || !files.Files[0].Verified {
		t.Fatalf("files panel %+v", files.Files[0])
	}

	// Restore: the local original goes missing; reads fall back to the copy
	// and the transfer puts it back.
	if err := os.Remove(file); err != nil {
		t.Fatal(err)
	}
	read()
	until("local restore", func() bool { b, err := os.ReadFile(file); return err == nil && bytes.Equal(b, local) && place().Local })

	// Inventory: a confirmed missing copy is re-sent from the local original.
	key := place().Key
	bucket.objects.Delete(key)
	bucket.objects.Store("unknown-object-with-a-long-name", []byte("x"))
	keys, err := remote.List(ctx)
	if err != nil {
		t.Fatal(err)
	}
	missing, unknown, err := st.ReconcileInventory(ctx, s.target, keys, remote.Stat)
	if err != nil || missing != 1 || unknown != 1 {
		t.Fatalf("inventory missing %d unknown %d %v", missing, unknown, err)
	}
	s.transfers.signal()
	until("copy repaired", func() bool { _, ok := bucket.objects.Load(key); return ok && place().Remote })
	bucket.objects.Delete("unknown-object-with-a-long-name")

	// Remote primary: the local original goes once the copy checks out,
	// reads are Range reads on the target, and derivations get a scratch copy.
	policy("s3")
	until("remote only", func() bool { p := place(); return p.Remote && !p.Local })
	if _, err := os.Stat(file); !os.IsNotExist(err) {
		t.Fatal("local original kept under remote-only placement")
	}
	before := bucket.ranges.Load()
	read()
	if bucket.ranges.Load() == before {
		t.Fatal("no Range request on the target")
	}
	it, err := st.MediaByID(ctx, ws, photo.ID)
	if err != nil {
		t.Fatal(err)
	}
	src, done, err := s.mediaSource(ctx, it)
	if b, e := os.ReadFile(src); err != nil || e != nil || !bytes.Equal(b, local) || src == file {
		t.Fatalf("scratch copy %v %v", err, e)
	}
	done()
	if _, err := os.Stat(src); !os.IsNotExist(err) {
		t.Fatal("scratch copy left behind")
	}
	want(t, a.do("GET", "/api/media/"+itoa(photo.ID)+"/files", nil, &files), 200)
	if files.Files[0].Where != "storage" || files.Files[0].Bytes != int64(len(local)) {
		t.Fatalf("files panel %+v", files.Files[0])
	}
	// The target is down: a temporary error, never "missing".
	bucket.down.Store(true)
	code, _, _ := a.raw("GET", "/api/media/"+itoa(photo.ID)+"/file?v=o", nil, nil)
	bucket.down.Store(false)
	if code != 503 {
		t.Fatalf("outage read %d", code)
	}

	// Back to local: restored and checked here first, then the copy retires.
	policy("local")
	until("back to local", func() bool { p := place(); return p.Key == "" && p.Local })
	if b, err := os.ReadFile(file); err != nil || !bytes.Equal(b, local) {
		t.Fatal("not restored locally")
	}
	s.cleanRetiredMedia(ctx)
	if len(bucket.all()) != 0 {
		t.Fatalf("retired copy kept: %d", len(bucket.all()))
	}
	read()

	// Deleting an item removes its copy on the next sweep.
	policy("local+s3")
	until("copied again", func() bool { return place().Remote })
	want(t, a.do("DELETE", "/api/media/"+itoa(photo.ID), nil, nil), 204)
	s.cleanRetiredMedia(ctx)
	if len(bucket.all()) != 0 {
		t.Fatal("deleted item's copy kept")
	}
	conn.QueryRow("SELECT count(*) FROM media_copies").Scan(&n)
	if n != 0 {
		t.Fatalf("%d copy rows left", n)
	}
}

// The same rules on the machine that holds class:recordings: one pool,
// encrypted objects, and the local original read first.
func TestMediaOnStorageMachine(t *testing.T) {
	ctx := t.Context()
	t.Setenv("AKKOORD_S3_ENDPOINT", "")
	mdir := filepath.Join(t.TempDir(), "media")
	r := machineSetup(t, WithRecordings(t.TempDir(), 8<<20), WithMedia(mdir, 0, 0, ""), WithStorageWorker(t.TempDir()))
	s := r.link.s
	dir := t.TempDir()
	root := filepath.Join(dir, "pool")
	lanes := &machine.Lanes{Store: machine.StoreConfig{Root: root, BudgetMiB: 32}}
	_, enrolled := r.startWith(r.code("kelder"), dir, func(c *machine.Config) { c.Store = root; c.Lanes = lanes.Run })
	mid := <-enrolled
	r.until("pool offered", func() bool { return strings.Contains(string(r.machine(mid).Offers), `"media"`) })
	want(t, r.ad.do("PUT", "/api/admin/machines/"+mid+"/duties", map[string]any{"subject": "class:recordings", "on": true, "rev": r.machine(mid).Rev}, nil), 200)
	until := func(label string, ok func() bool) {
		t.Helper()
		for end := time.Now().Add(8 * time.Second); time.Now().Before(end); {
			if ok() {
				return
			}
			time.Sleep(20 * time.Millisecond)
		}
		t.Fatalf("%s: %+v", label, s.vaultReport())
	}
	until("ready", func() bool { return s.vaultReport().Ready })
	ws, _ := s.st.CreateWorkspace(ctx, "Band")
	a := joined(t, r.ts, s.st, ws, "Anna")
	makeAdmin(t, s.st, a)
	want(t, a.do("PUT", "/api/admin/storage", map[string]any{"band": ws, "policy": "local+s3", "session": s.vault.session}, nil), 200)
	photo := upload(t, a, "n2026-12-12_avond_0", "solo", photoJPEG(t, 64, 48, 1), nil)
	file := filepath.Join(mdir, mOrig(photo.ID, "jpg"))
	local, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	disk, err := vaultdisk.Open(vaultdisk.Config{Root: root, ID: s.vault.cfg.ID, Budget: 32 << 20})
	if err != nil {
		t.Fatal(err)
	}
	until("copy on the machine", func() bool {
		p, err := s.st.MediaPlacement(ctx, photo.ID)
		keys, _ := disk.List(ctx)
		return err == nil && p.Remote && p.Local && len(keys) == 1
	})
	// Encrypted on the machine: the stored object is not the photo.
	stored := 0
	filepath.WalkDir(root, func(path string, d os.DirEntry, err error) error {
		if err == nil && !d.IsDir() {
			raw, _ := os.ReadFile(path)
			stored += len(raw)
			if bytes.Contains(raw, local[100:140]) {
				t.Error("plaintext photo on the machine", path)
			}
		}
		return nil
	})
	if stored < len(local) {
		t.Fatalf("machine holds %d bytes", stored)
	}
	read := func() {
		t.Helper()
		code, body, _ := a.raw("GET", "/api/media/"+itoa(photo.ID)+"/file?v=o", nil, map[string]string{"Range": "bytes=5-20"})
		if code != 206 || !bytes.Equal(body, local[5:21]) {
			t.Fatalf("range read %d", code)
		}
	}
	read()
	// Fallback read from the machine while the local original is offline.
	if err := os.Rename(file, file+".offline"); err != nil {
		t.Fatal(err)
	}
	read()
	until("restored from the machine", func() bool { b, err := os.ReadFile(file); return err == nil && bytes.Equal(b, local) })
	os.Remove(file + ".offline")
	// Inventory counts the media copy as known.
	keys, err := disk.List(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if missing, unknown, err := s.st.ReconcileInventory(ctx, s.target, keys, s.remote.Stat); err != nil || missing != 0 || unknown != 0 {
		t.Fatalf("inventory %d %d %v", missing, unknown, err)
	}
	// The duty stays pinned while copies live there; local frees it again.
	var refused map[string]any
	want(t, r.ad.do("PUT", "/api/admin/machines/"+mid+"/duties", map[string]any{"subject": "class:recordings", "on": false, "rev": r.machine(mid).Rev}, &refused), 409)
	want(t, a.do("PUT", "/api/admin/storage", map[string]any{"band": ws, "policy": "local", "session": s.vault.session}, nil), 200)
	until("back to local", func() bool { p, err := s.st.MediaPlacement(ctx, photo.ID); return err == nil && p.Key == "" })
	s.cleanRetiredMedia(ctx)
	if keys, _ := disk.List(ctx); len(keys) != 0 {
		t.Fatalf("machine kept %d objects", len(keys))
	}
	read()
}

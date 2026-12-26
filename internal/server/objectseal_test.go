package server

import (
	"bytes"
	"encoding/base64"
	"encoding/hex"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/vaultlink"
)

type sealView struct {
	Encryption *struct {
		Store   string `json:"store"`
		On      bool   `json:"on"`
		Counted bool   `json:"counted"`
		Running bool   `json:"running"`
		Sealed  int    `json:"sealed"`
		Plain   int    `json:"plain"`
		Failed  int    `json:"failed"`
	} `json:"encryption"`
}

// keyLeaks fails when a body carries any storage key: the raw bytes, their
// hex or base64, or the key file names (the key ids).
func keyLeaks(t *testing.T, dir string, bodies ...[]byte) {
	t.Helper()
	names, _ := filepath.Glob(filepath.Join(dir, "keys", "*.key"))
	if len(names) < 2 {
		t.Fatalf("expected the integrity key and an encryption key in %s: %v", dir, names)
	}
	for _, n := range names {
		k, err := os.ReadFile(n)
		if err != nil {
			t.Fatal(err)
		}
		id := strings.TrimSuffix(filepath.Base(n), ".key")
		for _, b := range bodies {
			for _, needle := range [][]byte{k, []byte(hex.EncodeToString(k)), []byte(base64.StdEncoding.EncodeToString(k)), []byte(base64.RawURLEncoding.EncodeToString(k))} {
				if bytes.Contains(b, needle) {
					t.Fatalf("a response carries the key %s", id)
				}
			}
			if id != "integrity" && bytes.Contains(b, []byte(id)) {
				t.Fatalf("a response carries the key id %s", id)
			}
		}
	}
}

func sealSetup(t *testing.T) (*server, *client, *client, *fakeBucket, string, int64) {
	t.Helper()
	ctx := t.Context()
	bucket := &fakeBucket{}
	remote, stop := bucket.serve(t)
	t.Cleanup(stop)
	data := t.TempDir()
	conn, err := dbtest.Open(ctx, filepath.Join(data, "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	h := New(conn, WithRecordings(t.TempDir(), 1<<20), WithS3(remote)).(Handler)
	t.Cleanup(h.Close)
	ts := httptest.NewServer(h)
	t.Cleanup(ts.Close)
	s := h.jobs.s
	ws, _ := s.st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, s.st, ws, "Anna")
	b := joined(t, ts, s.st, ws, "Bas")
	makeAdmin(t, s.st, a)
	want(t, a.do("PUT", "/api/admin/storage", map[string]any{"band": ws, "policy": "s3"}, nil), 200)
	return s, a, b, bucket, filepath.Join(data, "storage", "s3"), ws
}

// s3Upload adds a recording and waits until its only copy is on S3.
func s3Upload(t *testing.T, s *server, a *client, name string, data []byte) (recDoc, string) {
	t.Helper()
	var rec recDoc
	want(t, a.do("POST", "/api/recordings", map[string]any{"name": name, "day": "2026-12-12", "size": len(data)}, &rec), 201)
	chunk(a, rec.ID, 0, data)
	want(t, a.do("POST", "/api/recordings/"+itoa(rec.ID)+"/complete", nil, &rec), 200)
	for end := time.Now().Add(8 * time.Second); time.Now().Before(end); time.Sleep(20 * time.Millisecond) {
		if p, err := s.st.Placement(t.Context(), rec.ID); err == nil && p.Remote && !p.Local {
			return rec, p.Key
		}
	}
	t.Fatal("recording never reached S3 alone")
	return rec, ""
}

func rangeRead(t *testing.T, a *client, id int64, data []byte) {
	t.Helper()
	code, body, _ := a.raw("GET", "/api/recordings/"+itoa(id)+"/audio", nil, map[string]string{"Range": "bytes=42-95"})
	if code != 206 || !bytes.Equal(body, data[42:96]) {
		t.Fatalf("range read %d, %d bytes", code, len(body))
	}
	code, body, _ = a.raw("GET", "/api/recordings/"+itoa(id)+"/audio", nil, nil)
	if code != 200 || !bytes.Equal(body, data) {
		t.Fatalf("full read %d, %d bytes", code, len(body))
	}
}

// keyID is the key id in a sealed object's header ("" for plaintext).
func keyID(t *testing.T, obj []byte) string {
	t.Helper()
	if len(obj) < 160 || string(obj[:8]) != "AKVLT001" {
		t.Fatalf("object has no AKVLT001 header (%d bytes)", len(obj))
	}
	return strings.TrimRight(string(obj[16:64]), "\x00")
}

// Originals placed on S3 are sealed by default, under keys kept with the
// storage settings next to the database (which go into every backup);
// ranges and full reads come back unchanged, and no response names a key.
func TestS3OriginalsSealedByDefault(t *testing.T) {
	s, a, _, bucket, dir, _ := sealSetup(t)
	data := fakeMP3(18000)
	rec, key := s3Upload(t, s, a, "Repetitie", data)
	obj := bucket.all()[key]
	if keyID(t, obj) == "" {
		t.Fatal("the S3 original is not encrypted")
	}
	if bytes.Contains(obj, data[200:400]) {
		t.Fatal("the S3 original carries readable audio")
	}
	rangeRead(t, a, rec.ID, data)
	cfg, err := vaultlink.ReadConfig(dir)
	if err != nil || cfg.ActiveKey == "" {
		t.Fatalf("storage settings for S3: %+v %v", cfg, err)
	}
	var names []string
	for _, f := range s.backupFiles() {
		names = append(names, f.Name)
	}
	if !strings.Contains(strings.Join(names, " "), "storage/s3/keys/"+cfg.ActiveKey+".key") || !strings.Contains(strings.Join(names, " "), "storage/s3/keys/integrity.key") || !strings.Contains(strings.Join(names, " "), "storage/s3/config.json") {
		t.Fatalf("the S3 keys are not in the backup bundle: %v", names)
	}
	var r sealView
	_, body, _ := a.raw("GET", "/api/admin/storage", nil, nil)
	want(t, a.do("GET", "/api/admin/storage", nil, &r), 200)
	if r.Encryption == nil || r.Encryption.Store != "s3" || !r.Encryption.On {
		t.Fatalf("Beheer does not say S3 originals are encrypted: %s", body)
	}
	keyLeaks(t, dir, body)
}

// The admin switches encryption off for the S3 originals: new originals
// are written in plaintext (still authenticated), existing sealed ones and
// originals from before the codec keep reading, the count says how many
// are which, the switch is kept and audit-logged, and on again reuses the
// key it had. Only an admin may switch, and no response names a key.
func TestS3SealSwitchAndPlainReads(t *testing.T) {
	s, a, b, bucket, dir, _ := sealSetup(t)
	ctx := t.Context()
	data := fakeMP3(18000)
	sealed, _ := s3Upload(t, s, a, "Eerste", data)
	legacy, legacyKey := s3Upload(t, s, a, "Oud", data)
	// An original from before S3 encryption: the raw bytes, as they were.
	bucket.objects.Store(legacyKey, append([]byte(nil), data...))
	rangeRead(t, a, legacy.ID, data)

	want(t, b.do("PUT", "/api/admin/storage/encryption", map[string]any{"on": false}, nil), 404)
	code, offBody, _ := a.raw("PUT", "/api/admin/storage/encryption", []byte(`{"on":false}`), map[string]string{"Content-Type": "application/json"})
	if code != 200 {
		t.Fatalf("switch off: %d %s", code, offBody)
	}
	cfg, err := vaultlink.ReadConfig(dir)
	if err != nil || cfg.ActiveKey != "" {
		t.Fatalf("switch off not kept: %+v %v", cfg, err)
	}
	plain, plainKey := s3Upload(t, s, a, "Daarna", data)
	if keyID(t, bucket.all()[plainKey]) != "" {
		t.Fatal("encryption off still seals new originals")
	}
	for _, id := range []int64{sealed.ID, legacy.ID, plain.ID} {
		rangeRead(t, a, id, data)
	}
	var r sealView
	want(t, a.do("POST", "/api/admin/storage/encryption/count", nil, nil), 202)
	for end := time.Now().Add(5 * time.Second); time.Now().Before(end); time.Sleep(20 * time.Millisecond) {
		want(t, a.do("GET", "/api/admin/storage", nil, &r), 200)
		if r.Encryption != nil && r.Encryption.Counted && !r.Encryption.Running {
			break
		}
	}
	if e := r.Encryption; e == nil || e.On || !e.Counted || e.Sealed != 1 || e.Plain != 2 || e.Failed != 0 {
		t.Fatalf("count: %+v", r.Encryption)
	}
	logs, err := s.st.AdminLog(ctx, 20)
	if err != nil {
		t.Fatal(err)
	}
	var seen []string
	for _, l := range logs {
		if l.Action == "storage_encryption" {
			seen = append(seen, l.Detail)
		}
	}
	if len(seen) != 1 || seen[0] != "s3 off" {
		t.Fatalf("audit log %v", seen)
	}
	before, _ := filepath.Glob(filepath.Join(dir, "keys", "*.key"))
	code, onBody, _ := a.raw("PUT", "/api/admin/storage/encryption", []byte(`{"on":true}`), map[string]string{"Content-Type": "application/json"})
	if code != 200 {
		t.Fatalf("switch on: %d", code)
	}
	after, _ := filepath.Glob(filepath.Join(dir, "keys", "*.key"))
	if len(after) != len(before) {
		t.Fatalf("switching on again made a new key: %v → %v", before, after)
	}
	again, againKey := s3Upload(t, s, a, "Weer", data)
	if keyID(t, bucket.all()[againKey]) == "" {
		t.Fatal("encryption on again does not seal")
	}
	rangeRead(t, a, again.ID, data)
	_, report, _ := a.raw("GET", "/api/admin/storage", nil, nil)
	keyLeaks(t, dir, offBody, onBody, report)
	_ = store.Placement{}
}

// The same switch for the recordings machine's store: kept in its
// config.json, applied to the codec at once, overview follows, the storage
// session guards it, on again reuses the previous key, nothing names a key
// (responses or log).
func TestMachineStoreSealSwitch(t *testing.T) {
	t.Setenv("AKKOORD_S3_ENDPOINT", "")
	app := t.TempDir()
	r := machineSetup(t, WithRecordings(t.TempDir(), 8<<20), WithStorageWorker(app))
	s := r.link.s
	first, err := vaultlink.ReadConfig(app)
	if err != nil || first.ActiveKey == "" {
		t.Fatalf("a new store starts encrypted: %+v %v", first, err)
	}
	want(t, r.ad.do("PUT", "/api/admin/storage/encryption", map[string]any{"on": false}, nil), 409)
	want(t, r.ad.do("PUT", "/api/admin/storage/encryption", map[string]any{"on": false, "session": "stale"}, nil), 409)
	code, offBody, _ := r.ad.raw("PUT", "/api/admin/storage/encryption", []byte(`{"on":false,"session":"`+s.vault.session+`"}`), map[string]string{"Content-Type": "application/json"})
	if code != 200 {
		t.Fatalf("switch off: %d %s", code, offBody)
	}
	if cfg, _ := vaultlink.ReadConfig(app); cfg.ActiveKey != "" || s.vault.storage.ActiveKey() != "" {
		t.Fatal("switch off not applied")
	}
	var v struct {
		Encrypted *bool `json:"storage_encrypted"`
	}
	want(t, r.ad.do("GET", "/api/admin/machines/overview", nil, &v), 200)
	if v.Encrypted == nil || *v.Encrypted {
		t.Fatal("overview still says encrypted")
	}
	var rep sealView
	want(t, r.ad.do("GET", "/api/admin/storage", nil, &rep), 200)
	if rep.Encryption == nil || rep.Encryption.Store != "machine" || rep.Encryption.On {
		t.Fatalf("storage report: %+v", rep.Encryption)
	}
	code, onBody, _ := r.ad.raw("PUT", "/api/admin/storage/encryption", []byte(`{"on":true,"session":"`+s.vault.session+`"}`), map[string]string{"Content-Type": "application/json"})
	if code != 200 {
		t.Fatalf("switch on: %d", code)
	}
	if cfg, _ := vaultlink.ReadConfig(app); cfg.ActiveKey != first.ActiveKey || s.vault.storage.ActiveKey() != first.ActiveKey {
		t.Fatal("switching on again did not reuse the key")
	}
	_, report, _ := r.ad.raw("GET", "/api/admin/storage", nil, nil)
	_, overview, _ := r.ad.raw("GET", "/api/admin/machines/overview", nil, nil)
	keyLeaks(t, app, offBody, onBody, report, overview, []byte(r.logs.String()))
}

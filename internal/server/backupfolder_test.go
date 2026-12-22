package server

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/backupdir"
	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/dbbackup"
)

type lockedBuf struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (l *lockedBuf) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.Write(p)
}
func (l *lockedBuf) String() string { l.mu.Lock(); defer l.mu.Unlock(); return l.b.String() }

// sums maps every regular file under dir (slash path) to its SHA-256.
func sums(t *testing.T, dir string) map[string]string {
	t.Helper()
	out := map[string]string{}
	filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || skipName(d.Name()) {
			return nil
		}
		b, err := os.ReadFile(p)
		if err != nil {
			t.Fatal(err)
		}
		rel, _ := filepath.Rel(dir, p)
		h := sha256.Sum256(b)
		out[filepath.ToSlash(rel)] = hex.EncodeToString(h[:])
		return nil
	})
	return out
}

func objectFiles(t *testing.T, folder string) []string {
	t.Helper()
	var out []string
	filepath.WalkDir(filepath.Join(folder, "files"), func(p string, d fs.DirEntry, err error) error {
		if err == nil && !d.IsDir() {
			out = append(out, p)
		}
		return nil
	})
	return out
}

// Backups to a folder on this server (E19): the admin picks a folder; a
// run seals a database snapshot and every recordings and media file into
// it, copies only what changed the next time, reads every object back, a
// check finds a damaged object and the next run replaces it, an unmounted
// or missing folder is reported without writing anywhere, Basis counts it
// as the backup, and after wiping recordings and media a restore from the
// folder and backup.key alone brings back every file byte for byte.
func TestFolderBackup(t *testing.T) {
	ctx := context.Background()
	logs := &lockedBuf{}
	prev := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(logs, &slog.HandlerOptions{Level: slog.LevelDebug})))
	t.Cleanup(func() { slog.SetDefault(prev) })

	// The loop's own passes (a due backup, the weekly check) would race the
	// steps below: this test starts every run itself.
	tick := backupTick
	backupTick = time.Hour
	t.Cleanup(func() { backupTick = tick })
	root := t.TempDir()
	rec, media, usb := filepath.Join(root, "rec"), filepath.Join(root, "media"), filepath.Join(root, "usb")
	os.MkdirAll(usb, 0o700)
	var srv *server
	ts, st := setupWith(t, WithRecordings(rec, 1<<30), WithMedia(media, 1<<30, 0, ""), func(s *server) { srv = s })
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	makeAdmin(t, st, a)
	recordWith(t, a, "Repetitie", mp3('r', 9000), true)
	os.MkdirAll(filepath.Join(media, "sub"), 0o700)
	os.WriteFile(filepath.Join(media, "7.o.jpg"), []byte("fixture-photo-original"), 0o600)
	os.WriteFile(filepath.Join(media, "sub", "8.o.mp4"), bytes.Repeat([]byte("fixture-video "), 200_000), 0o600)
	os.WriteFile(filepath.Join(media, "9.part"), []byte("upload in progress"), 0o600)
	os.WriteFile(filepath.Join(rec, ".scratch"), []byte("hidden"), 0o600)
	data, _ := srv.backupPaths()
	os.WriteFile(filepath.Join(data, "provider.key"), []byte("provider-secret-fixture\n"), 0o600)

	wait := func(what string) backupStatus {
		t.Helper()
		var st backupStatus
		for i := 0; i < 400; i++ {
			st = backupStatus{}
			want(t, a.do("GET", "/api/admin/backups", nil, &st), 200)
			if st.Folder != nil && !st.Folder.Running && !st.Folder.Checking {
				return st
			}
			time.Sleep(25 * time.Millisecond)
		}
		t.Fatalf("%s: still running: %+v", what, st.Folder)
		return st
	}
	health := func() (configured, stale bool) {
		var h struct {
			Backup struct{ Configured, Stale, Missing bool }
		}
		want(t, a.do("GET", "/api/admin/health", nil, &h), 200)
		return h.Backup.Configured, h.Backup.Stale || h.Backup.Missing
	}
	if c, _ := health(); c {
		t.Fatal("a backup counts before one is set up")
	}

	// Picking a folder: it must exist, be absolute and lie outside the data.
	reason := func(path string) string {
		var out struct{ Reason string }
		a.do("PUT", "/api/admin/backups/folder", map[string]any{"path": path}, &out)
		return out.Reason
	}
	for path, why := range map[string]string{"usb": "not_absolute", filepath.Join(root, "nope"): "folder_missing", filepath.Join(rec, "x"): "folder_missing", rec: "inside_data", data: "inside_data", filepath.Join(data, "t.db"): "not_dir"} {
		if got := reason(path); got != why {
			t.Fatalf("pick %s: %q, want %q", path, got, why)
		}
	}
	if _, err := os.Stat(filepath.Join(root, "nope")); err == nil {
		t.Fatal("a missing folder was made")
	}
	var st0 backupStatus
	want(t, a.do("PUT", "/api/admin/backups/folder", map[string]any{"path": usb}, &st0), 200)
	if st0.Folder == nil || !st0.Folder.Ready || st0.Folder.Path == "" {
		t.Fatalf("folder not taken: %+v", st0.Folder)
	}
	b := wait("first run")
	f := b.Folder
	// The recording, its derived files and two media files; not the upload
	// in progress or the hidden scratch file.
	if f.Error != "" || f.Good == 0 || f.Stale || f.Count != 1 || f.Files < 3 || f.Stored <= 0 || f.Free <= 0 {
		t.Fatalf("first run: %+v", f)
	}
	if c, stale := health(); !c || stale {
		t.Fatal("Basis does not count the folder backup", c, stale)
	}
	recBefore, mediaBefore := sums(t, rec), sums(t, media)
	if len(recBefore) == 0 || len(mediaBefore) != 2 {
		t.Fatalf("fixture: %v %v", recBefore, mediaBefore)
	}
	// Sealed: no plaintext, no key in the folder.
	key, _ := os.ReadFile(filepath.Join(data, dbbackup.KeyFile))
	filepath.WalkDir(usb, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		raw, _ := os.ReadFile(p)
		for _, plain := range [][]byte{[]byte("SQLite format 3"), []byte("fixture-photo"), []byte("fixture-video"), []byte("provider-secret"), []byte("Wolven"), bytes.TrimSpace(key)} {
			if bytes.Contains(raw, plain) {
				t.Fatalf("%s holds plaintext %q", p, plain)
			}
		}
		return nil
	})
	first := objectFiles(t, usb)

	// Incremental: nothing changed, nothing written; one changed file, one
	// new object.
	stamp := map[string]time.Time{}
	for _, p := range first {
		fi, _ := os.Stat(p)
		stamp[p] = fi.ModTime()
	}
	want(t, a.do("POST", "/api/admin/backups/folder/run", map[string]any{}, nil), 202)
	b = wait("second run")
	if b.Folder.Count != 2 || b.Folder.Error != "" {
		t.Fatalf("second run: %+v\n%s", b.Folder, logs.String())
	}
	if got := objectFiles(t, usb); len(got) != len(first) {
		t.Fatalf("unchanged run wrote objects: %d → %d", len(first), len(got))
	}
	for _, p := range first {
		if fi, _ := os.Stat(p); !fi.ModTime().Equal(stamp[p]) {
			t.Fatal("unchanged object rewritten", p)
		}
	}
	os.WriteFile(filepath.Join(media, "7.o.jpg"), []byte("fixture-photo-edited"), 0o600)
	want(t, a.do("POST", "/api/admin/backups/folder/run", map[string]any{}, nil), 202)
	b = wait("third run")
	if got := objectFiles(t, usb); len(got) != len(first)+1 {
		t.Fatalf("one changed file: %d → %d objects", len(first), len(got))
	}
	mediaBefore = sums(t, media)

	// Hersteltest: whole; then one damaged object is named, and the next
	// run copies it again.
	var acc map[string]any
	want(t, a.do("POST", "/api/admin/backups/folder/check", map[string]any{}, &acc), 202)
	b = wait("check")
	// check-recordings on the restored copy finds the recording (E22).
	if c := b.Folder.Check; c == nil || !c.OK || c.Files != b.Folder.Files || c.Schema != db.Latest() || c.Recordings == nil || c.Recordings.Originals != 1 || len(c.Recordings.Bad) != 0 {
		t.Fatalf("check: %+v", b.Folder.Check)
	}
	rows, _ := st.BackupFiles(ctx, folderDest)
	var victim string
	for _, r := range rows {
		if r.Class == "media" && r.Name == "sub/8.o.mp4" {
			victim = backupdir.ObjectPath(usb, r.Obj)
		}
	}
	raw, err := os.ReadFile(victim)
	if err != nil {
		t.Fatal(err)
	}
	raw[len(raw)/2] ^= 0xff
	os.WriteFile(victim, raw, 0o600)
	want(t, a.do("POST", "/api/admin/backups/folder/check", map[string]any{}, nil), 202)
	b = wait("damaged check")
	if c := b.Folder.Check; c == nil || c.OK || c.Error != "corrupt_files" || len(c.Bad) != 1 || c.Bad[0] != "media/sub/8.o.mp4" {
		t.Fatalf("damaged object not found: %+v", b.Folder.Check)
	}
	// The check started a run by itself to copy the damaged file again.
	for i := 0; b.Folder.Count < 4 && i < 200; i++ {
		time.Sleep(25 * time.Millisecond)
		b = wait("repair run")
	}
	if b.Folder.Count < 4 {
		t.Fatalf("no repair run: %+v", b.Folder)
	}
	want(t, a.do("POST", "/api/admin/backups/folder/check", map[string]any{}, nil), 202)
	b = wait("check after repair")
	if c := b.Folder.Check; c == nil || !c.OK {
		t.Fatalf("not repaired: %+v", b.Folder.Check)
	}

	// The disk is not mounted: the mount point is an empty folder. Nothing
	// is written there and Beheer says so at once.
	away := filepath.Join(root, "usb-away")
	if err := os.Rename(usb, away); err != nil {
		t.Fatal(err)
	}
	os.MkdirAll(usb, 0o700)
	want(t, a.do("POST", "/api/admin/backups/folder/run", map[string]any{}, nil), 202)
	b = wait("unmounted run")
	if b.Folder.Error != "not_mounted" || b.Folder.Ready || !b.Folder.Stale {
		t.Fatalf("unmounted: %+v", b.Folder)
	}
	if ents, _ := os.ReadDir(usb); len(ents) != 0 {
		t.Fatalf("wrote to the mount point: %v", ents)
	}
	if _, stale := health(); !stale {
		t.Fatal("Basis still green with the disk unmounted")
	}
	// Gone entirely: reported, not made.
	os.Remove(usb)
	want(t, a.do("POST", "/api/admin/backups/folder/run", map[string]any{}, nil), 202)
	b = wait("missing run")
	if b.Folder.Error != "folder_missing" {
		t.Fatalf("missing: %+v", b.Folder)
	}
	if _, err := os.Stat(usb); err == nil {
		t.Fatal("the missing folder was made")
	}
	// Another server's folder is refused.
	other := t.TempDir()
	ok, _ := dbbackup.LoadKey(filepath.Join(t.TempDir(), "k"), true)
	backupdir.Init(other, ok, 1)
	if got := reason(other); got != "other_key" {
		t.Fatalf("another key's folder: %q", got)
	}
	// Plugged in again: the next run is fine.
	os.Rename(away, usb)
	want(t, a.do("POST", "/api/admin/backups/folder/run", map[string]any{}, nil), 202)
	b = wait("back")
	if b.Folder.Error != "" || !b.Folder.Ready {
		t.Fatalf("back: %+v", b.Folder)
	}

	// Wipe recordings and media, restore from the folder and backup.key.
	os.RemoveAll(rec)
	os.RemoveAll(media)
	k, err := dbbackup.LoadKey(filepath.Join(data, dbbackup.KeyFile), false)
	if err != nil {
		t.Fatal(err)
	}
	to := filepath.Join(t.TempDir(), "restored")
	got, err := backupdir.Restore(ctx, usb, k, "", to, db.Latest())
	if err != nil {
		t.Fatal(err)
	}
	if got.Files != len(recBefore)+len(mediaBefore) {
		t.Fatalf("restored %d files, want %d", got.Files, len(recBefore)+len(mediaBefore))
	}
	for name, want := range map[string]map[string]string{"recordings": recBefore, "media": mediaBefore} {
		have := sums(t, filepath.Join(to, name))
		if len(have) != len(want) {
			t.Fatalf("%s: %v, want %v", name, have, want)
		}
		for n, s := range want {
			if have[n] != s {
				t.Fatalf("%s/%s: checksum %s, want %s", name, n, have[n], s)
			}
		}
	}
	if pk, _ := os.ReadFile(filepath.Join(to, "provider.key")); string(pk) != "provider-secret-fixture\n" {
		t.Fatal("provider.key not restored")
	}
	if _, err := os.Stat(filepath.Join(to, dbbackup.KeyFile)); err == nil {
		t.Fatal("backup.key travelled into the backup")
	}
	conn, err := sql.Open("sqlite", "file:"+filepath.Join(to, dbbackup.DBName)+"?mode=ro")
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	var band string
	if err := conn.QueryRow(`SELECT name FROM workspaces WHERE id=?`, ws).Scan(&band); err != nil || band != "Wolven" {
		t.Fatal("restored database", band, err)
	}
	// Never a secret in the log.
	l := logs.String()
	for _, secret := range []string{strings.TrimSpace(string(key)), "provider-secret"} {
		if strings.Contains(l, secret) {
			t.Fatal("secret in the log")
		}
	}
	if !strings.Contains(l, `msg="backup made" kind=folder`) || !strings.Contains(l, "not_mounted") {
		t.Fatalf("log lacks the runs: %s", l)
	}

	// Stopping keeps the files and forgets the manifest.
	want(t, a.do("DELETE", "/api/admin/backups/folder", nil, nil), 200)
	if c, _ := health(); c {
		t.Fatal("still counts after stopping")
	}
	if snaps, _ := backupdir.Snapshots(usb); len(snaps) == 0 {
		t.Fatal("stopping deleted the backups")
	}
}

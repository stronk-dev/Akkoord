package server

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/backupdir"
	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/dbbackup"
	"github.com/stronk-dev/akkoord/internal/recovery"
	"github.com/stronk-dev/akkoord/internal/recstore"
	"github.com/stronk-dev/akkoord/internal/recstore/s3fake"
)

// Nieuwe sleutel, nieuw blad (M66): handing the server over makes a new
// backup.key. The folder is marked for it at the next backup, which seals
// every file again; the old key opens the snapshot made before the
// hand-over and not the one after; the machine pool id stays put; the
// successor's hand-over list waits until they confirm the new sheet; the
// previous admin can no longer fetch it.
func TestHandoverRotatesBackupKey(t *testing.T) {
	ctx := context.Background()
	tick := backupTick
	backupTick = time.Hour
	t.Cleanup(func() { backupTick = tick })
	root := t.TempDir()
	rec, usb := filepath.Join(root, "rec"), filepath.Join(root, "usb")
	os.MkdirAll(usb, 0o700)
	var srv *server
	ts, st := setupWith(t, WithRecordings(rec, 1<<30), func(s *server) { srv = s })
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bram")
	makeAdmin(t, st, a)
	bAcct := makeAdmin(t, st, b)
	recordWith(t, a, "Repetitie", mp3('r', 9000), true)
	data, _ := srv.backupPaths()
	keyPath := filepath.Join(data, dbbackup.KeyFile)

	runs := func(n int) backupStatus {
		t.Helper()
		var s backupStatus
		for i := 0; i < 600; i++ {
			s = backupStatus{}
			want(t, b.do("GET", "/api/admin/backups", nil, &s), 200)
			if s.Folder != nil && !s.Folder.Running && !s.Folder.Checking && s.Folder.Count >= n {
				return s
			}
			time.Sleep(25 * time.Millisecond)
		}
		t.Fatalf("no backup %d: %+v", n, s.Folder)
		return s
	}
	want(t, a.do("PUT", "/api/admin/backups/folder", map[string]any{"path": usb}, nil), 200)
	runs(1)
	old, err := dbbackup.LoadKey(keyPath, false)
	if err != nil {
		t.Fatal(err)
	}
	pool := srv.backupPoolID()
	before, _ := backupdir.Snapshots(usb)
	if len(before) != 1 {
		t.Fatal("snapshots before", before)
	}
	// Anna keeps and confirms the sheet of the old key.
	st.DB.Exec(`UPDATE sessions SET auth_at = unixepoch()`)
	var sheet struct{ Check string }
	want(t, a.do("GET", "/api/admin/backups/recovery", nil, &sheet), 200)
	want(t, a.do("POST", "/api/admin/backups/recovery", map[string]any{"check": sheet.Check}, nil), 200)

	want(t, a.do("POST", "/api/admin/handover", map[string]any{"to": bAcct}, nil), 204)
	nk, err := dbbackup.LoadKey(keyPath, false)
	if err != nil || nk.ID() == old.ID() {
		t.Fatal("backup.key not replaced", err)
	}
	if srv.backupPoolID() != pool {
		t.Fatal("the machine pool id moved with the key")
	}
	s := runs(2)
	if s.Folder.Error != "" {
		t.Fatalf("backup after the hand-over: %+v", s.Folder)
	}
	if backupdir.Check(usb, nk) != nil {
		t.Fatal("folder not marked for the new key")
	}
	after, _ := backupdir.Snapshots(usb)
	if len(after) < 2 {
		t.Fatal("no new snapshot", after)
	}
	open := func(k dbbackup.Key, key string) error {
		_, err := backupdir.Restore(ctx, usb, k, key, t.TempDir(), db.Latest())
		return err
	}
	if err := open(old, before[0].Key); err != nil {
		t.Fatal("the old sheet no longer opens the snapshot before the hand-over", err)
	}
	newest := after[0].Key // newest first
	if open(old, newest) == nil {
		t.Fatal("the old sheet opens a snapshot made after the hand-over")
	}
	if err := open(nk, newest); err != nil {
		t.Fatal("the new key does not open the new snapshot", err)
	}
	// The successor's list waits for the new sheet; Anna can no longer get it.
	checks := func() map[string]bool {
		var l struct {
			Checks []struct {
				Key string
				OK  bool
			}
		}
		want(t, b.do("GET", "/api/admin/lifecycle", nil, &l), 200)
		m := map[string]bool{}
		for _, c := range l.Checks {
			m[c.Key] = c.OK
		}
		return m
	}
	if ok, found := checks()["sheet"]; !found || ok {
		t.Fatal("the hand-over list does not wait for the new sheet")
	}
	want(t, a.do("GET", "/api/admin/backups/recovery", nil, nil), 404)
	st.DB.Exec(`UPDATE sessions SET auth_at = unixepoch()`)
	want(t, b.do("GET", "/api/admin/backups/recovery", nil, &sheet), 200)
	if !recovery.CheckMatches(nk, sheet.Check) {
		t.Fatal("the new sheet is not the new key's")
	}
	want(t, b.do("POST", "/api/admin/backups/recovery", map[string]any{"check": sheet.Check}, nil), 200)
	if !checks()["sheet"] {
		t.Fatal("confirmed sheet not seen by the hand-over list")
	}
	var logged int
	st.DB.QueryRow(`SELECT count(*) FROM admin_log WHERE action='backup_key' AND target='rotated' AND detail=?`, old.ID()).Scan(&logged)
	if logged != 1 {
		t.Fatal("rotation not in the admin log")
	}
}

// A bucket that was marked for the key before a hand-over is marked for the
// new one at its next backup; a bucket of any other key is left alone.
func TestStoreTargetRemark(t *testing.T) {
	ctx := context.Background()
	fake, err := s3fake.Start(t.TempDir(), "e2e")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { fake.Close() })
	c, err := recstore.NewS3(recstore.Config{Endpoint: fake.URL, Bucket: fake.Bucket, Region: "garage", Access: "AKIDREMARK", Secret: "remark-secret"})
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	old, _ := dbbackup.LoadKey(filepath.Join(dir, "a.key"), true)
	nk, _ := dbbackup.LoadKey(filepath.Join(dir, "b.key"), true)
	other, _ := dbbackup.LoadKey(filepath.Join(dir, "c.key"), true)
	tg := s3Target(c)
	if err := tg.ready(old); err != nil {
		t.Fatal(err)
	}
	if err := tg.ready(nk); err == nil {
		t.Fatal("a bucket of another key taken")
	}
	if err := tg.remark(other.ID(), nk); err == nil {
		t.Fatal("remarked a bucket of a key that was not the previous one")
	}
	if err := tg.remark(old.ID(), nk); err != nil {
		t.Fatal(err)
	}
	if err := tg.ready(nk); err != nil {
		t.Fatal("not marked for the new key", err)
	}
	if err := tg.ready(old); err == nil {
		t.Fatal("still the old key's")
	}
	_ = ctx
}

package server

import (
	"crypto/rand"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
	"github.com/stronk-dev/akkoord/internal/store"
)

func TestTakeFileRollbackAndRecovery(t *testing.T) {
	ctx := t.Context()
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	path := filepath.Join(t.TempDir(), "state.db")
	conn, err := dbtest.Open(ctx, path)
	check(err)
	defer func() { conn.Close() }()
	s := &server{st: &store.Store{DB: conn}, recDir: t.TempDir()}
	ws, err := s.st.CreateWorkspace(ctx, "Band")
	check(err)
	_, err = conn.Exec("INSERT INTO recordings(workspace_id,day,source_rev,state,size,ext) VALUES(?,'2026-01-02',1,'published',3,'wav')", ws)
	check(err)
	file := func(token string) string { return filepath.Join(s.recDir, localKey(1, "wav", token)) }
	check(os.WriteFile(file(""), []byte("old"), 0600))
	replace := func(token string, fail bool) error {
		check(s.st.ReserveTakeFile(ctx, ws, 1, token, "wav"))
		rec := store.Recording{LocalToken: token, SourceRev: 2, Ext: "wav", Size: 3, Chapters: []byte("[]")}
		return s.st.ReplaceTake(ctx, ws, store.Recording{ID: 1, Rev: 1, Visibility: "band"}, rec, 0, 0, func() error {
			check(os.WriteFile(file(token), []byte("new"), 0600))
			check(syncInstalled(file(token)))
			if fail {
				return os.ErrPermission
			}
			return nil
		})
	}
	reopen := func() {
		check(conn.Close())
		conn, err = dbtest.Open(ctx, path)
		check(err)
		s.st.DB = conn
	}
	assertLive := func(token, body string) {
		t.Helper()
		p, err := s.st.Placement(ctx, 1)
		check(err)
		b, err := os.ReadFile(file(p.LocalToken))
		check(err)
		if p.LocalToken != token || string(b) != body {
			t.Fatalf("wrong generation %q", b)
		}
	}
	_, err = conn.Exec("INSERT INTO recordings(workspace_id,day,parent_id,state,size,ext) VALUES(?,'2026-01-02',1,'draft',3,'wav')", ws)
	check(err)
	check(os.WriteFile(s.audioPath(2, "wav"), []byte("cut"), 0600))
	checkShort := func(rows, receipts int) {
		t.Helper()
		var live, retired int
		check(conn.QueryRow("SELECT (SELECT count(*) FROM recordings WHERE parent_id=1),(SELECT count(*) FROM recording_cleanup WHERE recording_id=2)").Scan(&live, &retired))
		if live != rows || retired != receipts {
			t.Fatalf("condensed version live=%d cleanup=%d", live, retired)
		}
	}
	abandoned, good := rand.Text(), rand.Text()
	if !errors.Is(replace(abandoned, true), os.ErrPermission) {
		t.Fatal("expected interrupted installation")
	}
	reopen()
	assertLive("", "old")
	checkShort(1, 0)
	_, err = conn.Exec("UPDATE take_file_cleanup SET due=0")
	check(err)
	s.sweepTakeFiles(ctx)
	if _, err = os.Stat(file(abandoned)); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("abandoned file survived")
	}
	check(replace(good, false))
	reopen()
	assertLive(good, "new")
	checkShort(0, 1)
	s.jobs = &jobRunner{s: s, ctx: ctx}
	s.sweepDeletedRecordings(ctx)
	checkShort(0, 0)
	if _, err = os.Stat(s.audioPath(2, "wav")); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("superseded condensed audio survived")
	}
	// Simulate an outdated cleanup receipt for the active generation.
	_, err = conn.Exec("INSERT INTO take_file_cleanup(workspace_id,recording_id,token,ext,due) VALUES(?,1,?,'wav',0)", ws, good)
	check(err)
	s.sweepTakeFiles(ctx)
	assertLive(good, "new")
	if _, err = os.Stat(file("")); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("previous file survived")
	}
	check(os.WriteFile(file(good), []byte("size"), 0600))
	var a storageAudit
	check(a.scan(ctx, s))
	if a.SizeMismatch != 1 || a.Missing != 0 || a.Unknown.Files != 0 {
		t.Fatalf("wrong size check %+v", a)
	}
	now := time.Now()
	for _, name := range []string{"1.proxy.webm.job-2-1.part", "1.part", ".copy-123", "unknown", ".copy-999"} {
		f := filepath.Join(s.recDir, name)
		check(os.WriteFile(f, nil, 0600))
		if name != ".copy-999" {
			check(os.Chtimes(f, now.Add(-26*time.Hour), now.Add(-26*time.Hour)))
		}
	}
	s.sweepScratch(ctx, now)
	for _, name := range []string{"1.part", "unknown", ".copy-999"} {
		_, err = os.Stat(filepath.Join(s.recDir, name))
		check(err)
	}
	for _, name := range []string{"1.proxy.webm.job-2-1.part", ".copy-123"} {
		if _, err = os.Stat(filepath.Join(s.recDir, name)); !errors.Is(err, os.ErrNotExist) {
			t.Fatal("stale scratch survived")
		}
	}
}

func TestTakeFileOwnerSurvivesPurge(t *testing.T) {
	ctx := t.Context()
	c, err := dbtest.Open(ctx, filepath.Join(t.TempDir(), "state.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	st := &store.Store{DB: c}
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := c.Exec(q, args...); err != nil {
			t.Fatal(err)
		}
	}
	create := func(ws int64) {
		exec("INSERT INTO workspaces(id,name,slug) VALUES(?,'Band','band')", ws)
		exec("INSERT INTO recordings(id,workspace_id,day,source_rev,state,size,ext) VALUES(1,?,'2026-01-02',1,'published',3,'wav')", ws)
	}
	create(7)
	token := rand.Text()
	if err := st.ReserveTakeFile(ctx, 8, 1, token, "wav"); !errors.Is(err, store.ErrStale) {
		t.Fatalf("wrong band reservation: %v", err)
	}
	if err := st.ReserveTakeFile(ctx, 7, 1, token, "wav"); err != nil {
		t.Fatal(err)
	}
	exec("INSERT INTO take_file_cleanup(workspace_id,recording_id,token,ext,due) VALUES(7,1,'','wav',0)")
	exec("DELETE FROM workspaces WHERE id=7")
	create(7)
	rec := store.Recording{LocalToken: token, SourceRev: 2, Ext: "wav", Size: 3, Chapters: []byte("[]")}
	err = st.ReplaceTake(ctx, 7, store.Recording{ID: 1, Rev: 1, Visibility: "band"}, rec, 0, 0, func() error {
		t.Fatal("reused IDs consumed a previous band's reservation")
		return nil
	})
	if !errors.Is(err, store.ErrStale) {
		t.Fatalf("stale reservation: %v", err)
	}
	exec("DELETE FROM workspaces WHERE id=7")
	create(8)
	exec("UPDATE take_file_cleanup SET due=0")
	// The legacy filename is live again in another band. Only the unused
	// generation may be removed, and an unlink failure must retain its owner.
	attempts := 0
	sweep := func() {
		t.Helper()
		if err := st.SweepTakeFiles(ctx, func(id int64, got, ext string) error {
			if id != 1 || got != token || ext != "wav" {
				t.Fatalf("unexpected unlink %d %q %q", id, got, ext)
			}
			attempts++
			if attempts == 1 {
				return os.ErrPermission
			}
			return nil
		}); err != nil {
			t.Fatal(err)
		}
	}
	sweep()
	var n int
	if err := c.QueryRow("SELECT count(*) FROM take_file_cleanup WHERE workspace_id=7 AND reserved_for IS NULL AND due>0 AND token=?", token).Scan(&n); err != nil || n != 1 {
		t.Fatalf("lost provenance after failure: %d %v", n, err)
	}
	exec("UPDATE take_file_cleanup SET due=0")
	sweep()
	if err := c.QueryRow("SELECT count(*) FROM take_file_cleanup").Scan(&n); err != nil || n != 0 || attempts != 2 {
		t.Fatalf("pending=%d attempts=%d err=%v", n, attempts, err)
	}
}

func TestRemoveFilesProtectsReusedIDAndUnknownFiles(t *testing.T) {
	ctx := t.Context()
	c, err := dbtest.Open(ctx, filepath.Join(t.TempDir(), "files.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	s := &server{st: &store.Store{DB: c}, recDir: t.TempDir()}
	s.jobs = &jobRunner{s: s, ctx: ctx}
	ws, err := s.st.CreateWorkspace(ctx, "Band")
	if err != nil {
		t.Fatal(err)
	}
	rec := store.Recording{ID: 1, Ext: "wav", LocalToken: rand.Text()}
	if _, err := c.Exec("INSERT INTO recordings(id,workspace_id,day,size,ext,local_token) VALUES(1,?,'2026-01-02',1,'wav',?)", ws, rec.LocalToken); err != nil {
		t.Fatal(err)
	}
	owned := []string{localKey(1, "wav", rec.LocalToken), "1.peaks.512", "1.chapter-A.webm", "1.proxy.webm"}
	other := []string{"1.wav", localKey(1, "wav", rand.Text()), "1.proxy.backup", "1.chapter-A.webm.copy", "1.extra", "11.wav"}
	all := append(owned, other...)
	for _, name := range all {
		if err := os.WriteFile(filepath.Join(s.recDir, name), []byte("x"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	if got := s.diskUse(rec); got != int64(len(owned)) {
		t.Fatalf("reclaim estimate includes other generations: %d", got)
	}
	s.removeFiles(rec)
	for _, name := range all {
		if _, err := os.Stat(filepath.Join(s.recDir, name)); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := c.Exec("DELETE FROM recordings WHERE id=1"); err != nil {
		t.Fatal(err)
	}
	s.removeFiles(rec)
	for _, name := range owned {
		if _, err := os.Stat(filepath.Join(s.recDir, name)); !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("did not remove %s: %v", name, err)
		}
	}
	for _, name := range other {
		if _, err := os.Stat(filepath.Join(s.recDir, name)); err != nil {
			t.Fatal(err)
		}
	}
}

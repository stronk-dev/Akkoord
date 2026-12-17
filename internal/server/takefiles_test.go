package server

import (
	"crypto/rand"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db"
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
	conn, err := db.Open(ctx, path)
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
		check(s.st.ReserveTakeFile(ctx, 1, token, "wav"))
		rec := store.Recording{LocalToken: token, SourceRev: 2, Ext: "wav", Size: 3, Chapters: []byte("[]")}
		return s.st.ReplaceTake(ctx, ws, 1, false, rec, "", 0, 0, func() error {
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
		conn, err = db.Open(ctx, path)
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
	abandoned, good := rand.Text(), rand.Text()
	if !errors.Is(replace(abandoned, true), os.ErrPermission) {
		t.Fatal("expected interrupted installation")
	}
	reopen()
	assertLive("", "old")
	_, err = conn.Exec("UPDATE take_file_cleanup SET due=0")
	check(err)
	s.sweepTakeFiles(ctx)
	if _, err = os.Stat(file(abandoned)); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("abandoned file survived")
	}
	check(replace(good, false))
	reopen()
	assertLive(good, "new")
	// Simulate an outdated cleanup receipt for the active generation.
	_, err = conn.Exec("INSERT INTO take_file_cleanup VALUES(1,?,'wav',0)", good)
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

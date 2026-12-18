package server

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/store"
)

func TestRecordingRecovery(t *testing.T) {
	ctx := t.Context()
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	path := filepath.Join(t.TempDir(), "state.db")
	s := &server{st: &store.Store{}, recDir: t.TempDir()}
	s.jobs = &jobRunner{s: s, ctx: ctx}
	reopen := func() {
		if s.st.DB != nil {
			check(s.st.DB.Close())
		}
		c, err := db.Open(ctx, path)
		check(err)
		s.st.DB = c
		check(s.reserveExistingNumbers())
	}
	reopen()
	defer func() { s.st.DB.Close() }()
	ws, err := s.st.CreateWorkspace(ctx, "Band")
	check(err)
	exec := func(q string, args ...any) { t.Helper(); _, err := s.st.DB.Exec(q, args...); check(err) }
	exists := func(path string, want bool) {
		t.Helper()
		_, err := os.Lstat(path)
		if want && err != nil || !want && !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("file %s: want exists=%t, err=%v", path, want, err)
		}
	}
	now := time.Now()
	for id := int64(1); id <= 4; id++ {
		exec("INSERT INTO recordings(id,workspace_id,day,updated_at,ext,size,received) VALUES(?,?,'2026-01-02',1,'wav',4,4)", id, ws)
		check(os.WriteFile(s.partPath(id), []byte("data"), 0600))
	}
	// Interrupted before unlink, after unlink, resumed, and completed.
	check(os.Link(s.partPath(1), s.audioPath(1, "wav")))
	check(os.Rename(s.partPath(2), s.audioPath(2, "wav")))
	before := now.Add(-abandonedAfter).Unix()
	scanned, err := s.st.AbandonedUploads(ctx, before)
	check(err)
	if len(scanned) != 4 {
		t.Fatal(scanned)
	}
	check(s.st.SetReceived(ctx, 3, 4))
	check(os.Rename(s.partPath(4), s.audioPath(4, "wav")))
	check(s.st.CompleteRecording(ctx, ws, 4, 0))
	for _, a := range scanned {
		if a.ID < 3 {
			continue
		}
		deleted, err := s.st.DeleteAbandonedUpload(ctx, a, before)
		check(err)
		if deleted {
			t.Fatal("deleted resumed upload", a.ID)
		}
	}
	reopen()
	s.purgeAbandoned(ctx, now)
	reopen()
	s.sweepDeletedRecordings(ctx)
	exists(s.partPath(1), false)
	exists(s.audioPath(1, "wav"), false)
	exists(s.audioPath(2, "wav"), false)
	exists(s.partPath(3), true)
	exists(s.audioPath(4, "wav"), true)
	// Install must reject short bytes, a different file and a non-regular
	// file without padding the source or clobbering the destination.
	r := store.Recording{ID: 3, Ext: "wav", Size: 4, Received: 4}
	check(os.Truncate(s.partPath(3), 1))
	if s.installUpload(r) == nil {
		t.Fatal("padded short upload")
	}
	check(os.WriteFile(s.partPath(3), []byte("real"), 0600))
	check(os.WriteFile(s.audioPath(3, "wav"), []byte("keep"), 0600))
	if s.installUpload(r) == nil {
		t.Fatal("overwrote unknown audio")
	}
	got, err := os.ReadFile(s.audioPath(3, "wav"))
	check(err)
	if string(got) != "keep" {
		t.Fatal("lost unknown audio")
	}
	check(os.Remove(s.audioPath(3, "wav")))
	check(os.Link(s.partPath(3), s.audioPath(3, "wav")))
	check(s.installUpload(r))
	check(s.installUpload(r))
	check(s.st.CompleteRecording(ctx, ws, 3, 0))

	// Crash after the first render link and before the insert commits.
	var orphan string
	short := store.Recording{Size: 4, Ext: "webm", Cuts: []byte("[]")}
	_, err = s.st.CompleteShort(ctx, ws, 4, 0, short, func(id int64, token string) error {
		orphan = filepath.Join(s.recDir, localKey(id, short.Ext, token))
		check(s.linkRender(s.audioPath(4, "wav"), short.Ext)(id, token))
		return os.ErrPermission
	})
	if !errors.Is(err, os.ErrPermission) {
		t.Fatalf("wrong interruption %v", err)
	}
	reopen()
	exists(orphan, true)
	exec("UPDATE take_file_cleanup SET due=0")
	s.sweepTakeFiles(ctx)
	exists(orphan, false)
	exists(s.audioPath(4, "wav"), true)

	// Purge commits, process dies, a directory obstructs an unlink.
	exec("DELETE FROM workspaces WHERE id=?", ws)
	check(os.Mkdir(s.derivedPath(4, "proxy.webm"), 0700))
	reopen()
	s.sweepDeletedRecordings(ctx)
	exists(s.audioPath(3, "wav"), false)
	exists(s.audioPath(4, "wav"), false)
	exists(s.derivedPath(4, "proxy.webm"), true)
	var n int
	check(s.st.DB.QueryRow("SELECT count(*) FROM recording_cleanup WHERE workspace_id=? AND recording_id=4 AND attempts=1 AND due>0", ws).Scan(&n))
	if n != 1 {
		t.Fatal("lost failed unlink")
	}
	check(os.Remove(s.derivedPath(4, "proxy.webm")))
	exec("UPDATE recording_cleanup SET due=0")
	reopen()
	s.sweepDeletedRecordings(ctx)
	check(s.st.DB.QueryRow("SELECT count(*) FROM recording_cleanup").Scan(&n))
	if n != 0 {
		t.Fatal("retained completed cleanup")
	}

	// A restored directory can be newer than its database.
	check(os.WriteFile(s.audioPath(38, "wav"), []byte("keep"), 0600))
	reopen()
	check(s.st.DB.QueryRow("SELECT last_id FROM recording_id_clock").Scan(&n))
	if n != 38 {
		t.Fatal("untracked file number available for reuse", n)
	}
	exec("INSERT INTO workspaces(id,name,slug) VALUES(?, 'New','new')", ws)
	exec("INSERT INTO recordings(id,workspace_id,day,ext,state,size) VALUES(38,?,'2026-01-02','wav','draft',4)", ws)
	exec("INSERT INTO recording_cleanup(recording_id,workspace_id,token,ext,uploading,size,received) VALUES(38,?,'','wav',0,4,4)", ws)
	s.sweepDeletedRecordings(ctx)
	exists(s.audioPath(38, "wav"), true)
}

func TestRecordingIntegrity(t *testing.T) {
	ctx := t.Context()
	_, st, dir := setupRec(t, 1<<20)
	ws, err := st.CreateWorkspace(ctx, "Test")
	if err != nil {
		t.Fatal(err)
	}
	if err = os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	for i := 1; i <= 6; i++ {
		if _, err = st.DB.Exec("INSERT INTO recordings(id,workspace_id,day,size,ext,state) VALUES(?,?,'2026-01-02',4,'wav','draft')", i, ws); err != nil {
			t.Fatal(err)
		}
		if i != 3 {
			if _, err = st.DB.Exec("INSERT INTO recording_copies(object_key,workspace_id,recording_id,target,digest) VALUES(?,?,?,'pool',?)", i, ws, i, fmt.Sprintf("%x", sha256.Sum256([]byte("data")))); err != nil {
				t.Fatal(err)
			}
		}
	}
	for name, data := range map[string]string{"1.wav": "data", "2.wav": "oops", "3.wav": "data", "4.wav": "x", "unknown": "keep"} {
		if err = os.WriteFile(filepath.Join(dir, name), []byte(data), 0600); err != nil {
			t.Fatal(err)
		}
	}
	if err = os.Symlink("1.wav", filepath.Join(dir, "5.wav")); err != nil {
		t.Fatal(err)
	}
	a, err := CheckRecordingFiles(ctx, st.DB, dir)
	if err != nil || a.Checks.Verified != 1 || a.Checks.Corrupt != 1 || a.Checks.NoDigest != 1 || a.Checks.Unavailable != 1 || a.SizeMismatch != 1 || a.Missing != 1 || a.Unknown.Files != 2 {
		t.Fatalf("report %+v checks %+v err=%v", a, a.Checks, err)
	}
}

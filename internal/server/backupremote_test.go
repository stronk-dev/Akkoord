package server

import (
	"bytes"
	"fmt"
	"io"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/backupdir"
	"github.com/stronk-dev/akkoord/internal/db/dbtest"
	"github.com/stronk-dev/akkoord/internal/dbbackup"
	fw "github.com/stronk-dev/akkoord/internal/frameworks"
	"github.com/stronk-dev/akkoord/internal/frameworks/fwfake"
	"github.com/stronk-dev/akkoord/internal/machine"
	"github.com/stronk-dev/akkoord/internal/store"
)

// Originals whose only copy is on S3 go into the backup too: fetched from
// the bucket, checked against their digest and sealed like a local file,
// so every original has a second copy. Hersteltest expects them and names
// one that is missing.
func TestBackupRemoteOriginalsS3(t *testing.T) {
	ctx := t.Context()
	tick := backupTick
	backupTick = time.Hour
	t.Cleanup(func() { backupTick = tick })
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
	ws, _ := s.st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, s.st, ws, "Anna")
	makeAdmin(t, s.st, a)
	want(t, a.do("PUT", "/api/admin/storage", map[string]any{"band": ws, "policy": "s3"}, nil), 200)
	until := func(what string, ok func() bool) {
		t.Helper()
		for end := time.Now().Add(8 * time.Second); time.Now().Before(end); {
			if ok() {
				return
			}
			time.Sleep(20 * time.Millisecond)
		}
		t.Fatal(what)
	}
	data := fakeMP3(18000)
	var rec recDoc
	want(t, a.do("POST", "/api/recordings", map[string]any{"name": "Repetitie", "day": "2026-12-12", "size": len(data)}, &rec), 201)
	chunk(a, rec.ID, 0, data)
	want(t, a.do("POST", "/api/recordings/"+itoa(rec.ID)+"/complete", nil, &rec), 200)
	photo := upload(t, a, "n2026-12-12_avond_0", "solo", photoJPEG(t, 64, 48, 1), nil)
	until("recording only on S3", func() bool { p, err := s.st.Placement(ctx, rec.ID); return err == nil && p.Remote && !p.Local })
	until("photo only on S3", func() bool { p, err := s.st.MediaPlacement(ctx, photo.ID); return err == nil && p.Remote && !p.Local })
	remoteBackup(t, s, a, rec.ID, rec.Ext, photo.ID, "Wolven", data)
}

// The same with the originals only on a second machine (the one that holds
// class:recordings): fetched over the machine link.
func TestBackupRemoteOriginalsMachine(t *testing.T) {
	ctx := t.Context()
	tick := backupTick
	backupTick = time.Hour
	t.Cleanup(func() { backupTick = tick })
	t.Setenv("AKKOORD_S3_ENDPOINT", "")
	app := t.TempDir()
	local, mdir := t.TempDir(), filepath.Join(t.TempDir(), "media")
	r := machineSetup(t, WithRecordings(local, 8<<20), WithMedia(mdir, 0, 0, ""), WithStorageWorker(app))
	s := r.link.s
	dir := t.TempDir()
	root := filepath.Join(dir, "pool")
	lanes := &machine.Lanes{Store: machine.StoreConfig{Root: root, BudgetMiB: 32}}
	_, enrolled := r.startWith(r.code("kelder"), dir, func(c *machine.Config) { c.Store = root; c.Lanes = lanes.Run })
	mid := <-enrolled
	r.until("pool offered", func() bool { return strings.Contains(string(r.machine(mid).Offers), `"recordings"`) })
	want(t, r.ad.do("PUT", "/api/admin/machines/"+mid+"/duties", map[string]any{"subject": "class:recordings", "on": true, "rev": r.machine(mid).Rev}, nil), 200)
	r.until("ready", func() bool { return s.vaultReport().Ready })
	ws, _ := s.st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, r.ts, s.st, ws, "Anna")
	makeAdmin(t, s.st, a)
	want(t, a.do("PUT", "/api/admin/storage/remote-only", map[string]any{"on": true, "session": s.vault.session}, nil), 204)
	_, req := recordingPlan(t, a, mid, "only", r.machine(mid).Rev, 0, s.vault.session)
	req["backup"] = true
	want(t, a.do("PUT", "/api/admin/machines/"+mid+"/recordings", req, nil), 200)
	data := partFixture()
	var rec recDoc
	want(t, a.do("POST", "/api/recordings", map[string]any{"name": "Repetitie", "day": "2026-12-11", "size": len(data)}, &rec), 201)
	chunk(a, rec.ID, 0, data)
	want(t, a.do("POST", "/api/recordings/"+itoa(rec.ID)+"/complete", nil, &rec), 200)
	photo := upload(t, a, "n2026-12-12_avond_0", "solo", photoJPEG(t, 64, 48, 1), nil)
	r.until("recording only on the machine", func() bool { p, err := s.st.Placement(ctx, rec.ID); return err == nil && p.Remote && !p.Local })
	r.until("photo only on the machine", func() bool { p, err := s.st.MediaPlacement(ctx, photo.ID); return err == nil && p.Remote && !p.Local })
	remoteBackup(t, s, a, rec.ID, rec.Ext, photo.ID, "Wolven", data)
}

// remoteBackup backs up to a folder and checks that the remote-only
// recording and photo are in it, that Hersteltest counts and checks them,
// that a lost copy is named and sent again.
func remoteBackup(t *testing.T, s *server, a *client, recID int64, ext string, photoID int64, band string, data []byte) {
	t.Helper()
	ctx := t.Context()
	if _, err := os.Stat(s.audioPath(recID, ext)); !os.IsNotExist(err) {
		t.Fatalf("the recording still has a local original: %v", err)
	}
	usb := t.TempDir()
	want(t, a.do("PUT", "/api/admin/backups/folder", map[string]any{"path": usb}, nil), 200)
	idle(t, s)
	if _, err := s.destNow(ctx, kindFolder); err != nil {
		t.Fatal(err)
	}
	p, err := s.st.Placement(ctx, recID)
	if err != nil {
		t.Fatal(err)
	}
	recName := localKey(recID, ext, p.LocalToken)
	photoName := mOrig(photoID, "jpg")
	files := map[string]store.BackupFile{}
	rows, err := s.st.BackupFiles(ctx, folderDest)
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range rows {
		files[f.Class+"/"+f.Name] = f
	}
	got, ok := files["recordings/"+recName]
	if !ok {
		t.Fatalf("the remote-only recording is not in the backup: %v", keysOf(files))
	}
	if _, ok := files["media/"+photoName]; !ok {
		t.Fatalf("the remote-only photo is not in the backup: %v", keysOf(files))
	}
	if got.Bytes != int64(len(data)) || got.SHA256 != fmt.Sprintf("%x", sha256Of(data)) {
		t.Fatalf("recording backed up as %d bytes %s", got.Bytes, got.SHA256)
	}
	// Byte for byte from the backup folder alone.
	var plain bytes.Buffer
	if err := openFolderObject(t, s, usb, got.Obj, &plain); err != nil || !bytes.Equal(plain.Bytes(), data) {
		t.Fatalf("the recording in the backup differs: %v", err)
	}
	// Incremental: nothing to fetch the second time.
	before := len(objectFiles(t, usb))
	if _, err := s.destNow(ctx, kindFolder); err != nil {
		t.Fatal(err)
	}
	if n := len(objectFiles(t, usb)); n != before {
		t.Fatalf("second run wrote %d objects", n-before)
	}

	res := s.destCheckNow(ctx, kindFolder)
	if !res.OK || res.Recordings == nil || res.Recordings.Originals < 2 || len(res.Recordings.Bad) != 0 {
		t.Fatalf("Hersteltest with remote-only originals: %+v %+v", res, res.Recordings)
	}
	// A lost copy of the remote-only recording is named with its band.
	for _, f := range objectFiles(t, usb) {
		if strings.Contains(f, got.Obj) {
			if err := os.Remove(f); err != nil {
				t.Fatal(err)
			}
		}
	}
	res = s.destCheckNow(ctx, kindFolder)
	if res.OK || res.Recordings == nil {
		t.Fatalf("a lost original passed: %+v", res)
	}
	named := false
	for _, f := range res.Recordings.Bad {
		named = named || f.Name == recName && f.Issue == "missing" && f.Band == band
	}
	if !named {
		t.Fatalf("lost original not named: %+v", res.Recordings.Bad)
	}
	// The failed test starts a run, which fetches it again; then the test
	// passes.
	idle(t, s)
	if res = s.destCheckNow(ctx, kindFolder); !res.OK {
		t.Fatalf("after the repair: %+v %+v", res, res.Recordings)
	}
}

// idle waits for the folder's background run to end.
func idle(t *testing.T, s *server) {
	t.Helper()
	for end := time.Now().Add(10 * time.Second); s.backups.busy(kindFolder); {
		if time.Now().After(end) {
			t.Fatal("the folder's background run did not end")
		}
		time.Sleep(20 * time.Millisecond)
	}
}

func keysOf[V any](m map[string]V) []string {
	out := []string{}
	for k := range m {
		out = append(out, k)
	}
	return out
}

// openFolderObject decrypts one object of a backup folder.
func openFolderObject(t *testing.T, s *server, folder, id string, w io.Writer) error {
	t.Helper()
	k, err := s.backupKey(false)
	if err != nil {
		return err
	}
	f, err := os.Open(backupdir.ObjectPath(folder, id))
	if err != nil {
		return err
	}
	defer f.Close()
	_, _, err = dbbackup.OpenObject(f, k, w)
	return err
}

// A video whose only copy is at Frameworks is downloaded into the backup;
// a photo original without a placed copy gets its digest recorded by the
// first backup, so Hersteltest checks it too and names one whose content
// changed.
func TestBackupFrameworksAndRecordedDigests(t *testing.T) {
	ctx := t.Context()
	tick := backupTick
	backupTick = time.Hour
	t.Cleanup(func() { backupTick = tick })
	f := fwfake.New()
	conn, err := dbtest.Open(ctx, filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	mdir := filepath.Join(t.TempDir(), "media")
	h := New(conn, WithRecordings(t.TempDir(), 1<<20), WithMedia(mdir, 0, 0, ""), func(s *server) { s.fw.transport = f }).(Handler)
	defer h.Close()
	s := h.jobs.s
	c := store.FWConfig{Endpoint: fwfake.Endpoint, Prefix: "ak-" + fw.RandomID() + "-"}
	if err := s.fwCheck(ctx, c, "abc", "connect", store.CLI); err != nil {
		t.Fatal(err)
	}
	nightExec(t, s.st, `UPDATE plans SET video=1`)
	ws, _ := s.st.CreateWorkspace(ctx, "Wolven")
	other, _ := s.st.CreateWorkspace(ctx, "Kraaien")
	if err := os.MkdirAll(mdir, 0o700); err != nil {
		t.Fatal(err)
	}
	raw := bytes.Repeat([]byte("original"), 600000)
	vid := addTestVideo(t, s, ws, raw)
	setVideoTarget(t, s, ws, "frameworks", true)
	for end := time.Now().Add(10 * time.Second); ; {
		s.fwTick(ctx)
		if p, err := s.st.MediaPlacement(ctx, vid); err == nil && p.Remote && !p.Local && p.Target == store.FWTarget {
			break
		}
		if time.Now().After(end) {
			t.Fatal("video not only at Frameworks", f.Calls)
		}
		time.Sleep(20 * time.Millisecond)
	}
	photoBytes := bytes.Repeat([]byte("photo-original"), 100)
	photo := nightExec(t, s.st, `INSERT INTO media(workspace_id,day,part,kind,name,size,state,ext,created_at,updated_at)
 VALUES(?,'2026-12-01','avond','photo','Solo',?,'ready','jpg',1,1)`, other, len(photoBytes))
	photoFile := s.media.Path(mOrig(photo, "jpg"))
	if err := os.WriteFile(photoFile, photoBytes, 0o600); err != nil {
		t.Fatal(err)
	}
	usb := t.TempDir()
	k, err := s.backupKey(true)
	if err != nil {
		t.Fatal(err)
	}
	if err := backupdir.Init(usb, k, time.Now().Unix()); err != nil {
		t.Fatal(err)
	}
	if err := s.st.SetBackupFolder(ctx, store.CLI, usb); err != nil {
		t.Fatal(err)
	}
	good := nightExec(t, s.st, `INSERT INTO media(workspace_id,day,part,kind,name,size,state,ext,created_at,updated_at)
 VALUES(?,'2026-12-01','avond','photo','Groep',?,'ready','jpg',1,1)`, other, len(photoBytes))
	if err := os.WriteFile(s.media.Path(mOrig(good, "jpg")), photoBytes, 0o600); err != nil {
		t.Fatal(err)
	}
	// The first photo's content changes on this server while the very first
	// backup runs, after its snapshot was taken: Hersteltest of that first
	// backup already names it against the digest the snapshot carries.
	backupAfterSnapshot = func() {
		changed := bytes.Repeat([]byte("PHOTO-original"), 100)
		if err := os.WriteFile(photoFile, changed, 0o600); err != nil {
			t.Error(err)
		}
		later := time.Now().Add(time.Minute)
		os.Chtimes(photoFile, later, later)
	}
	t.Cleanup(func() { backupAfterSnapshot = nil })
	if _, err := s.destNow(ctx, kindFolder); err != nil {
		t.Fatal(err)
	}
	backupAfterSnapshot = nil
	rows, _ := s.st.BackupFiles(ctx, folderDest)
	files := map[string]store.BackupFile{}
	for _, r := range rows {
		files[r.Class+"/"+r.Name] = r
	}
	got, ok := files["media/"+mOrig(vid, "mp4")]
	if !ok {
		t.Fatalf("the Frameworks-only video is not in the backup: %v", keysOf(files))
	}
	var plain bytes.Buffer
	if err := openFolderObject(t, s, usb, got.Obj, &plain); err != nil || !bytes.Equal(plain.Bytes(), raw) {
		t.Fatalf("the video in the backup differs: %v", err)
	}
	res := s.destCheckNow(ctx, kindFolder)
	idle(t, s)
	if res.Recordings == nil || res.Recordings.Originals < 3 || res.Recordings.Verified < 2 {
		t.Fatalf("the first backup's Hersteltest does not check the video and the photos: %+v %+v", res, res.Recordings)
	}
	named := false
	for _, b := range res.Recordings.Bad {
		named = named || b.Name == "media/"+mOrig(photo, "jpg") && b.Issue == "digest_mismatch" && b.Band == "Kraaien"
	}
	if res.OK || !named || len(res.Recordings.Bad) != 1 {
		t.Fatalf("the changed photo not named by the first backup's Hersteltest: %+v %+v", res, res.Recordings)
	}
}

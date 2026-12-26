package server

import (
	"bytes"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
	"github.com/stronk-dev/akkoord/internal/machine"
	"github.com/stronk-dev/akkoord/internal/store"
)

const videoRoute = "/api/admin/video-placement"

func videoRuleFor(t *testing.T, a *client, band int64, policy string, small, temporary bool) {
	t.Helper()
	var report videoReport
	want(t, a.do("GET", videoRoute, nil, &report), 200)
	in := map[string]any{"rev": report.Rev, "band": band, "policy": policy, "small": small, "temporary": temporary, "preview": true}
	var review struct {
		Plan   string
		Backup bool
	}
	want(t, a.do("PUT", videoRoute, in, &review), 200)
	if review.Plan == "" {
		t.Fatal("missing video review")
	}
	in["preview"], in["plan"] = false, review.Plan
	if review.Backup {
		want(t, a.do("PUT", videoRoute, in, nil), 409)
		in["backup"] = true
	}
	want(t, a.do("PUT", videoRoute, in, nil), 200)
	want(t, a.do("PUT", videoRoute, in, nil), 409)
}

func TestVideoPlacement(t *testing.T) {
	ctx := t.Context()
	bucket := &fakeBucket{}
	remote, stop := bucket.serve(t)
	defer stop()
	conn, err := dbtest.Open(ctx, filepath.Join(t.TempDir(), "app.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	dir := t.TempDir()
	h := New(conn, WithRecordings(t.TempDir(), 1<<20), WithS3(remote), WithMedia(dir, 0, 0, "")).(Handler)
	defer h.Close()
	ts := httptest.NewServer(h)
	defer ts.Close()
	s := h.jobs.s
	ws, _ := s.st.CreateWorkspace(ctx, "Test")
	other, _ := s.st.CreateWorkspace(ctx, "Andere band")
	a := joined(t, ts, s.st, ws, "Anna")
	b := joined(t, ts, s.st, other, "Bas")
	makeAdmin(t, s.st, a)
	want(t, b.do("GET", videoRoute, nil, nil), 404)
	want(t, b.do("PUT", videoRoute, map[string]any{"policy": "s3"}, nil), 404)
	var report videoReport
	want(t, a.do("GET", videoRoute, nil, &report), 200)
	if report.Default.Policy != "follow" || report.Target != "s3" || report.Default.Temporary || !report.Default.Small {
		t.Fatal(report)
	}
	want(t, a.do("PUT", videoRoute, map[string]any{"rev": report.Rev, "policy": "worker", "preview": true}, nil), 409)
	const night = "n2026-12-12_avond_0"
	video := upload(t, a, night, "video", movFile(), nil)
	photo := upload(t, a, night, "photo", photoJPEG(t, 48, 64, 1), nil)
	second := upload(t, b, night, "video", movFile(), nil)
	otherClip := movFile()
	otherClip[len(otherClip)-1]++
	unsafe := upload(t, a, night, "unclean", otherClip, nil)
	if _, err := conn.Exec("UPDATE media SET warn='meta' WHERE id=?", unsafe.ID); err != nil {
		t.Fatal(err)
	}
	clip, err := s.st.MediaByID(ctx, ws, video.ID)
	if err != nil {
		t.Fatal(err)
	}
	original := filepath.Join(dir, mOrig(video.ID, clip.Ext))
	raw, err := os.ReadFile(original)
	if err != nil || bytes.Contains(raw, []byte("GPS")) {
		t.Fatal("missing clean original", err)
	}
	place := func(id int64) store.MediaPlacement {
		p, err := s.st.MediaPlacement(ctx, id)
		if err != nil {
			t.Fatal(err)
		}
		return p
	}
	until := func(label string, ok func() bool) {
		t.Helper()
		for end := time.Now().Add(6 * time.Second); time.Now().Before(end); time.Sleep(20 * time.Millisecond) {
			if ok() {
				return
			}
		}
		t.Fatalf("%s: %+v", label, place(video.ID))
	}
	bucket.corrupt.Store(true)
	videoRuleFor(t, a, ws, "s3", true, false)
	until("rejected corrupt read-back", func() bool {
		var n int
		return conn.QueryRow("SELECT failures FROM jobs WHERE media_id=? AND kind='storage'", video.ID).Scan(&n) == nil && n > 0
	})
	if p := place(video.ID); p.Remote || !p.Local {
		t.Fatal("trusted a corrupt object", p)
	}
	if got, err := os.ReadFile(original); err != nil || !bytes.Equal(got, raw) {
		t.Fatal("lost the original")
	}
	bucket.corrupt.Store(false)
	videoRuleFor(t, a, ws, "s3+local", true, false)
	until("verified second copy", func() bool { p := place(video.ID); return p.Remote && p.Local })
	if len(bucket.all()) != 1 || place(photo.ID).Key != "" || place(second.ID).Key != "" || place(unsafe.ID).Key != "" {
		t.Fatal("moved another band's video, a photo or an unsafe original")
	}
	videoRuleFor(t, a, ws, "s3", true, false)
	until("external only", func() bool { p := place(video.ID); return p.Remote && !p.Local })
	want(t, a.do("GET", videoRoute, nil, &report), 200)
	if report.Remote != int64(len(raw)) || report.Exceptions != 1 || report.Kept != 1 {
		t.Fatal(report)
	}
	code, body, _ := a.raw("GET", video.Src["o"], nil, map[string]string{"Range": "bytes=2-10"})
	if code != 206 || !bytes.Equal(body, raw[2:11]) {
		t.Fatal("remote range", code)
	}
	// The server-wide rule must leave a band's explicit override in place.
	videoRuleFor(t, a, 0, "local", true, false)
	if place(video.ID).Policy != "s3" {
		t.Fatal("overrode a band")
	}
	videoRuleFor(t, a, ws, "", false, false)
	until("restored", func() bool { p := place(video.ID); return p.Local && p.Key == "" })
	if got, err := os.ReadFile(original); err != nil || !bytes.Equal(got, raw) {
		t.Fatal("bad restore")
	}
	if err := os.WriteFile(original, []byte("damaged"), 0600); err != nil {
		t.Fatal(err)
	}
	s.cleanRetiredMedia(ctx)
	if len(bucket.all()) != 1 {
		t.Fatal("deleted last verified copy")
	}
	if err := os.WriteFile(original, raw, 0600); err != nil {
		t.Fatal(err)
	}
	s.cleanRetiredMedia(ctx)
	if len(bucket.all()) != 0 {
		t.Fatal("did not retire verified remote")
	}
	// A recording move includes photos, excluding independently placed video.
	picture, err := s.st.MediaByID(ctx, ws, photo.ID)
	if err != nil {
		t.Fatal(err)
	}
	plan, err := s.st.PreviewPlacement(ctx, s.target, ws, "local+s3")
	if err != nil || plan.Media.Bytes != picture.Size {
		t.Fatalf("photo move %+v %v", plan.Media, err)
	}
	want(t, a.do("PUT", "/api/admin/storage", map[string]any{"band": ws, "policy": "local+s3"}, nil), 200)
	if place(photo.ID).Policy != "local+s3" || place(video.ID).Policy != "local" {
		t.Fatal("recording policy crossed into video")
	}
	videoRuleFor(t, a, ws, "follow", true, false)
	if place(video.ID).Policy != "local+s3" {
		t.Fatal("follow ignored band recording policy")
	}
}

func TestVideoCache(t *testing.T) {
	ctx := t.Context()
	ts, st, dir := setupMedia(t, 64<<20, 0)
	ws, _ := st.CreateWorkspace(ctx, "Test")
	a := joined(t, ts, st, ws, "Anna")
	makeAdmin(t, st, a)
	videoRuleFor(t, a, 0, "local", false, true)
	v := upload(t, a, "n2026-12-12_avond_0", "video", movFile(), nil)
	if keep, low := st.VideoCopies(ctx, v.ID); keep || low {
		t.Fatal("created on-demand copies before first play")
	}
	code, _, _ := a.raw("GET", v.Src["s"], nil, nil)
	if code != 200 {
		t.Fatal(code)
	}
	if keep, low := st.VideoCopies(ctx, v.ID); !keep || low {
		t.Fatal("ignored first play or 480p switch")
	}
	if _, err := st.DB.Exec("UPDATE media SET video_used_at=unixepoch()-31*86400,poster=1,stream='copy',low_copy=1 WHERE id=?", v.ID); err != nil {
		t.Fatal(err)
	}
	s := server{st: st, media: localMedia{dir}}
	for _, name := range []string{mLow(v.ID), mStream(v.ID), mPoster(v.ID)} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte("derived"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	s.expireVideoCopies(ctx)
	it, err := st.MediaByID(ctx, ws, v.ID)
	if err != nil || it.LowCopy || it.Stream != "" || it.Poster {
		t.Fatal("stale playback files", it, err)
	}
	if s.media.Size(mLow(v.ID)) != 0 || s.media.Size(mStream(v.ID)) != 0 || s.media.Size(mPoster(v.ID)) != 0 || s.media.Size(mOrig(v.ID, it.Ext)) == 0 {
		t.Fatal("wrong cache eviction")
	}
}

func TestVideoWorker(t *testing.T) {
	ctx := t.Context()
	t.Setenv("AKKOORD_S3_ENDPOINT", "")
	r := machineSetup(t, WithRecordings(t.TempDir(), 8<<20), WithMedia(t.TempDir(), 0, 0, ""), WithStorageWorker(t.TempDir()))
	s := r.link.s
	dir := t.TempDir()
	lanes := &machine.Lanes{Store: machine.StoreConfig{Root: filepath.Join(dir, "pool"), BudgetMiB: 32}}
	_, enrolled := r.startWith(r.code("kelder"), dir, func(c *machine.Config) { c.Lanes = lanes.Run })
	id := <-enrolled
	r.duty(id, "class:recordings", true, 200)
	r.until("verified inventory", func() bool { return s.vaultReport().Ready })
	ws, _ := s.st.CreateWorkspace(ctx, "Band")
	a := joined(t, r.ts, s.st, ws, "Anna")
	makeAdmin(t, s.st, a)
	videoRuleFor(t, a, ws, "worker+local", true, false)
	v := upload(t, a, "n2026-12-12_avond_0", "video", movFile(), nil)
	r.until("on shared storage", func() bool {
		p, _ := s.st.MediaPlacement(ctx, v.ID)
		return p.Local && p.Remote && p.Target == s.target
	})
	r.duty(id, "class:recordings", false, 409)
	videoRuleFor(t, a, ws, "worker", true, false)
	r.until("only on worker", func() bool { p, _ := s.st.MediaPlacement(ctx, v.ID); return !p.Local && p.Remote })
	videoRuleFor(t, a, ws, "local", true, false)
	r.until("back on this server", func() bool { p, _ := s.st.MediaPlacement(ctx, v.ID); return p.Local && p.Key == "" })
	r.duty(id, "class:recordings", false, 409)
	s.cleanRetiredMedia(ctx)
	s.returnSweep(ctx)
	if s.classHolder("recordings") != "" {
		t.Fatal("the storage duty remained after all verified copies returned")
	}
}

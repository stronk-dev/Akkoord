package server

import (
	"bytes"
	"errors"
	"io"
	"os"
	"strings"
	"testing"

	fw "github.com/stronk-dev/akkoord/internal/frameworks"
	"github.com/stronk-dev/akkoord/internal/frameworks/fwfake"
	"github.com/stronk-dev/akkoord/internal/store"
)

func videoConnector(t *testing.T) (*server, *fwfake.Fake, int64) {
	t.Helper()
	ctx := t.Context()
	s := &server{st: fwTestStore(t), media: localMedia{t.TempDir()}}
	s.initSpotify()
	f := fwfake.New()
	s.fw.transport = f
	c := store.FWConfig{Endpoint: fwfake.Endpoint, Prefix: "ak-" + fw.RandomID() + "-"}
	if err := s.fwCheck(ctx, c, "abc", "connect", store.CLI); err != nil {
		t.Fatal(err)
	}
	ws, err := s.st.CreateWorkspace(ctx, "Test")
	if err != nil {
		t.Fatal(err)
	}
	nightExec(t, s.st, `UPDATE plans SET video=1`)
	return s, f, ws
}

func setVideoTarget(t *testing.T, s *server, ws int64, policy string, delivery bool) store.PlacementPlan {
	t.Helper()
	ctx := t.Context()
	v := store.VideoPolicy{Policy: policy, Delivery: delivery}
	r, e := s.st.VideoReport(ctx, s.target)
	if e != nil {
		t.Fatal(e)
	}
	p, e := s.st.PreviewVideo(ctx, s.target, ws, r.Rev, v)
	if e != nil {
		t.Fatal(e)
	}
	if e = s.st.SetVideoPolicy(ctx, store.CLI, ws, r.Rev, v, p); e != nil {
		t.Fatal(e)
	}
	return p
}

func addTestVideo(t *testing.T, s *server, ws int64, data []byte) int64 {
	t.Helper()
	id := nightExec(t, s.st, `INSERT INTO media(workspace_id,day,part,kind,name,size,state,ext,created_at,updated_at)
 VALUES(?,'2026-12-01','avond','video','Private title',?,'ready','mp4',1,1)`, ws, len(data))
	if e := os.WriteFile(s.media.Path(mOrig(id, "mp4")), data, 0600); e != nil {
		t.Fatal(e)
	}
	return id
}

func TestFWVideoOriginal(t *testing.T) {
	ctx := t.Context()
	s, f, ws := videoConnector(t)
	raw := bytes.Repeat([]byte("original"), 600000)
	id := addTestVideo(t, s, ws, raw)
	original := s.media.Path(mOrig(id, "mp4"))
	other, _ := s.st.CreateWorkspace(ctx, "Another")
	addTestVideo(t, s, other, raw)
	dirty := addTestVideo(t, s, ws, raw)
	nightExec(t, s.st, "UPDATE media SET warn='meta' WHERE id=?", dirty)
	setVideoTarget(t, s, ws, "frameworks", true)
	s.fwTick(ctx)
	var key string
	for id, o := range f.Objects {
		if !strings.HasPrefix(o.Name, "ak-") || strings.Contains(o.Name, "Private") || !f.Uploads[id].Keep || !f.Uploads[id].Protected || !f.Uploads[id].Complete {
			t.Fatal("unprotected or identifiable upload")
		}
		key = id
	}
	if key == "" {
		v, act, err := s.st.NextFWVideo(ctx)
		t.Fatal("no upload", act, v, err, f.Calls)
	}
	if p, err := s.st.MediaPlacement(ctx, id); err != nil || p.Remote || !p.Local {
		t.Fatal("premature receipt", p, err)
	}
	s.fwTick(ctx)
	if p, err := s.st.MediaPlacement(ctx, id); err != nil || !p.Remote || p.Local || p.Target != "frameworks" {
		t.Fatal("missing verified copy", p, err, f.Calls)
	}
	if _, e := os.Stat(original); !os.IsNotExist(e) {
		t.Fatal("local original retained", e)
	}
	it, e := s.st.MediaByID(ctx, ws, id)
	if e != nil {
		t.Fatal(e)
	}
	if s.mview(&viewer{id: 10, tier: store.TierLid}, it).FWExpires == 0 || s.mview(&viewer{id: 11, tier: store.TierInvaller}, it).FWExpires != 0 {
		t.Fatal("wrong warning audience", it.FWExpiry)
	}
	s.fwTick(ctx)
	if len(f.Objects) != 1 {
		t.Fatal("other band or unclean file uploaded")
	}
	file, e := s.mediaOriginal(ctx, it)
	if e != nil {
		t.Fatal(e)
	}
	got, e := io.ReadAll(file)
	file.Close()
	if e != nil || !bytes.Equal(got, raw) {
		t.Fatal("download changed")
	}
	c, _ := s.st.Frameworks(ctx)
	if err := s.fwDisconnect(ctx, c, store.CLI); !errors.Is(err, store.ErrBadChoice) {
		t.Fatal("disconnect before restore", err)
	}
	if err := s.st.SetFrameworks(ctx, store.CLI, false); err != nil {
		t.Fatal(err)
	}
	if _, err := s.mediaOriginal(ctx, it); err == nil {
		t.Fatal("paused provider still served remote original")
	}
	if err := s.st.SetFrameworks(ctx, store.CLI, true); err != nil {
		t.Fatal(err)
	}
	p := setVideoTarget(t, s, ws, "local", false)
	if p.ToLocal != int64(len(raw)) {
		t.Fatal("no restore space review", p)
	}
	f.Corrupt = true
	s.fwTick(ctx)
	if len(f.Objects) != 1 || s.media.Size(mOrig(id, "mp4")) != 0 {
		t.Fatal("damaged read-back retired original")
	}
	f.Corrupt = false
	nightExec(t, s.st, "UPDATE media SET fw_retry=0")
	s.fwTick(ctx)
	got, e = os.ReadFile(original)
	if e != nil || !bytes.Equal(got, raw) {
		t.Fatal("restore failed", e)
	}
	s.fwTick(ctx)
	if len(f.Objects) != 0 {
		t.Fatal("restore left remote original")
	}
}

func TestFWVideoRetentionAndDelivery(t *testing.T) {
	ctx := t.Context()
	s, f, ws := videoConnector(t)
	id := addTestVideo(t, s, ws, []byte("original"))
	setVideoTarget(t, s, ws, "local", true)
	s.fwTick(ctx)
	if len(f.Objects) != 0 {
		t.Fatal("private tray delivered")
	}
	nightExec(t, s.st, "UPDATE media SET shared_at=1,stream='orig' WHERE id=?", id)
	if !s.st.FWNeedsCopy(ctx, id) {
		t.Fatal("browser-ready original was not scheduled for a separate delivery copy")
	}
	if err := os.WriteFile(s.media.Path(mStream(id)), []byte("1080p"), 0600); err != nil {
		t.Fatal(err)
	}
	nightExec(t, s.st, "UPDATE media SET stream='copy' WHERE id=?", id)
	s.fwTick(ctx)
	s.fwTick(ctx)
	if len(f.Uploads) != 1 {
		t.Fatal("missing delivery", f.Calls)
	}
	if v, ok := s.st.FWPlayable(ctx, id); !ok || v.Role != "delivery" {
		t.Fatal("delivery copy not playable")
	}
	for _, u := range f.Uploads {
		if u.Keep || string(u.Data) != "1080p" {
			t.Fatal("delivery contained original")
		}
	}
	if p, e := s.st.MediaPlacement(ctx, id); e != nil || p.Remote || !p.Local {
		t.Fatal("delivery counted as receipt", e, p)
	}
	nightExec(t, s.st, "UPDATE media SET shared_at=NULL WHERE id=?", id)
	s.fwTick(ctx)
	s.fwTick(ctx)
	if len(f.Objects) != 0 {
		t.Fatal("delivery survived sharing withdrawal")
	}
	setVideoTarget(t, s, ws, "frameworks+local", false)
	s.fwTick(ctx)
	if len(f.Objects) != 0 {
		t.Fatal("private tray mirrored")
	}
	nightExec(t, s.st, "UPDATE media SET shared_at=1 WHERE id=?", id)
	f.Corrupt = true
	s.fwTick(ctx)
	s.fwTick(ctx)
	if p, e := s.st.MediaPlacement(ctx, id); e != nil || p.Remote || !p.Local {
		t.Fatal("corrupt original accepted", e, p)
	}
	f.Corrupt = false
	nightExec(t, s.st, "UPDATE fw_objects SET due=0")
	nightExec(t, s.st, "UPDATE media SET fw_retry=0")
	s.fwTick(ctx)
	s.fwTick(ctx)
	s.fwTick(ctx)
	if p, e := s.st.MediaPlacement(ctx, id); e != nil || !p.Remote || !p.Local {
		t.Fatal("dual copy not restored", p, e, f.Calls)
	}
	nightExec(t, s.st, "DELETE FROM media WHERE id=?", id)
	s.fwTick(ctx)
	if len(f.Objects) != 0 {
		t.Fatal("source deletion did not remove the provider copy")
	}
}

func TestFWVideoFences(t *testing.T) {
	ctx := t.Context()
	s, f, ws := videoConnector(t)
	id := addTestVideo(t, s, ws, []byte("original"))
	setVideoTarget(t, s, ws, "frameworks", true)
	nightExec(t, s.st, "UPDATE plans SET video=0")
	s.fwTick(ctx)
	if len(f.Uploads) > 0 {
		t.Fatal("disabled band sent video")
	}
	nightExec(t, s.st, "UPDATE plans SET video=1,frameworks_gb=1")
	nightExec(t, s.st, "UPDATE media SET fw_retry=0")
	nightExec(t, s.st, `INSERT INTO fw_objects(workspace_id,kind,remote_id,remote_name,state,bytes,created_at,changed_at) VALUES(?,'vod','fixture','fixture','ready',1073741824,1,1)`, ws)
	s.fwTick(ctx)
	if len(f.Uploads) > 0 {
		t.Fatal("quota exceeded")
	}
	nightExec(t, s.st, "DELETE FROM fw_objects WHERE remote_name='fixture'")
	nightExec(t, s.st, "UPDATE media SET fw_retry=0")
	s.fwTick(ctx)
	if len(f.Uploads) != 1 {
		t.Fatal("eligible upload missing")
	}
	setVideoTarget(t, s, ws, "local", false)
	s.fwTick(ctx)
	p, err := s.st.MediaPlacement(ctx, id)
	if err != nil || p.Remote || !p.Local {
		t.Fatal("pending policy change applied stale receipt", err, p)
	}
	if s.media.Size(mOrig(id, "mp4")) == 0 {
		t.Fatal("stale upload removed source")
	}
	nightExec(t, s.st, "UPDATE fw_objects SET due=0")
	s.fwTick(ctx)
	if len(f.Objects) != 0 {
		t.Fatal("stale upload not retired")
	}
	setVideoTarget(t, s, ws, "frameworks", true)
	s.fwTick(ctx)
	if err := os.WriteFile(s.media.Path(mOrig(id, "mp4")), []byte("changed!"), 0600); err != nil {
		t.Fatal(err)
	}
	s.fwTick(ctx)
	p, err = s.st.MediaPlacement(ctx, id)
	if err != nil || p.Remote || !p.Local {
		t.Fatal("source changed while processing", err, p)
	}
}

func TestFWVideoReview(t *testing.T) {
	ctx := t.Context()
	f := fwfake.New()
	ts, st := setupWith(t, WithMedia(t.TempDir(), 0, 0, ""), func(s *server) { s.fw.transport = f })
	ws, _ := st.CreateWorkspace(ctx, "Test")
	a := joined(t, ts, st, ws, "Noor")
	makeAdmin(t, st, a)
	var report videoReport
	want(t, a.do("GET", videoRoute, nil, &report), 200)
	in := map[string]any{"rev": report.Rev, "policy": "frameworks", "delivery": true, "preview": true}
	want(t, a.do("PUT", videoRoute, in, nil), 409)
	c, _ := st.Frameworks(ctx)
	want(t, a.do("POST", "/api/admin/frameworks", map[string]any{"action": "connect", "rev": c.Rev, "endpoint": fwfake.Endpoint, "token": "fixture"}, nil), 200)
	var preview struct {
		Plan   string
		Backup bool
		Sole   bool `json:"sole_fw"`
		Days   int  `json:"fw_days"`
	}
	want(t, a.do("PUT", videoRoute, in, &preview), 200)
	if !preview.Backup || !preview.Sole || preview.Days != 30 {
		t.Fatal("missing free retention review", preview)
	}
	in["preview"], in["plan"] = false, preview.Plan
	want(t, a.do("PUT", videoRoute, in, nil), 409)
	in["backup"] = true
	in["delivery"] = false
	want(t, a.do("PUT", videoRoute, in, nil), 409)
	in["delivery"] = true
	want(t, a.do("PUT", videoRoute, in, nil), 200)
	c, _ = st.Frameworks(ctx)
	want(t, a.do("POST", "/api/admin/frameworks", map[string]any{"action": "disconnect", "rev": c.Rev, "confirm": true}, nil), 409)
	videoRuleFor(t, a, 0, "local", true, false)
	want(t, a.do("POST", "/api/admin/frameworks", map[string]any{"action": "disconnect", "rev": c.Rev, "confirm": true}, nil), 200)
}

func TestFWVideoDetachedOriginal(t *testing.T) {
	ctx := t.Context()
	s, f, ws := videoConnector(t)
	owner := nightExec(t, s.st, "INSERT INTO accounts DEFAULT VALUES")
	id := addTestVideo(t, s, ws, []byte("original"))
	nightExec(t, s.st, "UPDATE media SET owner_account=? WHERE id=?", owner, id)
	setVideoTarget(t, s, ws, "frameworks", true)
	s.fwTick(ctx)
	s.fwTick(ctx)
	receipt, e := s.st.MediaPlacement(ctx, id)
	if e != nil || receipt.Local || !receipt.Remote {
		t.Fatal("missing verified original", e, receipt)
	}
	// The owner retains a private item on leaving the band. It must not be
	// deleted with that workspace, or keep the connector locked forever.
	nightExec(t, s.st, "UPDATE media SET workspace_id=NULL WHERE id=?", id)
	nightExec(t, s.st, "DELETE FROM workspaces WHERE id=?", ws)
	if _, e := s.st.MediaByID(ctx, ws, id); e == nil {
		t.Fatal("band can still read detached media")
	}
	s.fwTick(ctx)
	s.fwTick(ctx)
	got, e := os.ReadFile(s.media.Path(mOrig(id, "mp4")))
	if e != nil || string(got) != "original" || len(f.Objects) > 0 {
		t.Fatal("detached original was not safely restored", e)
	}
}

package server

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/http/httptest"
	"os"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Frameworks gone for good (M52 R2-9): while the tenant answers, Loskoppelen
// brings video home and giving up is refused. Once it no longer answers,
// the admin sees per band what lived only there, gives it up, each band's
// lids (and only lids) get one notice, a musician whose own stream
// recording was lost gets one in their own bell, video kept here as well
// stays, and the connector is forgotten without a request to the tenant.
func TestFWGiveUp(t *testing.T) {
	ctx := t.Context()
	s, f, ws := videoConnector(t)
	s.jobs, s.hub = &jobRunner{s: s, ctx: ctx}, newHub()
	raw := bytes.Repeat([]byte("original"), 600000)
	gone := addTestVideo(t, s, ws, raw)
	other, _ := s.st.CreateWorkspace(ctx, "Elders")
	kept := addTestVideo(t, s, other, raw)
	setVideoTarget(t, s, ws, "frameworks", true)
	s.fwTick(ctx)
	s.fwTick(ctx)
	if p, err := s.st.MediaPlacement(ctx, gone); err != nil || p.Local || p.Target != "frameworks" {
		t.Fatal("setup: not only at Frameworks", p, err)
	}
	lid := nightExec(t, s.st, `INSERT INTO members(workspace_id, display_name, tier, created_at) VALUES (?, 'Noor', 'lid', 1)`, ws)
	inv := nightExec(t, s.st, `INSERT INTO members(workspace_id, display_name, tier, created_at) VALUES (?, 'Bas', 'invaller', 1)`, ws)
	elsewhere := nightExec(t, s.st, `INSERT INTO members(workspace_id, display_name, tier, created_at) VALUES (?, 'Kim', 'lid', 1)`, other)
	streamer := nightExec(t, s.st, `INSERT INTO accounts DEFAULT VALUES`)
	nightExec(t, s.st, `INSERT INTO live_streams(streamer,workspace_id,audience,record,chat,session,replay,rights,notice,trial,encoder,state,created_at,seen_at,archive_state)
 VALUES(?,?,'band',1,1,0,'none',0,0,0,0,'ended',1,1,'fetch')`, streamer, ws)
	musician := nightExec(t, s.st, `INSERT INTO accounts(username) VALUES ('mira')`)
	nightExec(t, s.st, `INSERT INTO musician_cards(account_id,name,updated_at) VALUES(?,'Mira Muzikant',1)`, musician)
	nightExec(t, s.st, `INSERT INTO live_streams(streamer,workspace_id,audience,record,chat,session,replay,rights,notice,trial,encoder,state,created_at,seen_at,archive_state)
 VALUES(?,NULL,'public',1,1,0,'none',0,0,0,0,'ended',1,1,'fetch')`, musician)

	c, _ := s.st.Frameworks(ctx)
	if err := s.fwGiveUp(ctx, c, store.CLI); !errors.Is(err, errFWReachable) {
		t.Fatal("gave up while Frameworks works", err)
	}
	// The tenant stops answering: three failed checks.
	f.Fail = 401
	nightExec(t, s.st, `UPDATE fw_connector SET failures=3, issue='auth', rev=rev+1`)
	c, _ = s.st.Frameworks(ctx)
	rec := httptest.NewRecorder()
	s.fwView(rec, httptest.NewRequest("GET", "/api/admin/frameworks", nil))
	var view struct {
		Lost []store.FWLost `json:"lost"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &view); err != nil || len(view.Lost) != 2 || view.Lost[1].Band != 0 || view.Lost[1].Name != "Mira Muzikant" || view.Lost[1].Streams != 1 || view.Lost[0].Band != ws || view.Lost[0].Name != "Test" || view.Lost[0].Videos != 1 || view.Lost[0].Streams != 1 {
		t.Fatalf("lost list %s %v", rec.Body, err)
	}
	if bytes.Contains(rec.Body.Bytes(), []byte("Private title")) {
		t.Fatal("a title in the lost list")
	}
	if err := s.fwGiveUp(ctx, store.FWConfig{Rev: c.Rev - 1, Endpoint: c.Endpoint, Failures: 3}, store.CLI); !errors.Is(err, store.ErrStale) {
		t.Fatal("stale give up", err)
	}
	calls := len(f.Calls)
	if err := s.fwGiveUp(ctx, c, store.CLI); err != nil {
		t.Fatal(err)
	}
	if len(f.Calls) > calls+1 {
		t.Fatal("more than one probe at a gone tenant", f.Calls[calls:])
	}
	if _, err := s.st.MediaByID(ctx, ws, gone); !errors.Is(err, store.ErrNotFound) {
		t.Fatal("given-up video still listed", err)
	}
	if _, err := s.st.MediaByID(ctx, other, kept); err != nil {
		t.Fatal("video kept here removed", err)
	}
	if _, err := os.Stat(s.media.Path(mOrig(kept, "mp4"))); err != nil {
		t.Fatal("local original removed", err)
	}
	c, _ = s.st.Frameworks(ctx)
	if c.Endpoint != "" || len(c.Secret) != 0 || c.Failures != 0 {
		t.Fatal("connector not forgotten", c)
	}
	var left, policies, streams int
	s.st.DB.QueryRow(`SELECT count(*) FROM fw_objects WHERE state<>'gone'`).Scan(&left)
	s.st.DB.QueryRow(`SELECT count(*) FROM video_policies WHERE policy LIKE 'frameworks%' OR delivery`).Scan(&policies)
	s.st.DB.QueryRow(`SELECT count(*) FROM live_streams WHERE archive_state IN ('fetch','placing')`).Scan(&streams)
	if left != 0 || policies != 0 || streams != 0 {
		t.Fatal("left behind", left, policies, streams)
	}
	notices := func(id int64) []store.Notice {
		ns, err := s.st.Notices(ctx, store.Member{ID: id, Workspace: store.Workspace{ID: map[int64]int64{lid: ws, inv: ws, elsewhere: other}[id]}})
		if err != nil {
			t.Fatal(err)
		}
		var out []store.Notice
		for _, n := range ns {
			if n.Kind == "videoweg" {
				out = append(out, n)
			}
		}
		return out
	}
	if ns := notices(lid); len(ns) != 1 || ns[0].Count != 2 || ns[0].What != "1:1" || ns[0].Path != "/opnames" {
		t.Fatalf("lid notice %+v", ns)
	}
	if len(notices(inv)) != 0 || len(notices(elsewhere)) != 0 {
		t.Fatal("notice beyond the band's lids")
	}
	if a := alertOf(store.BandNotice{Notice: notices(lid)[0], HomeSlug: "test"}); a == nil || a.Kind != "requests" || !bytes.Contains([]byte(a.Body), []byte("2 video")) {
		t.Fatalf("alert %+v", a)
	}
	own, err := s.st.AccountNotices(ctx, musician)
	if err != nil {
		t.Fatal(err)
	}
	var mine []store.BandNotice
	for _, n := range own {
		if n.Kind == "scene-videoweg" {
			mine = append(mine, n)
		}
	}
	if len(mine) != 1 || mine[0].Count != 1 || mine[0].What != "0:1" || mine[0].Path != "/ik/opnames" {
		t.Fatalf("musician notice %+v", mine)
	}
	if a := alertOf(mine[0]); a == nil || a.Kind != "requests" || !bytes.Contains([]byte(a.Body), []byte("eigen video")) || bytes.Contains([]byte(a.Body), []byte("Mira")) {
		t.Fatalf("musician alert %+v", a)
	}
	if ns, _ := s.st.AccountNotices(ctx, streamer); len(ns) != 0 {
		t.Fatal("the band's streamer got a musician notice", ns)
	}
	var logged int
	s.st.DB.QueryRow(`SELECT count(*) FROM admin_log WHERE action='frameworks' AND target='gave up'`).Scan(&logged)
	if logged != 1 {
		t.Fatal("not in the audit log")
	}
}

// With nothing waiting at Frameworks, a failing connector is checked less
// and less often (rule 5: poll only while something is pending), up to six
// hours; with something pending, every minute.
func TestFWRecheckBackoff(t *testing.T) {
	ctx := t.Context()
	s, _, ws := videoConnector(t)
	c := store.FWConfig{Failures: 3}
	if got := s.fwRecheckAfter(ctx, c); got != 60 {
		t.Fatal("first wait", got)
	}
	c.Failures = 5
	if got := s.fwRecheckAfter(ctx, c); got != 240 {
		t.Fatal("doubling", got)
	}
	c.Failures = 40
	if got := s.fwRecheckAfter(ctx, c); got != 6*3600 {
		t.Fatal("cap", got)
	}
	acct := nightExec(t, s.st, `INSERT INTO accounts DEFAULT VALUES`)
	nightExec(t, s.st, `INSERT INTO live_streams(streamer,workspace_id,audience,record,chat,session,replay,rights,notice,trial,encoder,state,created_at) VALUES(?,?,'band',0,1,0,'none',0,0,0,0,'live',1)`, acct, ws)
	if got := s.fwRecheckAfter(ctx, c); got != 60 {
		t.Fatal("a live stream waits a minute", got)
	}
	nightExec(t, s.st, `UPDATE live_streams SET state='ended'`)
	nightExec(t, s.st, `INSERT INTO fw_objects(workspace_id,kind,remote_id,remote_name,state,created_at,changed_at) VALUES(?,'vod','r1','ak-x-vod-1','deleting',1,1)`, ws)
	if got := s.fwRecheckAfter(ctx, c); got != 60 {
		t.Fatal("pending work waits a minute", got)
	}
}

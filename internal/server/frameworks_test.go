package server

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"

	fw "github.com/stronk-dev/akkoord/internal/frameworks"
	"github.com/stronk-dev/akkoord/internal/frameworks/fwfake"
	"github.com/stronk-dev/akkoord/internal/store"
)

func fwTestStore(t *testing.T) *store.Store {
	conn, err := dbtest.Open(t.Context(), filepath.Join(t.TempDir(), "fw.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	return &store.Store{DB: conn}
}

func TestFrameworksAdmin(t *testing.T) {
	ctx := t.Context()
	fake := fwfake.New()
	ts, st := setupWith(t, func(s *server) { s.fw.transport = fake })
	ws, _ := st.CreateWorkspace(ctx, "De Poolster")
	a, b := joined(t, ts, st, ws, "Noor"), joined(t, ts, st, ws, "Lars")
	makeAdmin(t, st, a)
	const path = "/api/admin/frameworks"
	const secret = "private-fake-token"
	want(t, b.do("GET", path, nil, nil), 404)
	want(t, b.do("POST", path, map[string]any{"action": "connect", "token": secret}, nil), 404)
	c, _ := st.Frameworks(ctx)
	if c.On || c.Ready() || len(fake.Calls) != 0 {
		t.Fatal("not off by default")
	}
	run := func(action, token string, confirm bool, expected int) {
		t.Helper()
		var out json.RawMessage
		want(t, a.do("POST", path, map[string]any{"action": action, "endpoint": fwfake.Endpoint, "token": token, "rev": c.Rev, "confirm": confirm}, &out), expected)
		if bytes.Contains(out, []byte(secret)) || bytes.Contains(out, []byte("PRIVATE KEY")) {
			t.Fatal("credentials in admin response")
		}
		var err error
		c, err = st.Frameworks(ctx)
		if err != nil {
			t.Fatal(err)
		}
	}
	run("connect", "bad", false, 400)
	run("connect", "unverified", false, 200)
	if c.On || c.Verified || c.Issue != "unverified" || len(fake.Keys) != 0 {
		t.Fatal("unverified account enabled")
	}
	run("connect", secret, false, 200)
	if !c.Ready() || len(fake.Keys) != 1 || len(c.Secret) == 0 || bytes.Contains(c.Secret, []byte(secret)) || bytes.Contains(c.Secret, []byte("PRIVATE KEY")) {
		t.Fatal("credentials not sealed")
	}
	if _, p := a.page("/privacy"); !strings.Contains(p, "Video en live via Frameworks") {
		t.Fatal("missing disclosure")
	}
	for _, p := range []string{path, "/api/admin/settings-export"} {
		data := medRaw(t, a, "GET", p, nil)
		if strings.Contains(data, secret) || strings.Contains(data, c.Prefix) || strings.Contains(data, "PRIVATE KEY") {
			t.Fatal("private config in", p)
		}
	}
	var old string
	for id := range fake.Keys {
		old = id
	}
	run("rotate", "", false, 200)
	if len(fake.Keys) != 1 || fake.Keys[old].ID != "" {
		t.Fatal("old key not revoked")
	}
	fake.Objects["orphan"] = fw.Object{ID: "orphan", Name: c.Prefix + "vod-2", Kind: "vod", Bytes: 300}
	fake.Objects["other"] = fw.Object{ID: "other", Name: "ak-other-vod-2", Kind: "vod"}
	run("check", "", false, 200)
	if c.Orphans != 1 || c.OrphanBytes != 300 {
		t.Fatal("inventory count")
	}
	run("off", "", false, 200)
	if c.On || len(fake.Keys) != 1 || len(fake.Objects) != 2 {
		t.Fatal("off deleted content")
	}
	if _, p := a.page("/privacy"); strings.Contains(p, "Video en live via Frameworks") {
		t.Fatal("disclosure while off")
	}
	run("on", "", false, 200)
	if !c.Ready() {
		t.Fatal("resume")
	}
	run("disconnect", "", false, 400)
	run("disconnect", "", true, 200)
	if !c.Disconnecting || c.On {
		t.Fatal("cleanup not queued")
	}
}

// Manual clock steps on a server with no scheduler. The queue lives on
// disk, not in this handler or a running worker.
func TestFrameworksLifecycle(t *testing.T) {
	ctx := t.Context()
	st := fwTestStore(t)
	f := fwfake.New()
	srv := &server{st: st}
	srv.initSpotify()
	srv.fw.transport = f
	c := store.FWConfig{Endpoint: fwfake.Endpoint, Prefix: "ak-" + fw.RandomID() + "-"}
	if err := srv.fwCheck(ctx, c, "abc", "connect", store.CLI); err != nil {
		t.Fatal(err)
	}
	c, _ = st.Frameworks(ctx)
	ws, _ := st.CreateWorkspace(ctx, "De Poolster")
	ev := nightExec(t, st, `INSERT INTO events(workspace_id,day,part,kind,place) VALUES(?,'2026-12-01','avond','optreden','Zaal')`, ws)
	id, err := st.TrackFW(ctx, store.FWObject{Workspace: ws, Event: ev, Kind: "stream", Remote: "s1", Name: c.Prefix + "stream-1", Seconds: 5400})
	if err != nil {
		t.Fatal(err)
	}
	f.Objects["s1"] = fw.Object{ID: "s1", Kind: "stream", Name: c.Prefix + "stream-1"}
	if err := srv.fwCheck(ctx, c, "", "rotate", store.CLI); err != nil || len(f.Keys) != 1 {
		t.Fatal("rotation with an existing object", err)
	}
	f.Fail = 503
	for i := 0; i < 3; i++ {
		nightExec(t, st, "UPDATE fw_objects SET due=0")
		srv.fwTick(ctx)
	}
	c, _ = st.Frameworks(ctx)
	if c.Failures != 3 || c.Ready() {
		t.Fatal("breaker did not open", c.Failures)
	}
	calls := len(f.Calls)
	srv.fwTick(ctx)
	if len(f.Calls) != calls {
		t.Fatal("failed connection probed early")
	}
	f.Fail = 0
	nightExec(t, st, "UPDATE fw_connector SET checked_at=0")
	srv.fwTick(ctx)
	c, _ = st.Frameworks(ctx)
	if !c.Ready() {
		t.Fatal("no recovery")
	}
	srv = &server{st: st, box: srv.box}
	srv.fw.transport = f
	nightExec(t, st, "UPDATE fw_objects SET due=0")
	srv.fwTick(ctx)
	rows, err := st.FWObjects(ctx, false)
	if err != nil || len(rows) != 1 || rows[0].State != "ready" {
		t.Fatal("pending not resumed", err)
	}
	usage, err := st.FWUsage(ctx)
	if err != nil || len(usage) != 1 || usage[0].Seconds != 5400 || usage[0].Workspace != ws {
		t.Fatal("usage missing", err)
	}
	exported, err := st.BandData(ctx, ws)
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(exported.Docs["frameworks"])
	if bytes.Contains(raw, []byte(c.Prefix)) || !bytes.Contains(raw, []byte("ready")) {
		t.Fatal("wrong export")
	}
	nightExec(t, st, "DELETE FROM events WHERE id=?", ev)
	f.Fail = 503
	srv.fwTick(ctx)
	rows, _ = st.FWObjects(ctx, false)
	if len(rows) != 1 || rows[0].State != "deleting" || rows[0].Attempts == 0 {
		t.Fatal("lost deletion after outage")
	}
	f.Fail = 0
	delete(f.Objects, "s1")
	nightExec(t, st, "UPDATE fw_objects SET due=0")
	srv.fwTick(ctx)
	var state string
	st.DB.QueryRow("SELECT state FROM fw_objects WHERE id=?", id).Scan(&state)
	if state != "gone" {
		t.Fatal("remote NotFound did not settle deletion", state)
	}
	nightExec(t, st, "UPDATE fw_objects SET changed_at=0")
	if err = st.PurgeFW(ctx); err != nil {
		t.Fatal(err)
	}
	var n int
	st.DB.QueryRow("SELECT count(*) FROM fw_objects").Scan(&n)
	if n != 0 {
		t.Fatal("audit row not retired")
	}
}

func TestFrameworksDisconnect(t *testing.T) {
	ctx := t.Context()
	st := fwTestStore(t)
	f := fwfake.New()
	srv := &server{st: st}
	srv.initSpotify()
	srv.fw.transport = f
	c := store.FWConfig{Endpoint: fwfake.Endpoint, Prefix: "ak-" + fw.RandomID() + "-"}
	if err := srv.fwCheck(ctx, c, "abc", "connect", store.CLI); err != nil {
		t.Fatal(err)
	}
	c, _ = st.Frameworks(ctx)
	ws, _ := st.CreateWorkspace(ctx, "De Maan")
	acc := nightExec(t, st, "INSERT INTO accounts DEFAULT VALUES")
	for _, o := range []store.FWObject{
		{Account: acc, Kind: "vod", Name: c.Prefix + "vod-one", Remote: "one", OnlyCopy: true},
		{Workspace: ws, Kind: "vod", Name: c.Prefix + "vod-two", Remote: "two"},
	} {
		if _, err := st.TrackFW(ctx, o); err != nil {
			t.Fatal(err)
		}
		f.Objects[o.Remote] = fwObject(o)
	}
	f.Objects["other"] = fw.Object{ID: "other", Name: "other", Kind: "vod"}
	if err := srv.fwDisconnect(ctx, c, store.CLI); err != store.ErrBadChoice {
		t.Fatal("removed last copy", err)
	}
	nightExec(t, st, "UPDATE fw_objects SET only_copy=0")
	nightExec(t, st, "DELETE FROM accounts WHERE id=?", acc)
	nightExec(t, st, "DELETE FROM workspaces WHERE id=?", ws)
	rows, _ := st.FWObjects(ctx, false)
	if len(rows) != 2 || rows[0].State != "deleting" || rows[1].State != "deleting" {
		t.Fatal("account or workspace cleanup lost")
	}
	if err := srv.fwDisconnect(ctx, c, store.CLI); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 3; i++ {
		srv.fwTick(ctx)
	}
	c, _ = st.Frameworks(ctx)
	if len(c.Secret) > 0 || c.Endpoint != "" || len(f.Keys) != 0 || len(f.Objects) != 1 || f.Objects["other"].Name != "other" {
		t.Fatal("cleanup escaped prefix or left credentials")
	}
}

func TestFrameworksPrivateMedia(t *testing.T) {
	ctx := t.Context()
	ts, st := setupWith(t)
	ws, _ := st.CreateWorkspace(ctx, "De Poolster")
	other, _ := st.CreateWorkspace(ctx, "Nieuwe Maan")
	a := joined(t, ts, st, ws, "Noor")
	uid := meID(a)
	acc := makeAdmin(t, st, a)
	// A private video is visible only in its uploader's export.
	id := nightExec(t, st, `INSERT INTO media(workspace_id,day,part,uploader_id,owner_account,kind,size,state,created_at,updated_at)
 VALUES(?,'2026-12-01','avond',?,?,'video',42,'ready',1,1)`, ws, uid, acc)
	c := store.FWConfig{Prefix: "ak-test-", On: true, Verified: true, Rotated: 1, Secret: []byte("sealed")}
	if err := st.SaveFrameworks(ctx, c, store.CLI, ""); err != nil {
		t.Fatal(err)
	}
	o := store.FWObject{Workspace: other, Media: id, Name: c.Prefix + "vod-1", Kind: "vod", Remote: "remote"}
	if _, err := st.TrackFW(ctx, o); err != store.ErrNotFound {
		t.Fatal("cross-band registration", err)
	}
	o.Workspace = ws
	if _, err := st.TrackFW(ctx, o); err != nil {
		t.Fatal(err)
	}
	personal, err := st.MyData(ctx, acc)
	if err != nil {
		t.Fatal(err)
	}
	own, _ := json.Marshal(personal.Docs["frameworks"])
	if !bytes.Contains(own, []byte("media_id")) || bytes.Contains(own, []byte("remote")) {
		t.Fatal("personal export")
	}
	for _, band := range []int64{ws, other} {
		b, err := st.BandData(ctx, band)
		if err != nil || len(b.Docs["frameworks"].([]map[string]any)) != 0 {
			t.Fatal("private item in band export", err)
		}
	}
	nightExec(t, st, "UPDATE media SET shared_at=2 WHERE id=?", id)
	b, err := st.BandData(ctx, ws)
	if err != nil || len(b.Docs["frameworks"].([]map[string]any)) != 1 {
		t.Fatal("shared item missing", err)
	}
	nightExec(t, st, "DELETE FROM media WHERE id=?", id)
	rows, err := st.FWObjects(ctx, false)
	if err != nil || len(rows) != 1 || rows[0].State != "deleting" {
		t.Fatal("media deletion not queued", err)
	}
}

func TestFrameworksPinnedFile(t *testing.T) {
	ctx := t.Context()
	file := filepath.Join(t.TempDir(), "token")
	if err := os.WriteFile(file, []byte("operator-token\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := WithFrameworks("", file, false); err == nil {
		t.Fatal("unpinned file token")
	}
	opt, err := WithFrameworks(fwfake.Endpoint, file, false)
	if err != nil {
		t.Fatal(err)
	}
	st := fwTestStore(t)
	srv := &server{st: st}
	srv.initSpotify()
	opt(srv)
	fake := fwfake.New()
	srv.fw.transport = fake
	c := store.FWConfig{Endpoint: "https://another.example/graphql", Prefix: "ak-" + fw.RandomID() + "-"}
	if err = srv.fwCheck(ctx, c, "", "connect", store.CLI); err == nil || len(fake.Calls) != 0 {
		t.Fatal("file token sent elsewhere")
	}
	c.Endpoint = fwfake.Endpoint
	if err = srv.fwCheck(ctx, c, "", "connect", store.CLI); err != nil {
		t.Fatal(err)
	}
	c, _ = st.Frameworks(ctx)
	if !c.Ready() {
		t.Fatal("pinned file connection")
	}
	_, k, err := srv.fwClient(c, "")
	if err != nil || k.Token != "" {
		t.Fatal("file token stored in database")
	}
}

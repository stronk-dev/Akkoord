package server

import (
	"context"
	"errors"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

func nightExec(t *testing.T, st *store.Store, q string, args ...any) int64 {
	t.Helper()
	res, err := st.DB.Exec(q, args...)
	if err != nil {
		t.Fatal(err)
	}
	id, err := res.LastInsertId()
	if err != nil {
		t.Fatal(err)
	}
	return id
}

func checkLocation(t *testing.T, c *client, old, key string) {
	t.Helper()
	var location nightLocation
	want(t, c.do("GET", "/api/sessions/resolve?key="+old, nil, &location), 200)
	n, ok := store.ParseNight(key)
	if !ok || location.Key != key || location.Event != n.Event {
		t.Fatalf("bookmark %s returned %+v, want %s", old, location, key)
	}
}

func TestNightLink(t *testing.T) {
	ctx := context.Background()
	ts, st, _ := setupMedia(t, 64<<20, 0, "none", "none")
	ws, _ := st.CreateWorkspace(ctx, "First")
	other, _ := st.CreateWorkspace(ctx, "Second")
	a, b, x := joined(t, ts, st, ws, "Anna"), joined(t, ts, st, ws, "Bas"), joined(t, ts, st, other, "Else")
	g := newClient(t, ts.URL)
	inviteAs(t, a, b, g, "aanhang", "Kim")
	aid, bid := meID(a), meID(b)
	const day = "2026-12-10"
	const key = "n2026-12-10_avond_0"
	const rec = `INSERT INTO recordings(workspace_id,day,part,uploaded_by,size,state,visibility,chapters_json)
 VALUES(?,?,'avond',?,64,'published',?,?)`
	private := nightExec(t, st, rec, ws, day, aid, "private", `[{"title":"Private riff"}]`)
	shared := nightExec(t, st, rec, ws, day, bid, "band", `[{"title":"Shared riff"}]`)
	foreign := nightExec(t, st, rec, other, day, meID(x), "band", "[]")
	home := nightExec(t, st, `INSERT INTO recordings(workspace_id,day,part,uploaded_by,size,kind) VALUES(?,?,'avond',?,42,'home')`, ws, day, bid)
	photo := nightExec(t, st, `INSERT INTO media(workspace_id,day,part,uploader_id,kind,size,state,shared_at,created_at,updated_at)
 VALUES(?,?,'avond',?,'photo',42,'ready',1,1,1)`, ws, day, aid)
	nightExec(t, st, `INSERT INTO media_nights(workspace_id,day,part,aanhang,cover_id) VALUES(?,?,'avond',1,?)`, ws, day, photo)
	nightExec(t, st, `INSERT INTO judge_progress(member_id,night,take_key) VALUES(?,?,'current')`, aid, key)
	nightExec(t, st, `INSERT INTO notices(member_id,kind,day,what,created_at,read_at) VALUES(?,'judge',?,?,1,2)`, bid, day, key)
	if err := st.ArchiveNight(ctx, ws, key, bid, true); err != nil {
		t.Fatal(err)
	}
	old, err := st.Recording(ctx, ws, shared)
	if err != nil {
		t.Fatal(err)
	}
	req := map[string]string{"key": key, "kind": "repetitie", "place": "Studio", "time": "19:30", "title": "Jam"}
	want(t, g.do("POST", "/api/sessions/link", req, nil), 403)
	var result nightLocation
	want(t, b.do("POST", "/api/sessions/link", req, &result), 201)
	n := store.Night{Day: day, Part: "avond", Event: result.Event}
	if result.Event <= 0 || result.Key != n.Key() {
		t.Fatalf("bad location %+v", result)
	}
	for _, c := range []*client{a, b, g} {
		checkLocation(t, c, key, n.Key())
	}
	checkLocation(t, x, key, key)
	want(t, a.do("POST", "/api/sessions/link", req, nil), 409)
	var p plan
	want(t, a.do("GET", dec, nil, &p), 200)
	if len(p.Events) != 1 || p.Events[0].Start != "19:30" || p.Events[0].Note != "Jam" || p.Events[0].Place != "Studio" || p.Events[0].State != "bevestigd" {
		t.Fatalf("plan %+v", p.Events)
	}
	for _, id := range []int64{shared, private} {
		item, err := st.Recording(ctx, ws, id)
		if err != nil || item.Event != n.Event || item.Rev != 2 {
			t.Fatalf("recording %+v %v", item, err)
		}
	}
	want(t, b.do("GET", "/api/recordings/"+itoa(private), nil, nil), 404)
	want(t, a.do("GET", "/api/recordings/"+itoa(private), nil, nil), 200)
	if _, err := st.UpdateRecording(ctx, ws, bid, old.Rev, old, store.Levels{}); !errors.Is(err, store.ErrStale) {
		t.Fatalf("stale edit %v", err)
	}
	var kept bool
	if err := st.DB.QueryRow(`SELECT
 (SELECT count(*) FROM recordings WHERE id IN (?,?) AND event_id IS NULL)=2 AND
 (SELECT count(*) FROM recording_revisions WHERE recording_id=? AND band=0)=2 AND
 EXISTS(SELECT 1 FROM archived_nights WHERE workspace_id=? AND night=? AND archived_by=?) AND
 EXISTS(SELECT 1 FROM judge_progress WHERE member_id=? AND night=? AND take_key='current') AND
 EXISTS(SELECT 1 FROM notices WHERE member_id=? AND kind='judge' AND what=? AND read_at=2)`,
		foreign, home, private, ws, n.Key(), bid, aid, n.Key(), bid, n.Key()).Scan(&kept); err != nil || !kept {
		t.Fatalf("bookkeeping and scope %v %v", kept, err)
	}
	settings, err := st.NightSettings(ctx, ws, n)
	if err != nil || !settings.Aanhang || settings.Cover != photo {
		t.Fatalf("night settings %+v %v", settings, err)
	}
	if err := st.SetNightAanhang(ctx, ws, n, false, bid); err != nil {
		t.Fatal(err)
	}
	checkLocation(t, g, key, key)
	played, err := st.PlayedLog(ctx, ws, store.PlayedFilter{Event: n.Event})
	if err != nil || len(played) != 1 || len(played[0].Items) != 1 || played[0].Items[0].Title != "Shared riff" {
		t.Fatalf("played %+v %v", played, err)
	}
	if err := st.DeleteEvent(ctx, store.Member{ID: bid, Workspace: store.Workspace{ID: ws}}, n.Event, p.Events[0].Rev); err != nil {
		t.Fatal(err)
	}
	checkLocation(t, a, key, key)
	if err := st.DB.QueryRow(`SELECT EXISTS(SELECT 1 FROM archived_nights WHERE workspace_id=? AND night=?)
 AND EXISTS(SELECT 1 FROM judge_progress WHERE member_id=? AND night=?)
 AND EXISTS(SELECT 1 FROM notices WHERE member_id=? AND kind='judge' AND what=?)
 AND NOT EXISTS(SELECT 1 FROM night_links WHERE event_id=?)`, ws, key, aid, key, bid, key, n.Event).Scan(&kept); err != nil || !kept {
		t.Fatalf("deleting an event should detach the session %v %v", kept, err)
	}
}

func TestNightLinkPrivate(t *testing.T) {
	ctx := context.Background()
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(ctx, "First")
	a, b := joined(t, ts, st, ws, "Anna"), joined(t, ts, st, ws, "Bas")
	const key = "n2026-12-10__0"
	insert := func(member int64) int64 {
		return nightExec(t, st, `INSERT INTO media(workspace_id,day,uploader_id,size,created_at,updated_at) VALUES(?,'2026-12-10',?,5,1,1)`, ws, member)
	}
	photo := insert(meID(a))
	req := map[string]string{"key": key, "kind": "optreden"}
	want(t, a.do("POST", "/api/sessions/link", req, nil), 400)
	req["part"] = "middag"
	want(t, b.do("POST", "/api/sessions/link", req, nil), 404)
	var location nightLocation
	want(t, a.do("POST", "/api/sessions/link", req, &location), 201)
	want(t, b.do("POST", "/api/sessions/link", req, nil), 404)
	checkLocation(t, b, key, key)
	checkLocation(t, a, key, location.Key)
	moved, err := st.MediaByID(ctx, ws, photo)
	if err != nil || moved.Night.Part != "middag" || moved.Night.Event != location.Event || moved.SharedAt != 0 || moved.State != "uploading" {
		t.Fatalf("tray %+v %v", moved, err)
	}
	// A later loose upload does not silently inherit this appointment or
	// become invisible behind its redirect. Only its uploader sees it.
	fresh := insert(meID(b))
	checkLocation(t, b, key, key)
	checkLocation(t, a, key, location.Key)
	item, err := st.MediaByID(ctx, ws, fresh)
	if err != nil || item.Night.Key() != key {
		t.Fatalf("fresh upload %+v %v", item, err)
	}
	var second nightLocation
	want(t, b.do("POST", "/api/sessions/link", req, &second), 201)
	checkLocation(t, b, key, second.Key)
	checkLocation(t, a, key, location.Key)
}

func TestNightLinkRollback(t *testing.T) {
	ctx := context.Background()
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(ctx, "First")
	a := joined(t, ts, st, ws, "Anna")
	nightExec(t, st, `INSERT INTO recordings(workspace_id,day,part,uploaded_by,size,state) VALUES(?,'2026-12-10','avond',?,5,'draft')`, ws, meID(a))
	nightExec(t, st, `INSERT INTO media(workspace_id,day,part,uploader_id,size,created_at,updated_at) VALUES(?,'2026-12-10','avond',?,5,1,1)`, ws, meID(a))
	nightExec(t, st, `CREATE TRIGGER reject_move BEFORE UPDATE OF event_id ON recordings BEGIN SELECT RAISE(ABORT,'test rollback'); END`)
	req := map[string]string{"key": "n2026-12-10_avond_0", "kind": "repetitie"}
	want(t, a.do("POST", "/api/sessions/link", req, nil), 500)
	var clean bool
	err := st.DB.QueryRow(`SELECT NOT EXISTS(SELECT 1 FROM events) AND NOT EXISTS(SELECT 1 FROM night_links)
 AND NOT EXISTS(SELECT 1 FROM planner_changes WHERE event_kind IS NOT NULL)
 AND NOT EXISTS(SELECT 1 FROM recording_revisions) AND NOT EXISTS(SELECT 1 FROM media WHERE event_id<>0)`).Scan(&clean)
	if err != nil || !clean {
		t.Fatalf("partial conversion %v %v", clean, err)
	}
}

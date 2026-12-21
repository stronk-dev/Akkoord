package server

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func publicJam(t *testing.T) (*broadcastFixture, publisher, string) {
	t.Helper()
	f := broadcastSetup(t)
	WithMedia(t.TempDir(), 1<<28, 1<<29, "")(f.s)
	f.exec("UPDATE accounts SET probation_off=unixepoch()")
	want(t, f.host.do("PUT", "/api/band/page", map[string]any{"region": "utrecht", "public": map[string]bool{"on": true, "gigs": true, "takes": true}}, nil), 200)
	id := itoa(f.event)
	want(t, f.host.do("PUT", "/api/scene/events/"+id, map[string]any{"visibility": "hub", "kind": "jam", "region": "utrecht", "address": "Kerkstraat 12", "blurb": "Open podium", "instruments": map[string]int{"gitaar": 2}, "public": true}, nil), 200)
	want(t, f.host.do("PUT", "/api/live/events/"+id, map[string]any{"enabled": true, "audience": "public", "record": true, "replay": "30d"}, nil), 200)
	q := map[string]any{"event": f.event, "audience": "public", "record": true, "replay": "30d", "rights": true, "notice": true}
	p := f.create(q)
	if len(f.s.publicLiveRows(t.Context(), 0, 0)) != 0 {
		t.Fatal("listed before first signal")
	}
	f.fake.Signal(true, 2)
	f.poll(p.ID, "live")
	rows, err := f.st.PublicLive(t.Context(), 0, 0, "", true)
	if err != nil || len(rows) != 1 {
		t.Fatalf("public jam candidates: %v %v", rows, err)
	}
	return f, p, rows[0].Key
}

func TestPublicLiveAndReplay(t *testing.T) {
	f, p, key := publicJam(t)
	ctx := t.Context()
	before := len(f.fake.Calls)
	for _, scope := range [][2]int64{{0, 0}, {f.ws, 0}, {0, f.event}, {f.ws, f.event}} {
		rows := f.s.publicLiveRows(ctx, scope[0], scope[1])
		if len(rows) != 1 || rows[0].Title != "De Poolster" || rows[0].Replay || rows[0].Date != time.Now().Format(time.DateOnly) {
			t.Fatalf("discovery: %+v", rows)
		}
	}
	if len(f.s.publicLiveRows(ctx, f.other, 0)) != 0 {
		t.Fatal("cross-band discovery")
	}
	path := "/api/kijken/" + key
	var detail map[string]any
	want(t, f.guest.do("GET", path, nil, &detail), 200)
	if detail["title"] != "De Poolster" || detail["url"] != nil || detail["event"] != nil || detail["account"] != nil || len(f.fake.Calls) != before {
		t.Fatal("passive publication exposed private data or contacted the provider")
	}
	var info struct {
		LiveNotice    bool `json:"live_notice"`
		LiveRecording bool `json:"live_recording"`
	}
	want(t, f.visitor.do("GET", "/api/scene/events/"+itoa(f.event), nil, &info), 200)
	if !info.LiveNotice || !info.LiveRecording {
		t.Fatalf("missing signup warning: %+v", info)
	}
	agenda, err := f.st.SceneAgenda(ctx, account(f.visitor), time.Now().Format(time.DateOnly), true)
	if err != nil || len(agenda) != 1 || !agenda[0].LiveNotice || !agenda[0].LiveRecording {
		t.Fatalf("missing agenda warning %+v %v", agenda, err)
	}
	for _, protocol := range []string{"HLS", "WHEP"} {
		var g publicLiveGrant
		want(t, f.guest.do("POST", path+"/play?protocol="+protocol, nil, &g), 200)
		u, e := url.Parse(g.URL)
		if e != nil || u.Host != "playback.test" || !strings.HasPrefix(u.Path, "/"+strings.ToLower(protocol)+"/") || u.Query().Get("fwjwt") == "" || g.Replay || g.Expires <= time.Now().Unix() {
			t.Fatal("invalid grant")
		}
	}
	f.exec("INSERT INTO person_blocks(account_id,blocked_account,created_at) VALUES(?,?,unixepoch())", account(f.host), account(f.visitor))
	want(t, f.visitor.do("POST", path+"/play", nil, nil), 404)
	want(t, f.visitor.do("POST", p.path()+"/play", nil, nil), 404)
	want(t, f.host.do("POST", p.path()+"/stop", nil, nil), 200)
	f.s.fwTick(ctx) // final DVR status
	var replay publicLiveGrant
	want(t, f.guest.do("POST", path+"/play", nil, &replay), 200)
	if !replay.Replay || replay.Parts != 1 || !strings.Contains(replay.URL, "fwjwt=") {
		t.Fatal("missing replay")
	}
	want(t, f.guest.do("POST", path+"/play?part=1", nil, nil), 400)
	want(t, f.guest.do("POST", path+"/play?protocol=WHEP", nil, nil), 400)
	want(t, f.guest.do("POST", p.path()+"/play", nil, nil), 404)
	f.exec("UPDATE social_events SET public=0 WHERE event_id=?", f.event)
	want(t, f.guest.do("POST", path+"/play", nil, nil), 404)
	f.exec("UPDATE social_events SET public=1 WHERE event_id=?", f.event)
	f.exec("UPDATE live_streams SET replay_until=1 WHERE id=?", p.ID)
	want(t, f.guest.do("POST", path+"/play", nil, nil), 404)
	f.exec("UPDATE live_streams SET replay_until=unixepoch()+3600 WHERE id=?", p.ID)
	want(t, f.visitor.do("DELETE", p.path()+"/replay", nil, nil), 404)
	want(t, f.host.do("DELETE", p.path()+"/replay", nil, nil), 204)
	want(t, f.guest.do("POST", path+"/play", nil, nil), 404)
	if rows := f.s.publicLiveRows(ctx, f.ws, 0); len(rows) != 0 {
		t.Fatalf("replay survived withdrawal: %+v", rows)
	}
	var gen int
	if err := f.st.DB.QueryRow("SELECT aud_gen FROM fw_objects WHERE kind='dvr' AND state='ready' AND aud_due IS NULL").Scan(&gen); err != nil || gen != 1 {
		t.Fatalf("DVR should be protected and still available for private archival: %v", err)
	}
}

func TestPublicLivePublishedVideo(t *testing.T) {
	f, p, _ := publicJam(t)
	ctx := t.Context()
	want(t, f.host.do("POST", p.path()+"/stop", nil, nil), 200)
	f.s.fwTick(ctx) // final DVR status
	id := addTestVideo(t, f.s, f.ws, []byte("original"))
	if err := os.WriteFile(f.s.media.Path(mStream(id)), []byte("1080p"), 0600); err != nil {
		t.Fatal(err)
	}
	f.exec("UPDATE media SET stream='copy',owner_account=?,uploader_id=?,source_stream=? WHERE id=?", account(f.host), meID(f.host), p.ID, id)
	path := "/api/media/" + itoa(id) + "/public"
	var status publicVideoStatus
	want(t, f.host.do("GET", path, nil, &status), 200)
	if !status.Replay || status.CanPublish || status.Ready || status.On {
		t.Fatalf("unexpected private status %+v", status)
	}
	publish := map[string]any{"on": true, "rights": true}
	want(t, f.host.do("PUT", path, publish, nil), 403)
	f.exec("UPDATE media SET shared_at=1 WHERE id=?", id)
	want(t, f.visitor.do("GET", path, nil, nil), 404)
	want(t, f.host.do("PUT", path, map[string]any{"on": true}, nil), 403)
	want(t, f.host.do("PUT", path, publish, &status), 200)
	if !status.On || status.Ready || status.Rev != 1 {
		t.Fatalf("publication %+v", status)
	}
	want(t, f.host.do("PUT", path, publish, nil), 409)
	f.s.fwTick(ctx)
	f.s.fwTick(ctx)
	want(t, f.host.do("GET", path, nil, &status), 200)
	if !status.Ready || !strings.HasPrefix(status.Path, "/kijken/") {
		t.Fatalf("not ready %+v", status)
	}
	if _, ok := f.st.FWPlayable(ctx, id); ok {
		t.Fatal("changed the operator's private delivery policy")
	}
	want(t, f.host.do("PUT", path, map[string]any{"rev": status.Rev}, nil), 400)
	old := "/api" + status.Path
	want(t, f.guest.do("POST", old+"/play", nil, nil), 200)
	want(t, f.host.do("DELETE", path+"/replay", nil, nil), 204)
	want(t, f.guest.do("POST", old+"/play", nil, nil), 200)
	want(t, f.host.do("PUT", path, map[string]any{"on": false, "rev": status.Rev}, nil), 200)
	want(t, f.guest.do("POST", old+"/play", nil, nil), 404)
	if data, err := os.ReadFile(f.s.media.Path(mOrig(id, "mp4"))); err != nil || string(data) != "original" {
		t.Fatal("original lost")
	}
	var gen int
	if err := f.st.DB.QueryRow("SELECT aud_gen FROM fw_objects WHERE media_id=? AND aud_due IS NULL", id).Scan(&gen); err != nil || gen != 1 {
		t.Fatalf("edge audience did not change: %v", err)
	}
	publish["rev"] = 2
	want(t, f.host.do("PUT", path, publish, &status), 200)
	want(t, f.guest.do("POST", old+"/play", nil, nil), 404)
	if !status.Ready || old == "/api"+status.Path {
		t.Fatal("reused an old link")
	}
	f.exec("UPDATE media SET shared_at=NULL WHERE id=?", id)
	want(t, f.guest.do("POST", "/api"+status.Path+"/play", nil, nil), 404)
}

func TestPublicLiveRenewal(t *testing.T) {
	f, p, key := publicJam(t)
	path := "/api/kijken/" + key + "/play"
	old := p.path() + "/play"
	r := httptest.NewRequest("POST", path, nil)
	r.AddCookie(&http.Cookie{Name: sessionCookie, Value: "gone"})
	if _, ok := f.s.publicLiveFor(r, key); ok {
		t.Fatal("stale signed-in session fell back to anonymous")
	}
	f.exec("INSERT INTO mod_hidden(kind,target_id,at) VALUES('band',?,unixepoch())", f.ws)
	want(t, f.guest.do("POST", path, nil, nil), 404)
	want(t, f.guest.do("POST", old, nil, nil), 404)
	f.exec("DELETE FROM mod_hidden WHERE kind='band' AND target_id=?", f.ws)
	f.exec("UPDATE social_events SET public=0 WHERE event_id=?", f.event)
	want(t, f.guest.do("POST", path, nil, nil), 404)
	want(t, f.guest.do("POST", old, nil, nil), 404)
	f.exec("UPDATE social_events SET public=1 WHERE event_id=?", f.event)
	// The successful grants on both paths also consume the same IP budget.
	want(t, f.guest.do("POST", path, nil, nil), 200)
	want(t, f.guest.do("POST", old, nil, nil), 200)
	// Allow a minute boundary during the loop.
	for i := 0; i < perIP*2; i++ {
		minute := time.Now().Unix() / 60
		if f.guest.do("POST", path, nil, nil) == 429 && f.guest.do("POST", old, nil, nil) == 429 && minute == time.Now().Unix()/60 {
			return
		}
	}
	t.Fatal("legacy and public grant paths do not share the rate limit")
}

func TestPublicLiveHome(t *testing.T) {
	f := broadcastSetup(t)
	ctx := t.Context()
	if _, err := f.st.SaveCard(ctx, account(f.host), store.MusicianCard{Name: "Solist", On: true}); err != nil {
		t.Fatal(err)
	}
	p := f.create(map[string]any{"audience": "public", "rights": true, "record": true, "replay": "30d"})
	f.fake.Signal(true, 2)
	f.poll(p.ID, "live")
	var key string
	if err := f.st.DB.QueryRow("SELECT public_key FROM live_streams WHERE id=?", p.ID).Scan(&key); err != nil {
		t.Fatal(err)
	}
	path := "/api/kijken/" + key + "/play"
	want(t, f.guest.do("POST", path, nil, nil), 200)
	want(t, f.host.do("POST", p.path()+"/stop", nil, nil), 200)
	f.s.fwTick(ctx)
	want(t, f.guest.do("POST", path, nil, nil), 200)
	if len(f.s.publicLiveRows(ctx, 0, 0)) != 0 || len(f.s.publicLiveRows(ctx, f.ws, 0)) != 0 {
		t.Fatal("personal replay mixed into public event listings")
	}
	f.exec("UPDATE fw_connector SET dvr_days=7")
	want(t, f.guest.do("POST", path, nil, nil), 404)
	f.exec("UPDATE fw_connector SET dvr_days=30")
	want(t, f.guest.do("POST", path, nil, nil), 200)
	want(t, f.member.do("DELETE", p.path()+"/replay", nil, nil), 404)
	want(t, f.host.do("DELETE", p.path()+"/replay", nil, nil), 204)
	want(t, f.guest.do("POST", path, nil, nil), 404)
}

package server

import (
	"encoding/base64"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/frameworks/fwfake"
	"github.com/stronk-dev/akkoord/internal/store"
)

const streams = "/api/live/streams"

type broadcastFixture struct {
	ts                           *httptest.Server
	t                            *testing.T
	st                           *store.Store
	s                            *server
	fake                         *fwfake.Fake
	ws, other, event             int64
	host, member, visitor, guest *client
}

func broadcastSetup(t *testing.T, opts ...Option) *broadcastFixture {
	t.Helper()
	ctx := t.Context()
	f := &broadcastFixture{t: t, fake: fwfake.New()}
	ts, st := setupWith(t, append(opts, func(s *server) { s.fw.transport = f.fake; f.s = s })...)
	f.ts = ts
	f.st = st
	f.ws, _ = st.CreateWorkspace(ctx, "De Poolster")
	f.other, _ = st.CreateWorkspace(ctx, "Kometen")
	f.host, f.member, f.visitor, f.guest = joined(t, ts, st, f.ws, "Noor"), joined(t, ts, st, f.ws, "Lars"), joined(t, ts, st, f.other, "Piet"), newClient(t, ts.URL)
	makeAdmin(t, st, f.host)
	want(t, f.host.do("GET", "/api/live/options", nil, nil), 404)
	want(t, f.host.do("POST", "/api/admin/frameworks", map[string]any{"action": "connect", "endpoint": fwfake.Endpoint, "token": "fake", "rev": 0, "confirm": true}, nil), 200)
	f.exec("UPDATE plans SET live=1,video=1,may_public=1 WHERE key='basis'")
	var ev struct{ ID int64 }
	want(t, f.host.do("POST", "/api/planner/events", map[string]any{"day": time.Now().Format(time.DateOnly), "part": "avond", "kind": "repetitie", "state": "bevestigd"}, &ev), 201)
	f.event = ev.ID
	return f
}
func (f *broadcastFixture) exec(q string, args ...any) {
	f.t.Helper()
	if _, err := f.st.DB.Exec(q, args...); err != nil {
		f.t.Fatal(err)
	}
}
func (f *broadcastFixture) enable() {
	f.t.Helper()
	path := "/api/live/events/" + itoa(f.event)
	want(f.t, f.visitor.do("PUT", path, map[string]any{"enabled": true}, nil), 404)
	want(f.t, f.host.do("PUT", path, map[string]any{"enabled": true, "audience": "hub"}, nil), 403)
	want(f.t, f.host.do("PUT", path, map[string]any{"enabled": true}, nil), 200)
	want(f.t, f.host.do("PUT", path, map[string]any{"enabled": true}, nil), 409)
}
func (f *broadcastFixture) poll(id int64, state string) store.LiveStream {
	f.t.Helper()
	f.s.fw.broadcast.Lock()
	defer f.s.fw.broadcast.Unlock()
	ctx := f.t.Context()
	c, err := f.st.Frameworks(ctx)
	if err != nil {
		f.t.Fatal(err)
	}
	b, err := f.st.LiveStream(ctx, id)
	if err != nil {
		f.t.Fatal(err)
	}
	f.s.pollBroadcast(ctx, c, b)
	b, err = f.st.LiveStream(ctx, id)
	if err != nil || b.State != state {
		f.t.Fatalf("expected %s, got %s, %v", state, b.State, err)
	}
	return b
}

type publisher struct {
	ID                   int64
	Key, State, Audience string
	Chat, Record         bool
}

func (f *broadcastFixture) create(in map[string]any) publisher {
	f.t.Helper()
	var p publisher
	want(f.t, f.host.do("POST", streams, in, &p), 201)
	if p.Key == "" || p.ID == 0 {
		f.t.Fatal("missing publisher key")
	}
	return p
}
func (p publisher) path() string { return streams + "/" + itoa(p.ID) }

func checkBroadcastGrant(t *testing.T, c *client, path, name string) {
	t.Helper()
	var g map[string]any
	want(t, c.do("POST", path, nil, &g), 200)
	token, _ := g["token"].(string)
	parts := strings.Split(token, ".")
	if len(parts) != 3 || g["key"] != nil || g["viewers"] != nil || g["streamer"] != nil || g["playback"] == nil {
		t.Fatal("invalid grant")
	}
	raw, err := base64.RawURLEncoding.DecodeString(parts[1])
	var claims map[string]any
	if err != nil || json.Unmarshal(raw, &claims) != nil || len(claims) != 4 || claims["aud"] != name || claims["exp"] != g["expires"] || claims["exp"].(float64)-claims["iat"].(float64) != 300 {
		t.Fatal("wrong claims")
	}
}

func TestBroadcastEvent(t *testing.T) {
	f := broadcastSetup(t)
	input := map[string]any{"event": f.event, "encoder": true, "preview": true}
	want(t, f.host.do("POST", streams, input, nil), 403)
	f.enable()
	for _, in := range []map[string]any{{"event": f.event, "band": f.other}, {"band": -1}, {"event": -1}} {
		want(t, f.host.do("POST", streams, in, nil), 400)
	}
	want(t, f.visitor.do("POST", streams, input, nil), 404)
	p := f.create(input)
	if p.State != "preview" || !p.Chat || p.Record || p.Audience != "band" {
		t.Fatal("wrong event defaults")
	}
	path := p.path()
	want(t, f.member.do("POST", streams, input, nil), 409)
	f.fake.Signal(true, 8)
	f.poll(p.ID, "preview")
	var status map[string]any
	want(t, f.host.do("GET", path, nil, &status), 200)
	if status["signal"] != true || status["key"] != nil {
		t.Fatal("preview")
	}
	want(t, f.member.do("POST", path+"/start", nil, nil), 404)
	want(t, f.member.do("POST", path+"/play", nil, nil), 404)
	want(t, f.host.do("POST", path+"/start", nil, nil), 200)
	b := f.poll(p.ID, "live")
	checkBroadcastGrant(t, f.member, path+"/play", b.Object.Name)
	want(t, f.guest.do("POST", path+"/play", nil, nil), 404)
	want(t, f.visitor.do("POST", path+"/play", nil, nil), 404)
	var viewer map[string]any
	want(t, f.member.do("GET", path, nil, &viewer), 200)
	if viewer["viewers"] != nil || viewer["key"] != nil || viewer["streamer"] != nil || viewer["rewind"] != false {
		t.Fatal("viewer can see private data")
	}
	want(t, f.host.do("GET", path, nil, &status), 200)
	if status["viewers"] != float64(8) {
		t.Fatal("missing owner count")
	}
	f.exec("UPDATE members SET removed_at=unixepoch() WHERE account_id=?", account(f.member))
	if code := f.member.do("POST", path+"/play", nil, nil); code != 404 && code != 401 {
		t.Fatal("removed viewer", code)
	}
	want(t, f.visitor.do("POST", path+"/stop", nil, nil), 404)
	want(t, f.host.do("POST", path+"/stop", nil, nil), 200)
	want(t, f.host.do("POST", path+"/play", nil, nil), 404)
	second := f.create(input)
	if p.Key == second.Key {
		t.Fatal("event encoder reused")
	}
}

func TestBroadcastRecordAndReconnect(t *testing.T) {
	f := broadcastSetup(t)
	f.enable()
	p := f.create(map[string]any{"event": f.event, "encoder": true, "record": true, "preview": true, "session": true})
	f.fake.Signal(true, 2)
	want(t, f.host.do("POST", p.path()+"/start", nil, nil), 200)
	f.poll(p.ID, "starting")
	f.fake.Signal(true, 4)
	f.poll(p.ID, "live")
	f.fake.Signal(false, 0)
	f.poll(p.ID, "interrupted")
	want(t, f.member.do("POST", p.path()+"/play", nil, nil), 503)
	f.fake.Signal(true, 3)
	b := f.poll(p.ID, "live")
	if !b.Session || !b.Record {
		t.Fatal("missing destination")
	}
	f.s.fwTick(t.Context())
	f.s.fwTick(t.Context())
	parts, err := f.st.BroadcastParts(t.Context(), p.ID)
	if err != nil || len(parts) != 2 {
		t.Fatalf("expected two recordings, got %d (%v)", len(parts), err)
	}
	for _, part := range parts {
		path := p.path() + "/play?part=" + itoa(part.ID)
		checkBroadcastGrant(t, f.member, path, part.Name)
		want(t, f.visitor.do("POST", path, nil, nil), 404)
	}
	want(t, f.host.do("POST", p.path()+"/stop", nil, nil), 200)
	want(t, f.member.do("POST", p.path()+"/play?part="+itoa(parts[0].ID), nil, nil), 404)
	f.exec("UPDATE live_streams SET archive_error='archive' WHERE id=?", p.ID)
	var host, viewer map[string]any
	want(t, f.host.do("GET", p.path(), nil, &host), 200)
	want(t, f.member.do("GET", p.path(), nil, &viewer), 200)
	if host["archive_failed"] != true || host["clips_pending"] != false || viewer["archive_failed"] != nil || viewer["clips_pending"] != nil || host["viewers"] != nil {
		t.Fatal("only the publisher may see archive progress and viewer counts are transient")
	}
}
func TestBroadcastHome(t *testing.T) {
	f := broadcastSetup(t)
	ctx := t.Context()
	host, viewer := account(f.host), account(f.visitor)
	want(t, f.host.do("GET", "/api/live/options", nil, nil), 404)
	card, err := f.st.SaveCard(ctx, host, store.MusicianCard{Name: "Noor", On: true})
	if err != nil {
		t.Fatal(err)
	}
	var options broadcastOptions
	want(t, f.host.do("GET", "/api/live/options", nil, &options), 200)
	if options.Settings.Audience != "hub" || !options.Settings.Enabled || options.Settings.Record || !options.Settings.Chat {
		t.Fatal("home defaults")
	}
	for _, in := range []map[string]any{{"audience": "public"}, {"audience": "band", "band": f.other}, {"audience": "followers", "band": f.ws}, {"record": true, "session": true}, {"audience": "unknown"}} {
		want(t, f.host.do("POST", streams, in, nil), 403)
	}
	p := f.create(map[string]any{"audience": "followers", "encoder": true})
	f.fake.Signal(true, 3)
	b := f.poll(p.ID, "live")
	path := p.path() + "/play"
	want(t, f.member.do("POST", path, nil, nil), 404)
	want(t, f.visitor.do("POST", path, nil, nil), 404)
	if err = f.st.CardFollow(ctx, viewer, card.ID, true); err != nil {
		t.Fatal(err)
	}
	checkBroadcastGrant(t, f.visitor, path, b.Object.Name)
	if err = f.st.CardFollow(ctx, viewer, card.ID, false); err != nil {
		t.Fatal(err)
	}
	want(t, f.visitor.do("POST", path, nil, nil), 404)
	want(t, f.host.do("POST", p.path()+"/stop", nil, nil), 200)

	var again publisher
	want(t, f.host.do("POST", streams, map[string]any{"audience": "band", "band": f.ws, "encoder": true, "preview": true}, &again), 201)
	want(t, f.member.do("POST", again.path()+"/key", nil, nil), 404)
	var renewed publisher
	want(t, f.host.do("POST", again.path()+"/key", nil, &renewed), 200)
	if renewed.Key == "" || renewed.Key == p.Key {
		t.Fatal("did not replace lost encoder key")
	}
	want(t, f.host.do("POST", again.path()+"/start", nil, nil), 200)
	want(t, f.host.do("POST", again.path()+"/key", nil, nil), 404)
	f.fake.Signal(true, 2)
	next := f.poll(again.ID, "live")
	if again.Key != "" || next.Object.ID != b.Object.ID || next.Object.Name == b.Object.Name {
		t.Fatal("fixed encoder did not isolate the next audience")
	}
	checkBroadcastGrant(t, f.member, again.path()+"/play", next.Object.Name)
	want(t, f.visitor.do("POST", again.path()+"/play", nil, nil), 404)
	card.On = false
	if _, err = f.st.SaveCard(ctx, host, card); err != nil {
		t.Fatal(err)
	}
	want(t, f.member.do("POST", again.path()+"/play", nil, nil), 404)
	f.poll(again.ID, "ended")
}

func TestBroadcastPublic(t *testing.T) {
	f := broadcastSetup(t)
	ctx := t.Context()
	in := map[string]any{"audience": "public", "rights": true, "record": true, "replay": "30d"}
	for _, c := range []*client{f.host, f.visitor} {
		if _, err := f.st.SaveCard(ctx, account(c), store.MusicianCard{Name: "Zanger", On: true}); err != nil {
			t.Fatal(err)
		}
	}
	want(t, f.visitor.do("POST", streams, in, nil), 403)
	p := f.create(in)
	f.fake.Signal(true, 8)
	b := f.poll(p.ID, "live")
	checkBroadcastGrant(t, f.guest, p.path()+"/play", b.Object.Name)
	f.exec("UPDATE plans SET may_public=0 WHERE key='basis'")
	want(t, f.guest.do("POST", p.path()+"/play", nil, nil), 404)
	b = f.poll(p.ID, "ended")
	if b.ReplayUntil != b.Stopped+30*86400 {
		t.Fatal("replay expiry")
	}
}

func TestBroadcastLimitsAndStop(t *testing.T) {
	f := broadcastSetup(t)
	f.enable()
	in := map[string]any{"event": f.event}
	f.exec("UPDATE plans SET live=0 WHERE key='basis'")
	want(t, f.host.do("POST", streams, in, nil), 403)
	f.exec("UPDATE plans SET live=1,live_hours=1,frameworks_gb=2 WHERE key='basis'")
	p := f.create(in)
	f.fake.Signal(true, 0)
	b := f.poll(p.ID, "live")
	f.exec("UPDATE fw_objects SET bytes=? WHERE id=?", int64(2)<<30, b.Object.ID)
	budget, err := f.st.LiveBudget(t.Context(), f.ws, 0)
	if err != nil || budget.Hours != 1 || budget.GB != 2 || budget.Bytes != 2<<30 || budget.Check(1) != store.ErrFWLimit {
		t.Fatal("wrong budget", budget, err)
	}
	f.fake.Fail = 503
	want(t, f.host.do("POST", p.path()+"/stop", nil, nil), 200)
	want(t, f.member.do("POST", p.path()+"/play", nil, nil), 404)
	want(t, f.member.do("POST", streams, in, nil), 409)
	f.fake.Fail = 0
	f.poll(p.ID, "ended")
	want(t, f.host.do("POST", streams, map[string]any{"event": f.event, "record": true}, nil), 507)
	// A full hour in the current calendar month, including when a test
	// happens to run during the first hour of the month.
	now := time.Now()
	start := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.Local).Unix()
	f.exec("UPDATE live_time SET started_at=?,stopped_at=? WHERE stream_id=?", start, start+3600, p.ID)
	want(t, f.host.do("POST", streams, in, nil), 403)
	f.exec("DELETE FROM events WHERE id=?", f.event)
	budget, err = f.st.LiveBudget(t.Context(), f.ws, 0)
	if err != nil || budget.Seconds != 3600 {
		t.Fatal("deleted date refunded hours", budget, err)
	}
	usage, err := f.st.FWUsage(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	for _, u := range usage {
		if u.Workspace == f.ws && u.Seconds == 3600 {
			return
		}
	}
	t.Fatal("admin usage lost live hours")
}

func TestBroadcastEvening(t *testing.T) {
	f := broadcastSetup(t)
	want(t, f.host.do("PUT", "/api/me/muzikantkaart", map[string]any{"on": true, "name": "Noor", "instruments": []string{"bas"}, "region": "utrecht"}, nil), 200)
	endMembership(t, f.st, f.host)
	data := map[string]any{"visibility": "hub", "day": time.Now().Format(time.DateOnly), "part": "avond", "start": "20:00", "region": "utrecht", "venue": "Het Podium", "city": "Zeist", "kind": "open"}
	var ev store.SceneEvent
	want(t, f.host.do("POST", "/api/scene/avonden", data, &ev), 201)
	var options broadcastOptions
	want(t, f.host.do("GET", "/api/live/options", nil, &options), 200)
	if len(options.Events) != 1 || options.Events[0].ID != ev.ID || options.Events[0].Place != "Het Podium" || options.Events[0].Slug != "" {
		t.Fatalf("organizer choices %+v", options.Events)
	}
	settings := "/api/live/events/" + itoa(ev.ID)
	want(t, f.member.do("PUT", settings, map[string]bool{"enabled": true}, nil), 404)
	want(t, f.host.do("PUT", settings, map[string]bool{"enabled": true}, nil), 200)
	in := map[string]any{"event": ev.ID}
	want(t, f.host.do("POST", streams, in, nil), 403)
	in["notice"] = true
	p := f.create(in)
	want(t, f.host.do("POST", streams, map[string]any{}, nil), 409)
	f.fake.Signal(true, 2)
	b := f.poll(p.ID, "live")
	checkBroadcastGrant(t, f.visitor, p.path()+"/play", b.Object.Name)
	var list []map[string]any
	want(t, f.visitor.do("GET", streams, nil, &list), 200)
	if len(list) != 1 || list[0]["event"] != float64(ev.ID) || list[0]["owner"] != nil {
		t.Fatal("unexpected listing")
	}
	want(t, f.host.do("PUT", settings, map[string]any{"enabled": false, "rev": 1}, nil), 200)
	want(t, f.visitor.do("POST", p.path()+"/play", nil, nil), 404)
	f.s.broadcastTick(t.Context())
	if ended, err := f.st.LiveStream(t.Context(), p.ID); err != nil || ended.State != "ended" {
		t.Fatal("settings change did not stop the event", err)
	}
}

func TestBroadcastTrialAndDisable(t *testing.T) {
	f := broadcastSetup(t)
	f.enable()
	f.exec("UPDATE members SET tier='invaller' WHERE account_id=?", account(f.member))
	in := map[string]any{"event": f.event, "trial": true, "record": true}
	want(t, f.member.do("POST", streams, in, nil), 404)
	p := f.create(in)
	if p.Chat || p.Record {
		t.Fatal("trial must be private")
	}
	f.fake.Signal(true, 1)
	b := f.poll(p.ID, "live")
	checkBroadcastGrant(t, f.host, p.path()+"/play", b.Object.Name)
	want(t, f.member.do("POST", p.path()+"/play", nil, nil), 404)
	var list []map[string]any
	want(t, f.host.do("GET", streams, nil, &list), 200)
	if len(list) != 0 {
		t.Fatal("trial in listing")
	}
	ctx := t.Context()
	if err := f.st.SetFrameworks(ctx, store.CLI, false); err != nil {
		t.Fatal(err)
	}
	want(t, f.host.do("POST", p.path()+"/play", nil, nil), 404)
	if err := f.st.SetFrameworks(ctx, store.CLI, true); err != nil {
		t.Fatal(err)
	}
	want(t, f.host.do("POST", p.path()+"/play", nil, nil), 404)
	f.poll(p.ID, "ended")
}

func TestBroadcastIngestAndPrivateSelections(t *testing.T) {
	f := broadcastSetup(t)
	f.enable()
	p := f.create(map[string]any{"event": f.event, "record": true})
	in := map[string]any{"key": p.Key, "protocol": "WHIP"}
	path := p.path() + "/ingest"
	want(t, f.member.do("POST", path, in, nil), 404)
	want(t, f.host.do("POST", path, map[string]any{"key": "wrong", "protocol": "WHIP"}, nil), 404)
	want(t, f.host.do("POST", path, map[string]any{"key": p.Key, "protocol": "RTMP"}, nil), 404)
	var u struct{ URL string }
	want(t, f.host.do("POST", path, in, &u), 200)
	if u.URL != "https://ingest.test/whip/"+p.Key {
		t.Fatal("missing protected edge")
	}
	f.fake.Signal(true, 2)
	b := f.poll(p.ID, "live")
	path = p.path() + "/moments"
	for _, protocol := range []string{"HLS", "WHEP"} {
		want(t, f.member.do("POST", p.path()+"/play?protocol="+protocol, nil, &u), 200)
		if !strings.HasPrefix(u.URL, "https://playback.test/") {
			t.Fatal("missing viewer edge")
		}
		want(t, f.visitor.do("POST", p.path()+"/play?protocol="+protocol, nil, nil), 404)
	}
	m := store.LiveMoment{From: b.Started * 1000, To: b.Started * 1000}
	want(t, f.member.do("POST", path, m, nil), 201)
	want(t, f.member.do("POST", path, m, nil), 409)
	m.To += 10
	want(t, f.member.do("POST", path, m, nil), 201)
	want(t, f.visitor.do("POST", path, m, nil), 404)
	m.From--
	want(t, f.member.do("POST", path, m, nil), 409)
	m.From++
	m.To += 1000000
	want(t, f.member.do("POST", path, m, nil), 409)
	var host, memberView struct{ Moments []store.LiveMoment }
	want(t, f.host.do("GET", p.path(), nil, &host), 200)
	want(t, f.member.do("GET", p.path(), nil, &memberView), 200)
	if len(host.Moments) != 0 || len(memberView.Moments) != 2 {
		t.Fatal("selection leaked or lost")
	}
	want(t, f.host.do("POST", p.path()+"/stop", nil, nil), 200)
	want(t, f.host.do("POST", path, m, nil), 404)
	want(t, f.host.do("POST", p.path()+"/ingest", in, nil), 404)
	p = f.create(map[string]any{"event": f.event, "encoder": true, "preview": true})
	for _, mode := range []string{"RTMP", "SRT"} {
		want(t, f.host.do("POST", p.path()+"/ingest", map[string]any{"protocol": mode, "key": p.Key}, &u), 200)
		if !strings.Contains(u.URL, p.Key) {
			t.Fatal("wrong encoder edge")
		}
	}
	want(t, f.host.do("POST", p.path()+"/moments", m, nil), 404)
}

func TestBroadcastPromote(t *testing.T) {
	f := broadcastSetup(t)
	f.enable()
	p := f.create(map[string]any{"event": f.event, "trial": true})
	f.fake.Signal(true, 2)
	trial := f.poll(p.ID, "live")
	in := map[string]any{"event": f.event, "audience": "public", "rights": true, "chat": true, "record": true, "session": true, "replay": "none"}
	want(t, f.host.do("POST", p.path()+"/start", in, nil), 403)
	in["audience"] = "band"
	want(t, f.member.do("POST", p.path()+"/start", in, nil), 404)
	want(t, f.member.do("POST", p.path()+"/play", nil, nil), 404)
	f.fake.Signal(false, 0)
	want(t, f.host.do("POST", p.path()+"/start", in, nil), 409)
	f.fake.Signal(true, 2)
	want(t, f.host.do("POST", p.path()+"/start", in, nil), 200)
	b := f.poll(p.ID, "live")
	if b.Trial || !b.Chat || !b.Session || !b.Record || b.Playback != trial.Playback || b.Object.ID != trial.Object.ID {
		t.Fatal("live choices or ingest changed")
	}
	want(t, f.host.do("POST", p.path()+"/start", in, nil), 404)
	checkBroadcastGrant(t, f.member, p.path()+"/play", trial.Object.Name)
	parts, err := f.st.BroadcastParts(t.Context(), p.ID)
	if err != nil || len(parts) != 1 {
		t.Fatal("first recording should start during the existing signal", err)
	}
	f.fake.Signal(false, 0)
	f.poll(p.ID, "interrupted")
	f.fake.Signal(true, 1)
	f.poll(p.ID, "live")
	parts, err = f.st.BroadcastParts(t.Context(), p.ID)
	if err != nil || len(parts) != 2 {
		t.Fatal("recording should continue across reconnect", err)
	}
}

func TestBroadcastPromoteFollowers(t *testing.T) {
	f := broadcastSetup(t)
	card, err := f.st.SaveCard(t.Context(), account(f.host), store.MusicianCard{Name: "Licht", On: true})
	if err != nil {
		t.Fatal(err)
	}
	want(t, f.member.do("PUT", "/api/muzikanten/"+itoa(card.ID)+"/follow", map[string]any{"on": true}, nil), 200)
	p := f.create(map[string]any{"trial": true})
	f.fake.Signal(true, 1)
	b := f.poll(p.ID, "live")
	in := map[string]any{"audience": "public", "chat": true, "record": false, "session": false, "replay": "none"}
	want(t, f.host.do("POST", p.path()+"/start", in, nil), 403)
	if len(liveBell(t, f.member)) != 0 {
		t.Fatal("trial disclosed after refused public start")
	}
	in["audience"] = "followers"
	want(t, f.host.do("POST", p.path()+"/start", in, nil), 200)
	f.poll(p.ID, "live")
	checkBroadcastGrant(t, f.member, p.path()+"/play", b.Object.Name)
	want(t, f.visitor.do("POST", p.path()+"/play", nil, nil), 404)
	if notices := liveBell(t, f.member); len(notices) != 1 || notices[0].Page != "/live/"+itoa(p.ID) {
		t.Fatalf("expected one notice on promotion, got %+v", notices)
	}
}

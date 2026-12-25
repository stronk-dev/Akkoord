package server

import (
	"bytes"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

type cameraFixture struct {
	*broadcastFixture
	gig    int64
	tok    string
	cam    int64
	helper *client
}

// A confirmed gig today with Live on, and a camera link Lars made for Lotte.
// It starts at 00:00, so the camera window (two hours before the start,
// never before the day) is open whenever the test runs.
func cameraSetup(t *testing.T) *cameraFixture {
	t.Helper()
	f := &cameraFixture{broadcastFixture: broadcastSetup(t)}
	var ev struct{ ID int64 }
	want(t, f.host.do("POST", "/api/planner/events", map[string]any{"day": time.Now().Format(time.DateOnly), "part": "avond", "start": "00:00", "kind": "optreden", "state": "bevestigd", "place": "Café De Kroon"}, &ev), 201)
	f.gig = ev.ID
	want(t, f.host.do("PUT", "/api/live/events/"+itoa(f.gig), map[string]any{"enabled": true, "record": true}, nil), 200)
	f.helper = newClient(t, f.ts.URL)
	return f
}

func (f *cameraFixture) cameras() string { return "/api/live/events/" + itoa(f.gig) + "/cameras" }

func (f *cameraFixture) make(by *client, person string) {
	f.t.Helper()
	var out struct {
		ID  int64
		URL string
	}
	want(f.t, by.do("POST", f.cameras(), map[string]any{"person": person, "contact": true}, &out), 201)
	i := strings.Index(out.URL, "/optreden/")
	if out.ID == 0 || i < 0 {
		f.t.Fatal("no camera link", out)
	}
	f.cam, f.tok = out.ID, out.URL[i+len("/optreden/"):]
}

func (f *cameraFixture) page(c *client) (int, string) {
	f.t.Helper()
	res, err := c.c.Get(f.ts.URL + "/optreden/" + f.tok)
	if err != nil {
		f.t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return res.StatusCode, string(b)
}

func (f *cameraFixture) cam_(p string) string { return "/optreden/" + f.tok + "/camera/" + p }

type cameraStatusOut struct {
	Phase, Device, State string
	Viewers              *int
	Hints                []struct{ Kind string }
}

func (f *cameraFixture) status(c *client) cameraStatusOut {
	f.t.Helper()
	var s cameraStatusOut
	want(f.t, c.do("GET", f.cam_("status"), nil, &s), 200)
	return s
}

func TestCameraLinkJourney(t *testing.T) {
	var logs bytes.Buffer
	prev := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&logs, &slog.HandlerOptions{Level: slog.LevelDebug})))
	t.Cleanup(func() { slog.SetDefault(prev) })
	f := cameraSetup(t)
	ctx := t.Context()
	// Only who may go live there makes a camera link.
	want(t, f.visitor.do("POST", f.cameras(), map[string]any{"person": "Lotte"}, nil), 404)
	want(t, f.member.do("POST", f.cameras(), map[string]any{"person": " "}, nil), 400)
	f.make(f.member, "Lotte")
	// One link: the camera rides on a personal brief for Lotte.
	var briefs int
	f.st.DB.QueryRow(`SELECT count(*) FROM event_brief_links WHERE event_id = ? AND person = 'Lotte'`, f.gig).Scan(&briefs)
	if briefs != 1 {
		t.Fatal("no personal brief under the camera link", briefs)
	}
	// Opening the link (a chat preview, Lotte) changes nothing.
	code, body := f.page(f.helper)
	if code != 200 || !strings.Contains(body, "Je filmt voor De Poolster") || !strings.Contains(body, "Lotte") || !strings.Contains(body, `og:title" content="Camera voor De Poolster"`) {
		t.Fatal("camera page", code, body)
	}
	var paired int
	f.st.DB.QueryRow(`SELECT count(*) FROM live_cameras WHERE device_hash IS NOT NULL`).Scan(&paired)
	if paired != 0 {
		t.Fatal("a GET paired a device")
	}
	if s := f.status(f.helper); s.Phase != "window" || s.Device != "none" {
		t.Fatal("status before pairing", s)
	}
	// A start without the paired device is refused.
	want(t, f.helper.do("POST", f.cam_("start"), map[string]any{}, nil), 409)
	want(t, f.helper.do("POST", f.cam_("pair"), nil, nil), 200)
	if s := f.status(f.helper); s.Device != "mine" {
		t.Fatal("not paired", s)
	}
	second := newClient(t, f.ts.URL)
	want(t, second.do("POST", f.cam_("pair"), nil, nil), 409)
	want(t, second.do("POST", f.cam_("start"), map[string]any{}, nil), 409)
	if s := f.status(second); s.Device != "other" {
		t.Fatal("second device", s)
	}
	// Live, as Lars's stream.
	var pub struct {
		ID  int64
		Key string
	}
	want(t, f.helper.do("POST", f.cam_("start"), map[string]any{}, &pub), 201)
	if pub.Key == "" {
		t.Fatal("no key for the paired device")
	}
	b, err := f.st.LiveStream(ctx, pub.ID)
	if err != nil || b.Streamer != account(f.member) || b.Camera != f.cam || b.Event != f.gig || !b.Record {
		t.Fatal("not the maker's stream", b, err)
	}
	want(t, f.helper.do("POST", f.cam_("ingest"), map[string]any{"key": "wrong", "protocol": "WHIP"}, nil), 404)
	want(t, second.do("POST", f.cam_("ingest"), map[string]any{"key": pub.Key, "protocol": "WHIP"}, nil), 409)
	var edge struct{ URL string }
	want(t, f.helper.do("POST", f.cam_("ingest"), map[string]any{"key": pub.Key, "protocol": "WHIP"}, &edge), 200)
	if edge.URL == "" {
		t.Fatal("no edge")
	}
	f.fake.Signal(true, 23)
	f.poll(pub.ID, "live")
	if s := f.status(f.helper); s.State != "live" || s.Viewers == nil || *s.Viewers != 23 {
		t.Fatal("helper status while live", s)
	}
	// The band sees whose camera it is; outside the band nobody does.
	var seen map[string]any
	want(t, f.host.do("GET", streams+"/"+itoa(pub.ID), nil, &seen), 200)
	if seen["camera"] != "Lotte" || seen["can_hint"] != true || seen["viewers"] != nil {
		t.Fatal("band player", seen)
	}
	var lines struct {
		Cameras []struct {
			State, Person string
			Viewers       *int
			Mine          bool
		}
	}
	want(t, f.member.do("GET", f.cameras(), nil, &lines), 200)
	if len(lines.Cameras) != 1 || lines.Cameras[0].State != "live" || lines.Cameras[0].Viewers == nil || *lines.Cameras[0].Viewers != 23 {
		t.Fatal("maker's line", lines)
	}
	lines.Cameras = nil
	want(t, f.host.do("GET", f.cameras(), nil, &lines), 200)
	if lines.Cameras[0].Viewers != nil || lines.Cameras[0].Mine {
		t.Fatal("another lid sees the count", lines)
	}
	want(t, f.visitor.do("GET", f.cameras(), nil, nil), 404)
	// A fixed hint from a watching lid reaches the camera, paced per band.
	want(t, f.host.do("POST", streams+"/"+itoa(pub.ID)+"/hint", map[string]any{"kind": "tekst"}, nil), 400)
	want(t, f.visitor.do("POST", streams+"/"+itoa(pub.ID)+"/hint", map[string]any{"kind": "geluid"}, nil), 404)
	want(t, f.host.do("POST", streams+"/"+itoa(pub.ID)+"/hint", map[string]any{"kind": "geluid"}, nil), 204)
	want(t, f.member.do("POST", streams+"/"+itoa(pub.ID)+"/hint", map[string]any{"kind": "goed"}, nil), 429)
	if s := f.status(f.helper); len(s.Hints) != 1 || s.Hints[0].Kind != "geluid" {
		t.Fatal("hint", s)
	}
	if s := f.status(second); len(s.Hints) != 0 || s.Viewers != nil {
		t.Fatal("another device reads the camera", s)
	}
	// Noor withdraws it: the stream stops, the key and the brief die with it.
	want(t, f.host.do("DELETE", f.cameras()+"/"+itoa(f.cam), nil, nil), 204)
	if b, _ := f.st.LiveStream(ctx, pub.ID); b.State != "ended" && b.State != "stopping" {
		t.Fatal("still running after revoke", b.State)
	}
	want(t, f.helper.do("POST", f.cam_("ingest"), map[string]any{"key": pub.Key, "protocol": "WHIP"}, nil), 409)
	want(t, f.helper.do("POST", f.cam_("start"), map[string]any{}, nil), 409)
	if s := f.status(f.helper); s.Phase != "ingetrokken" {
		t.Fatal("helper not told", s)
	}
	if code, body := f.page(f.helper); code != 410 || strings.Contains(body, "Noor") {
		t.Fatal("revoked page", code)
	}
	f.st.DB.QueryRow(`SELECT count(*) FROM event_brief_links WHERE event_id = ?`, f.gig).Scan(&briefs)
	if briefs != 0 {
		t.Fatal("brief survives the revoke")
	}
	var after struct {
		Cameras []struct {
			State   string
			ActedBy string `json:"acted_by"`
		}
	}
	want(t, f.member.do("GET", f.cameras(), nil, &after), 200)
	if after.Cameras[0].State != "revoked" || after.Cameras[0].ActedBy != "Noor" {
		t.Fatal("night's line", after)
	}
	if strings.Contains(logs.String(), pub.Key) {
		t.Fatal("ingest key in the log")
	}
}

func TestCameraLinkAnotherPhoneAndAgain(t *testing.T) {
	f := cameraSetup(t)
	ctx := t.Context()
	f.make(f.member, "Lotte")
	want(t, f.helper.do("POST", f.cam_("pair"), nil, nil), 200)
	var pub struct {
		ID  int64
		Key string
	}
	want(t, f.helper.do("POST", f.cam_("start"), map[string]any{}, &pub), 201)
	f.fake.Signal(true, 2)
	f.poll(pub.ID, "live")
	// Stop and go live again: a new stream with a new key; the old one is refused.
	want(t, f.helper.do("POST", f.cam_("stop"), nil, nil), 200)
	var next struct {
		ID  int64
		Key string
	}
	want(t, f.helper.do("POST", f.cam_("start"), map[string]any{}, &next), 201)
	if next.ID == pub.ID || next.Key == "" || next.Key == pub.Key {
		t.Fatal("same stream or key after stop")
	}
	want(t, f.helper.do("POST", f.cam_("ingest"), map[string]any{"key": pub.Key, "protocol": "WHIP"}, nil), 404)
	// Andere telefoon toestaan: the running stream stops, the next device has it.
	want(t, f.host.do("POST", f.cameras()+"/"+itoa(f.cam)+"/device", nil, nil), 204)
	if b, _ := f.st.LiveStream(ctx, next.ID); b.State != "ended" && b.State != "stopping" {
		t.Fatal("still running after release", b.State)
	}
	if s := f.status(f.helper); s.Device != "none" {
		t.Fatal("old device still paired", s)
	}
	second := newClient(t, f.ts.URL)
	want(t, second.do("POST", f.cam_("pair"), nil, nil), 200)
	want(t, f.helper.do("POST", f.cam_("start"), map[string]any{}, nil), 409)
	// A new link for the same person replaces the old one.
	old := f.tok
	f.make(f.member, "lotte")
	if f.tok == old {
		t.Fatal("same token")
	}
	var s cameraStatusOut
	want(t, second.do("GET", "/optreden/"+old+"/camera/status", nil, &s), 200)
	if s.Phase != "ingetrokken" {
		t.Fatal("replaced link still works", s)
	}
}

func TestCameraLinkEncoder(t *testing.T) {
	f := cameraSetup(t)
	f.make(f.member, "Lotte")
	want(t, f.helper.do("POST", f.cam_("pair"), nil, nil), 200)
	var pub struct {
		ID    int64
		Key   string
		State string
	}
	want(t, f.helper.do("POST", f.cam_("start"), map[string]any{"encoder": true}, &pub), 201)
	if pub.State != "preview" || pub.Key == "" {
		t.Fatal("encoder preview", pub)
	}
	want(t, f.helper.do("POST", f.cam_("ingest"), map[string]any{"key": pub.Key, "protocol": "WHIP"}, nil), 404)
	want(t, f.helper.do("POST", f.cam_("ingest"), map[string]any{"key": pub.Key, "protocol": "RTMP"}, nil), 200)
	f.fake.Signal(true, 0)
	f.poll(pub.ID, "preview")
	want(t, f.helper.do("POST", f.cam_("live"), nil, nil), 200)
	f.fake.Signal(true, 0) // the encoder reconnects for the recording
	f.poll(pub.ID, "live")
}

func TestCameraLinkDies(t *testing.T) {
	t.Run("maker leaves the band", func(t *testing.T) {
		f := cameraSetup(t)
		f.make(f.member, "Lotte")
		want(t, f.helper.do("POST", f.cam_("pair"), nil, nil), 200)
		f.exec("UPDATE members SET removed_at=unixepoch() WHERE account_id=?", account(f.member))
		want(t, f.helper.do("POST", f.cam_("start"), map[string]any{}, nil), 404)
	})
	t.Run("running stream stops when the maker leaves", func(t *testing.T) {
		f := cameraSetup(t)
		f.make(f.member, "Lotte")
		want(t, f.helper.do("POST", f.cam_("pair"), nil, nil), 200)
		var pub struct{ ID int64 }
		want(t, f.helper.do("POST", f.cam_("start"), map[string]any{}, &pub), 201)
		f.fake.Signal(true, 1)
		f.poll(pub.ID, "live")
		f.exec("UPDATE members SET removed_at=unixepoch() WHERE account_id=?", account(f.member))
		f.poll(pub.ID, "ended")
	})
	t.Run("not confirmed", func(t *testing.T) {
		f := cameraSetup(t)
		f.make(f.member, "Lotte")
		want(t, f.helper.do("POST", f.cam_("pair"), nil, nil), 200)
		f.exec("UPDATE events SET state='optie' WHERE id=?", f.gig)
		want(t, f.helper.do("POST", f.cam_("start"), map[string]any{}, nil), 404)
		if code, _ := f.page(f.helper); code != 404 && code != 410 {
			t.Fatal("page of an unconfirmed gig", code)
		}
	})
	t.Run("outside the window", func(t *testing.T) {
		f := cameraSetup(t)
		f.make(f.member, "Lotte")
		f.exec("UPDATE events SET day=date('now','localtime','+3 day') WHERE id=?", f.gig)
		if s := f.status(f.helper); s.Phase != "before" {
			t.Fatal("phase", s)
		}
		want(t, f.helper.do("POST", f.cam_("pair"), nil, nil), 409)
	})
	t.Run("probation keeps public closed", func(t *testing.T) {
		f := cameraSetup(t)
		f.exec("UPDATE live_settings SET audience='public' WHERE event_id=?", f.gig)
		want(t, f.member.do("POST", f.cameras(), map[string]any{"person": "Lotte", "rights": true}, nil), 403)
	})
	t.Run("live off", func(t *testing.T) {
		f := cameraSetup(t)
		want(t, f.host.do("PUT", "/api/live/events/"+itoa(f.gig), map[string]any{"enabled": false, "rev": 1}, nil), 200)
		want(t, f.member.do("POST", f.cameras(), map[string]any{"person": "Lotte"}, nil), 409)
	})
	t.Run("a session on the helper's browser grants nothing", func(t *testing.T) {
		f := cameraSetup(t)
		f.make(f.member, "Lotte")
		// The visitor (another band) opens the link signed in: the page
		// works as for anyone, and the account gets no band rights.
		want(t, f.visitor.do("POST", f.cam_("pair"), nil, nil), 200)
		want(t, f.visitor.do("GET", f.cameras(), nil, nil), 404)
	})
}

func TestCameraLinkPostNeedsHeader(t *testing.T) {
	f := cameraSetup(t)
	f.make(f.member, "Lotte")
	req, _ := http.NewRequest("POST", f.ts.URL+f.cam_("pair"), nil)
	res, err := f.helper.c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != 403 {
		t.Fatal("pair without X-Akkoord", res.StatusCode)
	}
}

// A chat app's preview crawler sends no language or "*": the page and its
// preview speak Dutch then, and the browser's own language otherwise.
func TestCameraPageLanguage(t *testing.T) {
	for _, c := range []struct{ header, want string }{
		{"", "nl"}, {"*", "nl"}, {"nl-NL,nl;q=0.9", "nl"}, {"en-GB,en;q=0.8", "en"},
		{"de-DE", "de"}, {"fr", "fr"}, {"ja,*;q=0.5", "nl"},
	} {
		if lang := cameraLang(c.header); lang != c.want {
			t.Errorf("Accept-Language %q: %s, want %s", c.header, lang, c.want)
		}
	}
}

// The camera link's window (band leader's decision, 25 Dec 2026): from two
// hours before the start until the end of the evening (06:00 the next
// morning); a day part stands in for a missing start; never before the day.
func TestCameraWindow(t *testing.T) {
	at := func(s string) time.Time {
		v, err := time.ParseInLocation("2006-01-02 15:04", s, time.Local)
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
	for _, c := range []struct {
		start, part, open string
	}{
		{"20:30", "avond", "2027-03-14 18:30"},
		{"", "avond", "2027-03-14 16:00"},
		{"", "middag", "2027-03-14 10:00"},
		{"", "", "2027-03-14 10:00"},
		{"01:00", "avond", "2027-03-14 00:00"},
	} {
		open, end, ok := cameraWindow(store.SceneEvent{Day: "2027-03-14", Start: c.start, Part: c.part})
		if !ok || !open.Equal(at(c.open)) || !end.Equal(at("2027-03-15 06:00")) {
			t.Errorf("%q %q: %v – %v, want %s", c.start, c.part, open, end, c.open)
		}
	}
	e := store.SceneEvent{Day: "2027-03-14", Start: "20:30"}
	for _, c := range []struct {
		now  string
		want bool
	}{{"2027-03-14 00:00", false}, {"2027-03-14 18:29", false}, {"2027-03-14 18:30", true}, {"2027-03-15 05:59", true}, {"2027-03-15 06:00", false}} {
		if got := cameraOpen(e, at(c.now)); got != c.want {
			t.Errorf("at %s: %v", c.now, got)
		}
	}
}

// The helper's dead ends say why and whom to ask (M49, A2 PUB-7): a gig
// that is cancelled is afgezegd, Live switched off is liveuit, a withdrawn
// link is ingetrokken; each page names the maker. Before the window the
// page says when it opens.
func TestCameraLinkDeadEnds(t *testing.T) {
	t.Run("before: the page says when", func(t *testing.T) {
		f := cameraSetup(t)
		f.exec("UPDATE events SET day=date('now','localtime','+3 day'), start='20:30' WHERE id=?", f.gig)
		f.make(f.member, "Lotte")
		if s := f.status(f.helper); s.Phase != "before" {
			t.Fatal("phase", s)
		}
		if code, body := f.page(f.helper); code != 200 || !strings.Contains(body, "vanaf 18:30 staat hier Camera aan") || strings.Contains(body, "00:00") {
			t.Fatalf("when: %d %s", code, body)
		}
	})
	t.Run("afgezegd", func(t *testing.T) {
		f := cameraSetup(t)
		f.make(f.member, "Lotte")
		f.exec("UPDATE events SET state='geschrapt' WHERE id=?", f.gig)
		if s := f.status(f.helper); s.Phase != "afgezegd" {
			t.Fatal("phase", s)
		}
		code, body := f.page(f.helper)
		if code != 410 || !strings.Contains(body, `data-phase="afgezegd"`) || !strings.Contains(body, `data-ask="Vraag het Lars."`) {
			t.Fatalf("cancelled page: %d %s", code, body)
		}
	})
	t.Run("live staat uit", func(t *testing.T) {
		f := cameraSetup(t)
		f.make(f.member, "Lotte")
		want(t, f.host.do("PUT", "/api/live/events/"+itoa(f.gig), map[string]any{"enabled": false, "rev": 1}, nil), 200)
		if s := f.status(f.helper); s.Phase != "liveuit" {
			t.Fatal("phase", s)
		}
		want(t, f.helper.do("POST", f.cam_("pair"), nil, nil), 409)
	})
	t.Run("the maker may no longer go live", func(t *testing.T) {
		f := cameraSetup(t)
		f.make(f.member, "Lotte")
		f.exec("UPDATE members SET removed_at=unixepoch() WHERE account_id=?", account(f.member))
		if s := f.status(f.helper); s.Phase != "liveuit" {
			t.Fatal("phase", s)
		}
	})
}

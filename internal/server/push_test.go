package server

import (
	"context"
	"crypto/ecdh"
	"crypto/rand"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/webpush"
)

// fakePush is a push service: it checks the VAPID header, decrypts each
// message with the device's key and keeps it; /gone/… answers 410 and
// /flaky/… fails once with 503.
type fakePush struct {
	t    *testing.T
	srv  *httptest.Server
	key  string // the server's VAPID public key, once seen
	mu   sync.Mutex
	devs map[string]*fakeDevice
	got  map[string][]Alert
	hits map[string]int
}

type fakeDevice struct {
	priv *ecdh.PrivateKey
	auth []byte
}

func newFakePush(t *testing.T) *fakePush {
	f := &fakePush{t: t, devs: map[string]*fakeDevice{}, got: map[string][]Alert{}, hits: map[string]int{}}
	f.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		defer f.mu.Unlock()
		f.hits[r.URL.Path]++
		if strings.HasPrefix(r.URL.Path, "/gone/") {
			w.WriteHeader(http.StatusGone)
			return
		}
		if strings.HasPrefix(r.URL.Path, "/flaky/") && f.hits[r.URL.Path] == 1 {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		claims, pub, err := webpush.Verify(r.Header.Get("Authorization"), time.Now())
		if err != nil || claims.Aud != f.srv.URL || claims.Sub == "" {
			t.Errorf("push: bad VAPID header: %v %+v", err, claims)
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		if r.Header.Get("Content-Encoding") != "aes128gcm" || r.Header.Get("TTL") == "" {
			t.Errorf("push: headers %v", r.Header)
		}
		f.key = webpush.B64.EncodeToString(pub)
		d := f.devs[r.URL.Path]
		body, _ := io.ReadAll(r.Body)
		plain, err := webpush.Decrypt(body, d.priv, d.auth)
		if err != nil {
			t.Errorf("push: cannot decrypt: %v", err)
			return
		}
		var a Alert
		json.Unmarshal(plain, &a)
		f.got[r.URL.Path] = append(f.got[r.URL.Path], a)
		w.WriteHeader(http.StatusCreated)
	}))
	t.Cleanup(f.srv.Close)
	return f
}

// subscribe makes a device key for path and subscribes c's session with it.
func (f *fakePush) subscribe(c *client, path string, kinds ...string) int {
	priv, _ := ecdh.P256().GenerateKey(rand.Reader)
	auth := make([]byte, 16)
	rand.Read(auth)
	f.mu.Lock()
	f.devs[path] = &fakeDevice{priv, auth}
	f.mu.Unlock()
	return c.do("PUT", "/api/push", map[string]any{"endpoint": f.srv.URL + path, "kinds": kinds,
		"keys": map[string]string{"p256dh": webpush.B64.EncodeToString(priv.PublicKey().Bytes()), "auth": webpush.B64.EncodeToString(auth)}}, nil)
}

func (f *fakePush) messages(path string) []Alert {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]Alert(nil), f.got[path]...)
}

// waitFor waits until path got n messages (deliveries are asynchronous).
func (f *fakePush) waitFor(t *testing.T, path string, n int) []Alert {
	t.Helper()
	end := time.Now().Add(3 * time.Second)
	for time.Now().Before(end) {
		if m := f.messages(path); len(m) >= n {
			return m
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("%s: want %d push messages, got %+v", path, n, f.messages(path))
	return nil
}

func setupPush(t *testing.T) (*httptest.Server, *store.Store, *pusher) {
	conn, err := dbtest.Open(context.Background(), filepath.Join(t.TempDir(), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	h := New(conn, WithRecordings(filepath.Join(t.TempDir(), "rec"), 1<<20),
		func(s *server) {
			s.pushNow = func() time.Time { return time.Date(2026, 12, 18, 12, 0, 0, 0, time.UTC) }
		},
		withPush(func(u *url.URL) bool { return u.Scheme == "http" && u.Hostname() == "127.0.0.1" }, time.Millisecond, time.Millisecond)).(Handler)
	ts := httptest.NewServer(h)
	t.Cleanup(func() { ts.Close(); h.Close() })
	return ts, &store.Store{DB: conn}, h.push
}

func channelID(t *testing.T, c *client, title string) int64 {
	t.Helper()
	var cs []struct {
		ID    int64
		Title string
	}
	c.do("GET", "/api/convs", nil, &cs)
	for _, x := range cs {
		if x.Title == title {
			return x.ID
		}
	}
	t.Fatalf("no channel %q in %+v", title, cs)
	return 0
}

func TestPushSubscriptionsAndDelivery(t *testing.T) {
	ts, st, p := setupPush(t)
	ctx := context.Background()
	fp := newFakePush(t)
	ws, _ := st.CreateWorkspace(ctx, "De Wolven")
	lars := joined(t, ts, st, ws, "Lars")
	joris := joined(t, ts, st, ws, "Joris")
	larsAcct := st.MemberAccount(ctx, meID(lars))

	// Off by default: nothing subscribed, but the server offers push and its key.
	var info struct {
		Push       bool
		Key        string
		Subscribed bool
		Kinds      []string
	}
	lars.do("GET", "/api/push", nil, &info)
	if !info.Push || info.Key == "" || info.Subscribed {
		t.Fatalf("GET /api/push = %+v", info)
	}
	if raw, _ := webpush.DecodeKey(info.Key); len(raw) != 65 {
		t.Fatalf("applicationServerKey %q", info.Key)
	}
	// Only known push services, real keys and a known kind.
	if code := lars.do("PUT", "/api/push", map[string]any{"endpoint": "https://evil.example/x", "kinds": []string{"talk"},
		"keys": map[string]string{"p256dh": info.Key, "auth": "AAAAAAAAAAAAAAAAAAAAAA"}}, nil); code != 400 {
		t.Fatalf("unknown push host = %d", code)
	}
	if code := fp.subscribe(lars, "/lars", "moments"); code != 400 {
		t.Fatalf("no known kind = %d", code)
	}
	if code := fp.subscribe(lars, "/lars", "talk", "events", "nonsense"); code != 200 {
		t.Fatalf("subscribe = %d", code)
	}
	lars.do("GET", "/api/push", nil, &info)
	if !info.Subscribed || strings.Join(info.Kinds, ",") != "talk,events" {
		t.Fatalf("after subscribing: %+v", info)
	}
	var devs struct {
		Devices []store.PushSub
	}
	lars.do("GET", "/api/push/devices", nil, &devs)
	if len(devs.Devices) != 1 || !devs.Devices[0].This || devs.Devices[0].Service != "127.0.0.1" {
		t.Fatalf("devices = %+v", devs)
	}
	var other struct{ Devices []store.PushSub }
	joris.do("GET", "/api/push/devices", nil, &other)
	if len(other.Devices) != 0 {
		t.Fatal("someone else's subscriptions are listed")
	}

	// A mention: one encrypted message, with who and where, never the text.
	algemeen := channelID(t, joris, "Algemeen")
	var mention struct{ ID int64 }
	if code := joris.do("POST", "/api/convs/"+itoa(algemeen)+"/messages", map[string]any{"text": "@Lars het wachtwoord is ZWEMBAD"}, &mention); code != 201 {
		t.Fatalf("post = %d", code)
	}
	m := fp.waitFor(t, "/lars", 1)[0]
	if m.Kind != "talk" || m.Title != "De Wolven" || m.Body != "Joris noemde je in Algemeen" || m.Path != "/b/de-wolven/overleg/"+itoa(algemeen)+"#m"+itoa(mention.ID) || !strings.HasPrefix(m.Tag, "akkoord-n") {
		t.Fatalf("message = %+v", m)
	}
	if fp.key != info.Key {
		t.Fatal("signed with another key than the one browsers subscribe with")
	}
	b, _ := json.Marshal(fp.messages("/lars"))
	if strings.Contains(string(b), "ZWEMBAD") || strings.Contains(string(b), "wachtwoord") {
		t.Fatalf("message text in a push: %s", b)
	}
	// The bell carries the same alert (for the open tab's own notification).
	var ns []struct {
		Kind  string
		Alert *Alert
	}
	lars.do("GET", "/api/notices", nil, &ns)
	if len(ns) != 1 || ns[0].Alert == nil || ns[0].Alert.Body != m.Body {
		t.Fatalf("notices = %+v", ns)
	}

	// A device with Akkoord open gets no push: the tab shows it itself.
	_, closeLive := stream(t, lars, "tab")
	time.Sleep(50 * time.Millisecond)
	joris.do("POST", "/api/convs/"+itoa(algemeen)+"/messages", map[string]any{"text": "@Lars nog een keer"}, nil)
	time.Sleep(300 * time.Millisecond)
	if n := len(fp.messages("/lars")); n != 1 {
		t.Fatalf("pushed to a device with an open tab: %d", n)
	}
	closeLive()
	time.Sleep(50 * time.Millisecond)

	// A kind the device did not choose (Wie betaalde wat) is not pushed; a
	// moved gig is (events).
	day := time.Now().AddDate(0, 0, 7).Format(time.DateOnly)
	var ev store.Event
	joris.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "optreden", "start": "20:00", "place": "Paard"}, &ev)
	joris.do("PUT", "/api/planner/events/"+itoa(ev.ID), map[string]any{"day": day, "part": "avond", "kind": "optreden", "start": "21:00", "place": "Paard", "rev": ev.Rev}, nil)
	got := fp.waitFor(t, "/lars", 2)
	if got[1].Kind != "events" || !strings.HasPrefix(got[1].Body, "Het optreden van ") || !strings.Contains(got[1].Body, "verplaatst") || got[1].Path != "/b/de-wolven/planner/"+day[:7]+"?event="+itoa(ev.ID) {
		t.Fatalf("moved gig = %+v", got[1])
	}

	// A private conversation of two only pushes on a mention (no dm notices).
	var dm struct{ ID int64 }
	if code := joris.do("POST", "/api/convs", map[string]any{"kind": "channel", "title": "Lars en Joris", "people": []int64{meID(lars)}}, &dm); code != 201 {
		t.Fatalf("private conversation = %d", code)
	}
	joris.do("POST", "/api/convs/"+itoa(dm.ID)+"/messages", map[string]any{"text": "geheim plan"}, nil)
	time.Sleep(300 * time.Millisecond)
	if n := len(fp.messages("/lars")); n != 2 {
		t.Fatalf("a private message without a mention pushed: %d", n)
	}
	joris.do("POST", "/api/convs/"+itoa(dm.ID)+"/messages", map[string]any{"text": "@Lars geheim plan"}, nil)
	got = fp.waitFor(t, "/lars", 3)
	if got[2].Body != "Joris noemde je in Lars en Joris" || strings.Contains(got[2].Body, "geheim") {
		t.Fatalf("mention in a private conversation = %+v", got[2])
	}

	// Export lists the device (never its keys); signing out removes it.
	x, err := st.MyData(ctx, larsAcct)
	if err != nil {
		t.Fatal(err)
	}
	subs, _ := x.Docs["push_subscriptions"].([]map[string]any)
	if len(subs) != 1 || subs[0]["p256dh"] != nil || subs[0]["auth"] != nil || subs[0]["kinds"] != "talk,events" {
		t.Fatalf("export = %+v", x.Docs["push_subscriptions"])
	}
	lars.do("POST", "/api/logout", nil, nil)
	if l, _ := st.PushSubs(ctx, larsAcct, ""); len(l) != 0 {
		t.Fatalf("signing out left the subscription: %+v", l)
	}
	_ = p
}

func TestPushGoneRetryAndAdminOff(t *testing.T) {
	ts, st, p := setupPush(t)
	ctx := context.Background()
	fp := newFakePush(t)
	ws, _ := st.CreateWorkspace(ctx, "De Wolven")
	lars := joined(t, ts, st, ws, "Lars")
	joris := joined(t, ts, st, ws, "Joris")
	sanne := joined(t, ts, st, ws, "Sanne")
	larsAcct, sanneAcct := st.MemberAccount(ctx, meID(lars)), st.MemberAccount(ctx, meID(sanne))
	if fp.subscribe(lars, "/gone/lars", "talk") != 200 || fp.subscribe(sanne, "/flaky/sanne", "talk") != 200 {
		t.Fatal("subscribe")
	}
	algemeen := channelID(t, joris, "Algemeen")
	joris.do("POST", "/api/convs/"+itoa(algemeen)+"/messages", map[string]any{"text": "@Lars en @Sanne"}, nil)
	// 503 once, then delivered (backoff); 410: the subscription is dropped.
	fp.waitFor(t, "/flaky/sanne", 1)
	end := time.Now().Add(2 * time.Second)
	for time.Now().Before(end) {
		if l, _ := st.PushSubs(ctx, larsAcct, ""); len(l) == 0 {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if l, _ := st.PushSubs(ctx, larsAcct, ""); len(l) != 0 {
		t.Fatal("410 did not drop the subscription")
	}
	if l, _ := st.PushSubs(ctx, sanneAcct, ""); len(l) != 1 || l[0].LastOK == 0 {
		t.Fatalf("delivered after a retry: %+v", l)
	}

	// Aanhang may subscribe (their own device) and gets mentions they can
	// read, but never a band gig change (event notices are for players).
	st.DB.Exec(`UPDATE members SET tier = 'aanhang' WHERE id = ?`, meID(sanne))
	day := time.Now().AddDate(0, 0, 3).Format(time.DateOnly)
	fp.subscribe(sanne, "/flaky/sanne", "talk", "events")
	var ev store.Event
	joris.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "repetitie"}, &ev)
	joris.do("PUT", "/api/planner/events/"+itoa(ev.ID)+"/state", map[string]any{"state": "geschrapt", "rev": ev.Rev}, nil)
	time.Sleep(300 * time.Millisecond)
	if n := len(fp.messages("/flaky/sanne")); n != 1 {
		t.Fatalf("aanhang got a band event push: %+v", fp.messages("/flaky/sanne"))
	}

	// The admin switches push off: subscriptions go, new ones are refused,
	// the setting says so.
	if err := st.SetPush(ctx, store.CLI, false); err != nil {
		t.Fatal(err)
	}
	if l, _ := st.PushSubs(ctx, sanneAcct, ""); len(l) != 0 {
		t.Fatal("push off kept subscriptions")
	}
	var info struct{ Push bool }
	sanne.do("GET", "/api/push", nil, &info)
	if info.Push {
		t.Fatal("GET /api/push still offers push")
	}
	if code := fp.subscribe(sanne, "/flaky/sanne", "talk"); code != 409 {
		t.Fatalf("subscribe while off = %d", code)
	}
	if !strings.Contains(adminLog(t, st), "push") {
		t.Fatal("not in the audit log")
	}
	_ = p
}

func adminLog(t *testing.T, st *store.Store) string {
	var s string
	st.DB.QueryRow(`SELECT group_concat(action, ',') FROM admin_log`).Scan(&s)
	return s
}

// A notice the person may not see (a mention in the conversation of a
// recording that is still private to its uploader) never becomes a push:
// the dispatcher reads the same filtered list as the bell.
func TestPushRespectsRecordingVisibility(t *testing.T) {
	ts, st, p := setupPush(t)
	ctx := context.Background()
	fp := newFakePush(t)
	ws, _ := st.CreateWorkspace(ctx, "De Wolven")
	anna := joined(t, ts, st, ws, "Anna")
	bas := joined(t, ts, st, ws, "Bas")
	basAcct := st.MemberAccount(ctx, meID(bas))
	if fp.subscribe(bas, "/bas", "talk") != 200 {
		t.Fatal("subscribe")
	}

	data := fakeMP3(1000)
	var rec recDoc
	anna.do("POST", "/api/recordings", map[string]any{"name": "Repetitie", "day": "2026-12-12", "size": len(data)}, &rec)
	chunk(anna, rec.ID, 0, data)
	anna.do("POST", "/api/recordings/"+itoa(rec.ID)+"/complete", nil, nil)
	var cm struct{ ID int64 }
	if code := anna.do("POST", "/api/recordings/"+itoa(rec.ID)+"/comments", map[string]any{"at": 4, "body": "intro te snel"}, &cm); code != 201 {
		t.Fatalf("comment = %d", code)
	}
	var conv int64
	st.DB.QueryRow(`SELECT conversation_id FROM messages WHERE id = ?`, cm.ID).Scan(&conv)
	if conv == 0 {
		t.Fatal("no conversation")
	}
	// A mention notice for Bas on it, as if made by a bug elsewhere.
	forge := func() {
		st.DB.Exec(`INSERT INTO notices(member_id, kind, conversation_id, message_id, by_member, created_at) VALUES (?, 'mention', ?, ?, ?, ?)`,
			meID(bas), conv, cm.ID, meID(anna), time.Now().UnixMilli())
		p.deliver(ctx, basAcct)
		p.wg.Wait()
	}
	forge()
	if n := len(fp.messages("/bas")); n != 0 {
		t.Fatalf("pushed a notice about a private recording: %+v", fp.messages("/bas"))
	}
	// Shared with the band: now Bas may read it. The marks move only over
	// notices Bas may see, so the one made while it was private was held,
	// never dropped: it goes now, once, by whichever pass reads it first
	// (the dispatcher kicked by the share, or this one).
	share(t, anna, rec.ID)
	p.deliver(ctx, basAcct)
	p.wg.Wait()
	if got := fp.messages("/bas"); len(got) != 1 || got[0].Tag != "akkoord-n1" {
		t.Fatalf("after sharing, the held notice: %+v", got)
	}
	// The next one is pushed, once.
	forge()
	got := fp.messages("/bas")
	if len(got) != 2 || got[1].Tag != "akkoord-n2" || !strings.HasPrefix(got[1].Body, "Anna noemde je in ") {
		t.Fatalf("after sharing: %+v", got)
	}
	for _, m := range got {
		if strings.Contains(m.Body, "intro te snel") {
			t.Fatal("comment text in a push")
		}
	}
}

func TestAlertKinds(t *testing.T) {
	for _, c := range []struct {
		n    store.BandNotice
		kind string
		body string
	}{
		{store.BandNotice{Notice: store.Notice{ID: 8, Kind: "crew"}}, "", ""},
		{store.BandNotice{Notice: store.Notice{ID: 9, Kind: "reminder", Conv: 3, ConvTitle: "Secret"}}, "reminders", "Wil je nog stemmen op het voorstel?"},
		{store.BandNotice{Notice: store.Notice{ID: 10, Kind: "reminder", Day: "2026-03-12", What: "avond", Event: 12}}, "datum", "Wil je je beschikbaarheid voor 12 maart (avond) invullen?"},
		{store.BandNotice{Notice: store.Notice{ID: 1, Kind: "takes", By: "Anna"}}, "", ""},
		{store.BandNotice{Notice: store.Notice{ID: 2, Kind: "share"}}, "", ""},
		{store.BandNotice{Notice: store.Notice{ID: -3, Kind: "scene-digest", Count: 4}}, "", ""},
		{store.BandNotice{Notice: store.Notice{Kind: "scene-event", What: "series"}}, "", ""},
		{store.BandNotice{Notice: store.Notice{ID: 4, Kind: "approval", Subject: "Kees", Tier: "invaller", Joining: true}}, "requests", "Kees wil erbij als invaller: keur je het goed?"},
		{store.BandNotice{Notice: store.Notice{ID: -5, Kind: "scene-request", Band: "De Wolven", Day: "2026-03-12", Event: 9}}, "requests", "Iemand wil mee naar De Wolven, 12 maart: keur je het goed?"},
		{store.BandNotice{Notice: store.Notice{ID: -6, Kind: "scene-event", Band: "De Wolven", Day: "2026-03-12", What: "cancelled"}}, "events", "De Wolven, 12 maart is afgelast"},
		{store.BandNotice{Notice: store.Notice{ID: -7, Kind: "scene-wbw", Band: "Sanne · Koperkapel", Day: "Pizza", What: "expense"}}, "wbw", "Sanne · Koperkapel zette een uitgave met jou erin"}, // never the description,
		{store.BandNotice{Notice: store.Notice{ID: -8, Kind: "scene-wbw", Band: "Kees · Koperkapel", Day: "€ 20,00", What: "payment"}}, "wbw", "Kees · Koperkapel noteerde een Betaling met jou: klopt die?"},
		{store.BandNotice{Notice: store.Notice{ID: 11, Kind: "plan", What: "approved", PlanLabel: "Plus"}}, "requests", "De beheerder keurde jullie aanvraag voor een ander plan goed"}, // never the plan's text
		{store.BandNotice{Notice: store.Notice{ID: 12, Kind: "plan", What: "rejected"}}, "requests", "De beheerder wees jullie aanvraag voor een ander plan af"},
		{store.BandNotice{Notice: store.Notice{ID: 13, Kind: "plan", What: "ending", Day: "2026-03-12"}}, "requests", "Jullie plan loopt nog tot en met 12 maart"},
		{store.BandNotice{Notice: store.Notice{ID: 14, Kind: "plein", What: "orphan", Plein: 3, PleinTitle: "Gear", State: "rust"}}, "requests", "Gear heeft geen moderator: kies er een of draag het plein over"},
		{store.BandNotice{Notice: store.Notice{ID: 15, Kind: "plein", What: "admin", Plein: 3, PleinTitle: "Gear", Band: "De Wolven"}}, "requests", "Gear heeft geen moderator: wijs iemand aan of sluit het"},
		{store.BandNotice{Notice: store.Notice{ID: 16, Kind: "plein", What: "offer", Plein: 3, PleinTitle: "Gear", Subject: "Bas · De Wolven"}}, "requests", "Bas · De Wolven wil Gear aan je overdragen: neem je het aan?"},
		{store.BandNotice{Notice: store.Notice{ID: 17, Kind: "plein", What: "assigned", Plein: 3, PleinTitle: "Gear"}}, "", ""},
	} {
		a := alertOf(c.n)
		if c.kind == "" {
			if a != nil {
				t.Errorf("%s must never notify: %+v", c.n.Kind, a)
			}
			continue
		}
		if a == nil || a.Kind != c.kind || a.Body != c.body {
			t.Errorf("%s: %+v", c.n.Kind, a)
		}
	}
}

func TestReminderDeliveryRecheck(t *testing.T) {
	ts, st, p := setupPush(t)
	ctx := context.Background()
	fp := newFakePush(t)
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	sender, recipient := joined(t, ts, st, ws, "Jo"), joined(t, ts, st, ws, "Pim")
	acct := st.MemberAccount(ctx, meID(recipient))
	setNoticeLanguage(t, recipient, "en")
	want(t, fp.subscribe(recipient, "/pim", "datum"), 200)
	send := func(offset int) (store.Event, Alert) {
		t.Helper()
		day := dayAhead(offset)
		e := mkEvent(t, sender, day, "avond", "repetitie")
		want(t, sender.do("POST", "/api/reminders", store.Reminder{Event: e.ID, Part: e.Part, Day: e.Day}, nil), 200)
		a := fp.waitFor(t, "/pim", offset)[offset-1]
		if a.Kind != "datum" || !strings.Contains(a.Body, "(evening)") || !strings.HasSuffix(a.Path, "?event="+itoa(e.ID)+"&antwoord=avond") || strings.Contains(a.Body, "Pim") {
			t.Fatal(a)
		}
		return e, a
	}
	e, a := send(1)
	subs, err := st.PushSubs(ctx, acct, "")
	if err != nil || len(subs) != 1 || !p.reminderCurrent(subs[0], &a) {
		t.Fatal("unanswered reminder should still be eligible", err)
	}
	want(t, recipient.do("PUT", "/api/planner/availability", map[string]string{"day": e.Day, "part": e.Part, "answer": "misschien"}, nil), 204)
	if p.reminderCurrent(subs[0], &a) {
		t.Fatal("retry after answer")
	}
	_, a = send(2)
	want(t, fp.subscribe(recipient, "/pim", "events"), 200)
	if p.reminderCurrent(subs[0], &a) {
		t.Fatal("retry after disabling reminders")
	}
	want(t, fp.subscribe(recipient, "/pim", "datum"), 200)
	st.DropPushEndpoint(ctx, subs[0].Endpoint)
	if p.reminderCurrent(subs[0], &a) {
		t.Fatal("retry on a removed device")
	}
}

// Plan notices reach a band's lids on a device that opted in to requests:
// the operator's decision on a plan request, and once a week before the
// plan period ends. Never the plan's text or the operator's note.
func TestPlanNoticePush(t *testing.T) {
	ts, st, p := setupPush(t)
	ctx := context.Background()
	fp := newFakePush(t)
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	jo, pim := joined(t, ts, st, ws, "Jo"), joined(t, ts, st, ws, "Pim")
	makeAdmin(t, st, jo)
	if err := st.SavePlan(ctx, store.CLI, store.Plan{Key: "plus", Label: "Plus", Parts: "off", Description: "Geheime voorwaarden", Offered: true}); err != nil {
		t.Fatal(err)
	}
	want(t, fp.subscribe(pim, "/pim", "requests"), 200)
	want(t, pim.do("POST", "/api/band/plan/request", map[string]string{"plan": "plus", "note": "meer"}, nil), 204)
	var id int64
	st.DB.QueryRow(`SELECT id FROM plan_requests`).Scan(&id)
	want(t, jo.do("POST", "/api/admin/plan-requests/"+itoa(id), map[string]any{"approve": true, "note": "Factuur volgt"}, nil), 204)
	a := fp.waitFor(t, "/pim", 1)[0]
	if a.Kind != "requests" || a.Body != "De beheerder keurde jullie aanvraag voor een ander plan goed" || !strings.HasSuffix(a.Path, "/band/instellingen#plan") || a.Title != "Wolven" {
		t.Fatal(a)
	}
	// A week before the end, once, however often the tick runs.
	end := time.Now().Add(3 * 24 * time.Hour).Unix()
	if err := st.SetPlanUntil(ctx, store.CLI, ws, &end); err != nil {
		t.Fatal(err)
	}
	p.s.runExpiry(ctx)
	p.s.runExpiry(ctx)
	a = fp.waitFor(t, "/pim", 2)[1]
	if a.Body != "Jullie plan loopt nog tot en met "+nlDay(time.Unix(end-1, 0).Format(time.DateOnly)) {
		t.Fatal(a)
	}
	time.Sleep(100 * time.Millisecond)
	for _, m := range fp.messages("/pim") {
		if strings.Contains(m.Body, "Geheime") || strings.Contains(m.Body, "Factuur") {
			t.Fatal("plan text pushed", m)
		}
	}
	if n := len(fp.messages("/pim")); n != 2 {
		t.Fatal("pushed again", fp.messages("/pim"))
	}
}

// A moved date says where it is now in every language: the weekday and day,
// the start (or the day part) and the place; the path opens the new month.
func TestMovedAlertSaysWhere(t *testing.T) {
	n := store.BandNotice{Notice: store.Notice{ID: 21, Kind: "event", Event: 7, Day: "2027-01-07", What: "moved", EventKind: "repetitie", By: "Anna",
		NewDay: "2027-02-05", NewPart: "avond", NewStart: "19:30", NewPlace: "Oefenhok Noord"}}
	for i, body := range []string{
		"De repetitie van 7 januari is verplaatst naar vr 5 februari, 19:30, Oefenhok Noord (door Anna)",
		"The rehearsal on 7 January has moved to Fri 5 February, 19:30, Oefenhok Noord (by Anna)",
		"Die Probe am 7. Januar wurde verlegt auf Fr 5. Februar, 19:30, Oefenhok Noord (von Anna)",
		"La répétition du 7 janvier change : désormais ven. 5 février, 19:30, Oefenhok Noord (par Anna)",
	} {
		a := noticeLanguage(i).alertOf(n)
		if a == nil || a.Body != body || a.Kind != "events" || a.Path != "/planner/2027-02?event=7" {
			t.Errorf("%s: %+v", noticeCodes[i], a)
		}
	}
	// Without a start time: the day part. Without the event (deleted): the old line.
	n.NewStart, n.NewPlace = "", ""
	if a := alertOf(n); a.Body != "De repetitie van 7 januari is verplaatst naar vr 5 februari, avond (door Anna)" {
		t.Errorf("day part: %+v", a)
	}
	n.NewDay = ""
	if a := alertOf(n); a.Body != "De repetitie van 7 januari is verplaatst (door Anna)" || a.Path != "/planner/2027-01?event=7" {
		t.Errorf("no event: %+v", a)
	}
}

// An approval notice for "Een tweede lid keurt goed" lands on its anchor with
// the request in the query, before the hash, so the page can reveal it.
func TestAlertApprovalQueryBeforeHash(t *testing.T) {
	a := alertOf(store.BandNotice{Notice: store.Notice{ID: 7, Kind: "approval", OneLid: true, Request: 42, Subject: "Mira"}, HomeSlug: "wolven"})
	if a == nil || a.Path != "/b/wolven/band/instellingen?vraag=42#toegang" {
		t.Fatalf("path %+v", a)
	}
	b := alertOf(store.BandNotice{Notice: store.Notice{ID: 8, Kind: "approval", Request: 43, Subject: "Mira", Joining: true}, HomeSlug: "wolven"})
	if b == nil || b.Path != "/b/wolven/band/leden?vraag=43" {
		t.Fatalf("path %+v", b)
	}
}

// One notice path table (A1 2C): for every kind, push and mail open the
// notice's own path (store.NoticePath, what the bell opens), in its band;
// they say it under the person's existing choice for that kind, or never;
// and a named test proves who may see it.
func TestNoticePathPerKind(t *testing.T) {
	at := 0.4
	for _, c := range []struct {
		n    store.Notice
		push string // the device and mail choice it falls under; "" never pushed or mailed
		who  string // the test that proves the audience
	}{
		{store.Notice{Kind: "mention", Conv: 3, Message: 4, By: "Anna"}, "talk", "catchup_test.go"},
		{store.Notice{Kind: "reply", Conv: 3, Message: 4, By: "Anna"}, "talk", "cardpublish_test.go"},
		{store.Notice{Kind: "dm", Conv: 3, Message: 4, By: "Anna"}, "talk", "bericht_test.go"},
		{store.Notice{Kind: "mededeling", Conv: 3, Message: 4, By: "Anna"}, "mededeling", "announce_test.go"},
		{store.Notice{Kind: "vraag", Conv: 3}, "requests", "publicquestion_test.go"},
		{store.Notice{Kind: "share", Conv: 3, Message: 4}, "", "push_test.go"},
		{store.Notice{Kind: "connect"}, "", "noticepath_test.go"},
		{store.Notice{Kind: "space", Space: 2}, "", "noticepath_test.go"},
		{store.Notice{Kind: "comment", Recording: 5, At2: &at, Message: 9, By: "Bas", RecName: "Repetitie"}, "talk", "noticepath_test.go"},
		{store.Notice{Kind: "judge", Night: "n2026-12-12_avond_0", Count: 2}, "", "judge_test.go"},
		{store.Notice{Kind: "fotos", Night: "n2026-12-12_avond_5", What: "pub"}, "", "publicphotos_test.go"},
		{store.Notice{Kind: "approval", Request: 7, Subject: "Kees", Tier: "invaller", Joining: true}, "requests", "tiers_test.go"},
		{store.Notice{Kind: "approval", Request: 7, Subject: "Kees", OneLid: true}, "requests", "tiers_test.go"},
		{store.Notice{Kind: "aanvraag", What: "binnen", Subject: "Kees", For: "Kees"}, "requests", "personal_test.go"},
		{store.Notice{Kind: "aanvraag", Subject: "Kees", Day: "2027-01-02"}, "requests", "links_test.go"},
		{store.Notice{Kind: "reminder", Event: 7, Day: "2027-01-02", What: "avond"}, "datum", "reminders_test.go"},
		{store.Notice{Kind: "reminder", Conv: 8}, "reminders", "reminders_test.go"},
		{store.Notice{Kind: "event", Event: 7, Day: "2027-01-02", What: "moved", EventKind: "repetitie", NewDay: "2027-02-05"}, "events", "noticepath_test.go"},
		{store.Notice{Kind: "event", Event: 7, Day: "2027-01-02", What: "cancelled", EventKind: "optreden"}, "events", "noticepath_test.go"},
		{store.Notice{Kind: "event", Day: "2027-01-02", What: "cancelled", EventKind: "optreden"}, "events", "noticepath_test.go"},
		{store.Notice{Kind: "event", Event: 7, Day: "2027-01-02", What: "changed", EventKind: "optreden"}, "events", "mediationnotice_test.go"},
		{store.Notice{Kind: "event", Event: 7, Day: "2027-01-02", What: "set", EventKind: "optreden"}, "events", "briefchange_test.go"},
		{store.Notice{Kind: "event", Event: 7, Day: "2027-01-02", What: "playing", EventKind: "optreden", Subject: "Vera"}, "events", "briefperson_test.go"},
		{store.Notice{Kind: "event", Event: 7, Day: "2027-01-02", What: "samenGevraagd", EventKind: "optreden"}, "events", "samen_test.go"},
		{store.Notice{Kind: "invullen", Event: 7, Day: "2027-01-02"}, "", "availabilityfor_test.go"},
		{store.Notice{Kind: "crew", What: "host:4", Event: 7, Day: "2027-01-02"}, "", "crew_test.go"},
		{store.Notice{Kind: "plan", What: "approved"}, "requests", "push_test.go"},
		{store.Notice{Kind: "invaller", What: "ended", Subject: "Kees"}, "requests", "invallerend_test.go"},
		{store.Notice{Kind: "release", Subject: "Covers", Page: "/scene/bands/2/r/9"}, "requests", "releases_test.go"},
		{store.Notice{Kind: "opheffen"}, "requests", "bandclose_test.go"},
		{store.Notice{Kind: "plein", What: "orphan", Plein: 3, PleinTitle: "Gear"}, "requests", "pleinhandover_test.go"},
		{store.Notice{Kind: "plein", What: "admin", Plein: 3, PleinTitle: "Gear"}, "requests", "pleinhandover_test.go"},
		{store.Notice{Kind: "plein", What: "report", Plein: 3, PleinTitle: "Gear"}, "", "pleinreports_test.go"},
		{store.Notice{Kind: "leerlijst", Count: 2, Day: "2027-01-02"}, "requests", "lineup_test.go"},
		{store.Notice{Kind: "stil", SubjectID: 4, Day: "2027-01-02"}, "", "drift_test.go"},
		{store.Notice{Kind: "roles"}, "", "eventlineup_test.go"},
		{store.Notice{Kind: "lid"}, "requests", "admincalls_test.go"},
		{store.Notice{Kind: "videoweg", What: "2:1", Count: 3}, "requests", "fwgone_test.go"},
		{store.Notice{Kind: "bemiddeling", Day: "2027-02-06"}, "requests", "mediationnotice_test.go"},
		{store.Notice{Kind: "lesinbox", What: "take", Recording: 8, Subject: "Pim"}, "requests", "lessoninbox_teacher_test.go"},
		{store.Notice{Kind: "lesinbox", What: "full", Page: "/setlijsten/4?lesbrief=1"}, "requests", "lessoninbox_teacher_test.go"},
		{store.Notice{Kind: "take", Recording: 5, Event: 7, Night: "n2026-12-12_avond_7", Count: 2, By: "Bas"}, "", "catchup_since_test.go"},
		{store.Notice{ID: -1, Kind: "scene-rsvp", Event: 3}, "", "social_test.go"},
		{store.Notice{ID: -1, Kind: "scene-event", What: "moved", Event: 3, Band: "Wolven", Day: "2027-01-02"}, "events", "gigannounce_test.go"},
		{store.Notice{ID: -1, Kind: "scene-event", What: "series", Event: 3}, "", "eventseries_test.go"},
		{store.Notice{ID: -1, Kind: "scene-request", Event: 3, Band: "Wolven"}, "requests", "push_test.go"},
		{store.Notice{ID: -1, Kind: "scene-digest"}, "", "following_test.go"},
		{store.Notice{ID: -1, Kind: "scene-wbw", What: "expense", Expense: 4, Band: "Kees"}, "wbw", "settle_test.go"},
		{store.Notice{ID: -1, Kind: "scene-wbw", What: "verrekenen", Band: "Wolven"}, "wbw", "settle_test.go"},
		{store.Notice{ID: -1, Kind: "scene-prikbord", What: "reaction", Post: 3, Day: "2027-01-02"}, "requests", "prikbord_test.go"},
		{store.Notice{ID: -1, Kind: "scene-samen", Event: 3}, "", "samen_test.go"},
		{store.Notice{ID: -1, Kind: "scene-inval", What: "kan", Event: 3, Request: 2, Day: "2027-01-02", Band: "Wolven", Instrument: "bas"}, "requests", "invaller_test.go"},
		{store.Notice{ID: -1, Kind: "scene-inval", What: "ask", Request: 2, Day: "2027-01-02", Band: "Wolven", Instrument: "bas"}, "requests", "invaller_test.go"},
		{store.Notice{ID: -1, Kind: "scene-release", Page: "/scene/bands/2/r/9", Band: "Wolven"}, "volgen", "following_test.go"},
		{store.Notice{ID: -1, Kind: "scene-post", FollowBand: 2, Band: "Wolven"}, "volgen", "following_test.go"},
		{store.Notice{ID: -1, Kind: "scene-live", What: "broadcast", Page: "/live/4", Band: "Wolven"}, "volgen", "broadcast_followers_test.go"},
		{store.Notice{ID: -1, Kind: "scene-rec", Page: "/scene/bands/2/r/9", Band: "Wolven"}, "volgen", "recs_test.go"},
		{store.Notice{ID: -1, Kind: "scene-release_comment", Page: "/scene/bands/2/r/9#releaseComments"}, "", "releasecomments_test.go"},
		{store.Notice{ID: -1, Kind: "scene-credit", Page: "/scene/bands/2/r/9"}, "", "releaseinfo_test.go"},
		{store.Notice{ID: -1, Kind: "scene-aanhang", FollowBand: 2}, "", "aanhang_follow_test.go"},
		{store.Notice{ID: -1, Kind: "scene-spotify", What: "ready"}, "", "spotify_slots_test.go"},
		{store.Notice{ID: -1, Kind: "scene-server", What: "problems", Band: "4", Count: 1}, "beheer", "opsnotices_test.go"},
		{store.Notice{ID: -1, Kind: "scene-problem", Page: "/hulp?melding=4"}, "talk", "admincalls_test.go"},
		{store.Notice{ID: -1, Kind: "scene-vraag"}, "requests", "organiserdoor_test.go"},
		{store.Notice{ID: -1, Kind: "scene-bemiddeling", What: "nieuw", Request: 4, Day: "2027-02-06"}, "requests", "mediationnotice_test.go"},
	} {
		name := c.n.Kind + " " + c.n.What
		if c.n.ID == 0 {
			c.n.ID = 1
		}
		path := store.NoticePath(c.n)
		a := alertOf(store.BandNotice{Notice: c.n, Home: "Wolven", HomeSlug: "wolven"})
		if c.push == "" {
			if a != nil {
				t.Errorf("%s: pushed and mailed, but it stays in the bell: %+v", name, a)
			}
		} else if a == nil || a.Kind != c.push || a.Path != "/b/wolven"+path || noticeNL.mailKindLabel(a.Kind) == "" {
			t.Errorf("%s: want %s at /b/wolven%s, got %+v", name, c.push, path, a)
		}
		// A stored path is what push and mail open, as the bell does.
		if c.push != "" {
			c.n.Path = "/stored"
			if a := alertOf(store.BandNotice{Notice: c.n, HomeSlug: "wolven"}); a == nil || a.Path != "/b/wolven/stored" {
				t.Errorf("%s: stored path not used: %+v", name, a)
			}
		}
		found := false
		for _, dir := range []string{".", "../store", "../db"} {
			if _, err := os.Stat(filepath.Join(dir, c.who)); err == nil {
				found = true
			}
		}
		if !found {
			t.Errorf("%s: no audience test %s", name, c.who)
		}
	}
	// Never a comment's words in push or mail, only who and which take.
	a := alertOf(store.BandNotice{Notice: store.Notice{ID: 2, Kind: "comment", Recording: 5, By: "Bas", RecName: "Repetitie", Excerpt: "GEHEIM"}, HomeSlug: "wolven"})
	if a == nil || a.Body != "Bas reageerde op Repetitie die je volgt" || strings.Contains(a.Title+a.Body, "GEHEIM") {
		t.Fatalf("comment alert %+v", a)
	}
	// A pupil's take never names the pupil outside the bell (S98 P5).
	if a := alertOf(store.BandNotice{Notice: store.Notice{ID: 3, Kind: "lesinbox", What: "take", Recording: 8, Subject: "Pim"}, HomeSlug: "wolven"}); a == nil || strings.Contains(a.Title+a.Body, "Pim") || a.Path != "/b/wolven/opnames/8" {
		t.Fatalf("lesinbox alert %+v", a)
	}
}

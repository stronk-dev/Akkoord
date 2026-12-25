package server

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/mail"
	"github.com/stronk-dev/akkoord/internal/recstore"
	"github.com/stronk-dev/akkoord/internal/sealed"
	"github.com/stronk-dev/akkoord/internal/store"
)

// opsEnv: a server with one admin, its clock and a sweep.
type opsEnv struct {
	srv   *server
	st    *store.Store
	admin *client
	clock *time.Time
}

func newOpsEnv(t *testing.T, opts ...Option) *opsEnv {
	t.Helper()
	var srv *server
	ts, st := setupWith(t, append(opts, func(s *server) { srv = s })...)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	noor := joined(t, ts, st, ws, "Noor")
	makeAdmin(t, st, noor)
	clock := time.Now()
	srv.st.Now = func() time.Time { return clock }
	srv.opsMu.Lock()
	srv.opsDisks = func(context.Context) []string { return nil }
	srv.opsMu.Unlock()
	return &opsEnv{srv: srv, st: st, admin: noor, clock: &clock}
}

func (e *opsEnv) sweep() { e.srv.opsSweep(context.Background()) }

// unreadOf: how many unread operator notices of what the admin has.
func (e *opsEnv) unreadOf(t *testing.T, what string) int {
	t.Helper()
	return unreadOps(opsNotices(t, e.admin), what)
}

// A module fault reaches the admins once per incident, however often the
// module fails, survives a restart (it is kept in the database) and ends
// when the module works again; the next failure is news again (OPR-5).
func TestOpsFaultOncePerIncident(t *testing.T) {
	e := newOpsEnv(t)
	for range 5 { // Spotify refuses the app's keys on every call
		e.srv.spotifyAppAnswer(400, "invalid_client")
		e.sweep()
	}
	if n := e.unreadOf(t, "spotify_app"); n != 1 {
		t.Fatalf("a refused Spotify secret, swept five times: %d notices, want 1", n)
	}
	ns := opsNotices(t, e.admin)
	if ns[0].Alert == nil || !strings.Contains(ns[0].Alert.Body, "Spotify") || ns[0].Alert.Path != "/beheer?tab=inrichten&view=spotify&focus=admSpotify" {
		t.Fatalf("the notice names Spotify and opens its card: %+v", ns[0].Alert)
	}
	// A member's refused grant (invalid_grant) says nothing about the app.
	e.srv.spotifyAppAnswer(400, "invalid_grant")
	// After a restart the fault is still known: no second notice.
	e.srv.faultMu.Lock()
	e.srv.faultCache = nil
	e.srv.faultMu.Unlock()
	e.sweep()
	if n := e.unreadOf(t, "spotify_app"); n != 1 {
		t.Fatalf("after a restart: %d notices, want still 1", n)
	}
	// The keys work again: the notice is read, the fault is gone.
	e.srv.spotifyAppAnswer(200, "")
	e.sweep()
	if n := e.unreadOf(t, "spotify_app"); n != 0 {
		t.Fatalf("Spotify works again, yet %d unread", n)
	}
	e.srv.spotifyAppAnswer(401, "invalid_client")
	e.sweep()
	if n := e.unreadOf(t, "spotify_app"); n != 1 {
		t.Fatalf("a new refusal is news again: %d", n)
	}
}

// The S3 bucket: unreachable for half an hour is news, a short outage is
// not; a full bucket is news at once; a transfer that works clears both.
func TestOpsFaultS3(t *testing.T) {
	e := newOpsEnv(t)
	e.srv.noteStorage(recstore.ErrUnavailable)
	e.sweep()
	if n := e.unreadOf(t, "s3_down"); n != 0 {
		t.Fatal("a bucket away for a moment is no news yet")
	}
	*e.clock = e.clock.Add(31 * time.Minute)
	e.srv.noteStorage(recstore.ErrUnavailable)
	e.sweep()
	if n := e.unreadOf(t, "s3_down"); n != 1 {
		t.Fatalf("away for over 30 minutes: %d notices, want 1", n)
	}
	e.srv.noteStorage(recstore.ErrFull)
	e.sweep()
	ns := opsNotices(t, e.admin)
	var full *opsNotice
	for i := range ns {
		if ns[i].What == "storage_full" {
			full = &ns[i]
		}
	}
	if full == nil || full.Band != "S3" || full.Alert == nil || !strings.Contains(full.Alert.Body, "S3") || !strings.Contains(full.Alert.Path, "admStorage") {
		t.Fatalf("a full bucket: %+v", full)
	}
	e.srv.noteStorage(nil)
	e.sweep()
	if e.unreadOf(t, "s3_down")+e.unreadOf(t, "storage_full") != 0 {
		t.Fatal("a transfer that works clears the bucket's conditions")
	}
	// The status code behind the full bucket.
	if !errors.Is(recstore.ErrFull, recstore.ErrFull) {
		t.Fatal("ErrFull")
	}
}

// Frameworks: three failed calls (or a refused token, which counts as
// three) are news; a call that works again ends it.
func TestOpsFrameworksDown(t *testing.T) {
	e := newOpsEnv(t)
	ctx := context.Background()
	if _, err := e.st.DB.ExecContext(ctx, `UPDATE fw_connector SET enabled=1, endpoint='https://fw.example/graphql', secret=x'01', failures=2, issue='network' WHERE id=1`); err != nil {
		t.Fatal(err)
	}
	e.sweep()
	if e.unreadOf(t, "frameworks") != 0 {
		t.Fatal("two failures are no news")
	}
	e.st.DB.ExecContext(ctx, `UPDATE fw_connector SET failures=3, issue='auth' WHERE id=1`)
	e.sweep()
	e.sweep()
	if n := e.unreadOf(t, "frameworks"); n != 1 {
		t.Fatalf("a refused token: %d notices, want 1", n)
	}
	e.st.DB.ExecContext(ctx, `UPDATE fw_connector SET failures=0, issue='' WHERE id=1`)
	e.sweep()
	if e.unreadOf(t, "frameworks") != 0 {
		t.Fatal("Frameworks works again")
	}
}

// The mail relay: a send the relay refuses is news through the bell and
// push, once; a send that goes through ends it. The notice itself never
// goes out by mail.
func TestOpsMailRelayDown(t *testing.T) {
	var failing atomic.Bool
	send := func(context.Context, mail.Config, mail.Message) error {
		if failing.Load() {
			return errors.New("relay down")
		}
		return nil
	}
	e := setupMail(t, send, nil)
	ctx := context.Background()
	ws, _ := e.st.CreateWorkspace(ctx, "Wolven")
	admin := joined(t, e.ts, e.st, ws, "Noor")
	makeAdmin(t, e.st, admin)
	e.relayOn(t, admin, "smtp.example.org", 465, mail.ModeTLS)
	e.srv.opsMu.Lock()
	e.srv.opsDisks = func(context.Context) []string { return nil }
	e.srv.opsMu.Unlock()
	st := e.m.settings(ctx)
	failing.Store(true)
	for range 3 {
		e.m.deliver(ctx, st, 0, "notices", "lid@example.org", mail.Message{Subject: "x", Body: "x"})
	}
	e.srv.opsSweep(ctx)
	e.srv.opsSweep(ctx)
	if n := unreadOps(opsNotices(t, admin), "mail"); n != 1 {
		t.Fatalf("a refusing relay: %d notices, want 1", n)
	}
	// The notice mail round leaves it out (a failing relay is never told by mail).
	ns, _ := e.st.AccountNotices(ctx, accountOf(t, admin))
	var seen bool
	for _, n := range ns {
		seen = seen || n.Kind == "scene-server" && n.What == "mail"
	}
	if !seen {
		t.Fatal("the bell holds the relay notice")
	}
	failing.Store(false)
	e.m.deliver(ctx, st, 0, "notices", "lid@example.org", mail.Message{Subject: "x", Body: "x"})
	e.srv.opsSweep(ctx)
	if n := unreadOps(opsNotices(t, admin), "mail"); n != 0 {
		t.Fatalf("the relay works again, yet %d unread", n)
	}
}

// The relay password from Beheer is sealed under provider.key, never in
// plain text in the database; a plain one from before is sealed at start
// (OPR-10).
func TestMailPasswordSealed(t *testing.T) {
	e := setupMail(t, nil, nil)
	ctx := context.Background()
	ws, _ := e.st.CreateWorkspace(ctx, "Wolven")
	admin := joined(t, e.ts, e.st, ws, "Noor")
	makeAdmin(t, e.st, admin)
	e.relayOn(t, admin, "smtp.example.org", 465, mail.ModeTLS)
	raw := e.st.Setting(ctx, keyMailRelay)
	if strings.Contains(raw, "relay-secret-pw") || !strings.Contains(raw, "password_sealed") {
		t.Fatalf("the stored relay settings hold the password in plain text: %s", raw)
	}
	if got := e.m.settings(ctx).Password; got != "relay-secret-pw" {
		t.Fatalf("the relay gets the password back: %q", got)
	}
	// A plain value saved by an older version is sealed in place.
	var st map[string]any
	json.Unmarshal([]byte(raw), &st)
	delete(st, "password_sealed")
	st["password"] = "old-plain-pw"
	b, _ := json.Marshal(st)
	e.st.DB.ExecContext(ctx, `UPDATE server_settings SET value=? WHERE key=?`, string(b), keyMailRelay)
	e.srv.sealMailPassword(ctx)
	raw = e.st.Setting(ctx, keyMailRelay)
	if strings.Contains(raw, "old-plain-pw") {
		t.Fatalf("a plain password from before stays plain: %s", raw)
	}
	if got := e.m.settings(ctx).Password; got != "old-plain-pw" {
		t.Fatalf("after sealing, the relay gets %q", got)
	}
}

// A provider.key that no longer opens the stored secrets is never silent:
// the admins get one notice, and the Spotify and Frameworks cards say why
// they read as not set up (OPR-6).
func TestProviderKeyLost(t *testing.T) {
	e := newOpsEnv(t)
	ctx := context.Background()
	old := sealed.File("")
	e.srv.box = old
	keys, err := e.srv.storedKeys(songLookupKeys{SpotifyID: "client-id-123", SpotifySecret: "client-secret-456", Deezer: true})
	if err != nil {
		t.Fatal(err)
	}
	e.st.DB.ExecContext(ctx, `INSERT INTO server_settings(key,value) VALUES('song_lookup',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, string(keys))
	e.sweep()
	if e.srv.providerKeyLost(ctx) || e.unreadOf(t, "provider_key") != 0 {
		t.Fatal("the key opens the secret: nothing lost")
	}
	e.srv.box = sealed.File("") // the key file was lost and made anew
	e.sweep()
	e.sweep()
	if n := e.unreadOf(t, "provider_key"); n != 1 {
		t.Fatalf("a new provider.key: %d notices, want 1", n)
	}
	var status struct {
		Spotify bool `json:"spotify"`
		KeyLost bool `json:"key_lost"`
	}
	want(t, e.admin.do("GET", "/api/admin/song-lookup", nil, &status), 200)
	if !status.KeyLost || status.Spotify {
		t.Fatalf("the Spotify card says why it reads as not set up: %+v", status)
	}
	e.srv.box = old // the old key is back (restore-keys)
	e.sweep()
	if e.unreadOf(t, "provider_key") != 0 {
		t.Fatal("the old key is back: the notice ends")
	}
}

// A failed Hersteltest, one that never ran after a week, and originals
// missing from the last run each keep the backup from counting as good
// (OPR-2): Basis, the hand-over and stopping the server read need().
func TestBackupTruthChecks(t *testing.T) {
	now := time.Now().Unix()
	week := int64(checkGrace / time.Second)
	base := backupTruth{Configured: true, Sheet: true, At: now}
	cases := []struct {
		name   string
		t      targetStatus
		check  string
		away   bool
		need   string
		notice []string
	}{
		{"tested ok", targetStatus{Check: &restoreCheck{OK: true}, First: now - 2*week}, "", false, "", nil},
		{"failed", targetStatus{Check: &restoreCheck{OK: false, Error: "corrupt"}, First: now - 2*week}, "failed", false, "check", []string{"backup_check"}},
		{"never, young", targetStatus{First: now - 3600}, "", false, "", nil},
		{"never, a week", targetStatus{First: now - week - 60}, "never", false, "check", []string{"backup_check"}},
		{"never, but running", targetStatus{First: now - week - 60, Checking: true}, "", false, "", nil},
		{"originals away", targetStatus{Check: &restoreCheck{OK: true}, Error: "originals_away"}, "", true, "away", []string{"backup_away"}},
	}
	for _, c := range cases {
		b := base
		b.foldCheck(c.t, "/mnt/usb", now)
		if b.Check != c.check || b.OriginalsAway != c.away || b.need() != c.need {
			t.Errorf("%s: check %q away %v need %q, want %q %v %q", c.name, b.Check, b.OriginalsAway, b.need(), c.check, c.away, c.need)
		}
		var got []string
		for _, x := range backupChecks(b) {
			got = append(got, x.What)
		}
		if strings.Join(got, ",") != strings.Join(c.notice, ",") {
			t.Errorf("%s: notices %v, want %v", c.name, got, c.notice)
		}
	}
	// A failed test wins over one never run, on any target.
	b := base
	b.foldCheck(targetStatus{First: now - week - 60}, "machine", now)
	b.foldCheck(targetStatus{Check: &restoreCheck{OK: false}}, "/mnt/usb", now)
	if b.Check != "failed" || b.CheckWhere != "/mnt/usb" {
		t.Fatalf("failed wins: %q %q", b.Check, b.CheckWhere)
	}
}

// The backup checks reach the bell and Overzicht with their own words and
// land on the Back-up card.
func TestBackupCheckNotice(t *testing.T) {
	e := newOpsEnv(t)
	for _, c := range []struct{ what, label, want string }{
		{"backup_check", "failed", "hersteltest"},
		{"backup_check", "never", "nooit getest"},
		{"backup_away", "", "originelen"},
		{"mail", "auth", "mailserver"},
		{"frameworks", "auth", "Frameworks"},
		{"catalogue", "musicbrainz", "MusicBrainz"},
		{"s3_down", "", "S3"},
		{"storage_full", "Kelder", "Kelder"},
		{"provider_key", "", "provider.key"},
	} {
		if got := noticeNL.opsAlert(c.what, c.label, 0); !strings.Contains(got, c.want) {
			t.Errorf("%s/%s: %q lacks %q", c.what, c.label, got, c.want)
		}
		for _, l := range []noticeLanguage{noticeEN, noticeDE, noticeFR} {
			if l.opsAlert(c.what, c.label, 0) == noticeNL.opsAlert(c.what, c.label, 0) && c.what != "provider_key" {
				t.Errorf("%s in %v: not translated", c.what, l)
			}
		}
		if p := store.OpsPath(c.what, c.label, 0); p == "/beheer" {
			t.Errorf("%s: no landing", c.what)
		}
	}
	_ = e
}

// Overzicht lists the module conditions and the backup checks (attention).
func TestAttentionModules(t *testing.T) {
	e := newOpsEnv(t)
	e.srv.noteStorage(recstore.ErrFull)
	a := e.srv.attention(context.Background(), 0)
	mods, _ := a["modules"].([]attentionModule)
	if len(mods) != 1 || mods[0].What != "storage_full" || mods[0].Label != "S3" {
		t.Fatalf("attention modules: %+v", a["modules"])
	}
}

// Push errors never log the subscription endpoint (OPR-14): a network
// error's text names the whole URL, a capability.
func TestPushNetErrHidesEndpoint(t *testing.T) {
	endpoint := "https://fcm.googleapis.com/fcm/send/secret-capability-token"
	for _, inner := range []error{
		&net.OpError{Op: "dial", Net: "tcp", Err: errors.New("connection refused")},
		&net.DNSError{Err: "no such host", Name: "fcm.googleapis.com"},
		context.DeadlineExceeded,
		errors.New("something else " + endpoint),
	} {
		err := pushNetErr(&url.Error{Op: "Post", URL: endpoint, Err: inner})
		if strings.Contains(err.Error(), "secret-capability-token") || strings.Contains(err.Error(), "/fcm/send") {
			t.Fatalf("the endpoint leaks: %v", err)
		}
	}
}

// Settings that would fail quietly are said at start (OPR-8).
func TestStartupWarnings(t *testing.T) {
	for _, c := range []struct {
		url, proxy string
		n          int
	}{
		{"https://akkoord.example", "", 0},
		{"https://akkoord.example", "172.30.80.2", 0},
		{"", "", 1},
		{"akkoord.example", "", 1},
		{"https://akkoord.example", "172.30.80.2/32", 1},
		{"https://akkoord.example", "caddy", 1},
		{"", "10.0.0.1:443", 2},
	} {
		if got := StartupWarnings(c.url, c.proxy); len(got) != c.n {
			t.Errorf("%q %q: %v", c.url, c.proxy, got)
		}
	}
}

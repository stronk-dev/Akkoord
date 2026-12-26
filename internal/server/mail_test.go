package server

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
	"github.com/stronk-dev/akkoord/internal/mail"
	"github.com/stronk-dev/akkoord/internal/mail/mailtest"
	"github.com/stronk-dev/akkoord/internal/store"
)

// sentMail is what the test sender got.
type sentMail struct {
	cfg mail.Config
	msg mail.Message
}

type mailBox struct {
	mu   sync.Mutex
	got  []sentMail
	fail atomic.Value // a mail.Error class to fail with ("" none)
}

func (b *mailBox) send(_ context.Context, c mail.Config, m mail.Message) error {
	if c.Check() != nil {
		return &mail.Error{Class: mail.Invalid}
	}
	if _, err := mail.Build(c, m, time.Now()); err != nil {
		return err
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	b.got = append(b.got, sentMail{c, m})
	return nil
}

func (b *mailBox) all() []sentMail {
	b.mu.Lock()
	defer b.mu.Unlock()
	return append([]sentMail(nil), b.got...)
}

// wait for n mails in total (links someone asked for go in the background).
func (b *mailBox) wait(t *testing.T, n int) []sentMail {
	t.Helper()
	end := time.Now().Add(3 * time.Second)
	for time.Now().Before(end) {
		if m := b.all(); len(m) >= n {
			return m
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("want %d mails, got %+v", n, b.all())
	return nil
}

type mailEnvT struct {
	ts    *httptest.Server
	st    *store.Store
	m     *mailer
	box   *mailBox
	clock *atomic.Int64 // unix ms of the mail clock
	srv   *server
}

func (e *mailEnvT) at(t time.Time) { e.clock.Store(t.UnixMilli()) }

func setupMail(t *testing.T, send func(context.Context, mail.Config, mail.Message) error, roots *mailtest.Server) *mailEnvT {
	conn, err := dbtest.Open(context.Background(), filepath.Join(t.TempDir(), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	e := &mailEnvT{box: &mailBox{}, clock: &atomic.Int64{}}
	e.clock.Store(time.Now().UnixMilli())
	if send == nil {
		send = e.box.send
	}
	var opt Option
	now := func() time.Time { return time.UnixMilli(e.clock.Load()) }
	if roots != nil {
		opt = withMailTest(send, roots.Roots, now)
	} else {
		opt = withMailTest(send, nil, now)
	}
	h := New(conn, opt, WithPublicURL("https://akkoord.example")).(Handler)
	e.ts = httptest.NewServer(h)
	t.Cleanup(func() { e.ts.Close(); h.Close() })
	e.st, e.m, e.srv = &store.Store{DB: conn}, h.jobs.s.mail, h.jobs.s
	e.m.quiet = false
	return e
}

// relayOn configures a relay, sends a test mail and switches the uses on.
func (e *mailEnvT) relayOn(t *testing.T, admin *client, host string, port int, mode string) {
	t.Helper()
	var st struct{ Rev int64 }
	want(t, admin.do("GET", "/api/admin/mail", nil, &st), 200)
	want(t, admin.do("PUT", "/api/admin/mail", map[string]any{"rev": st.Rev, "host": host, "port": port, "mode": mode, "user": "relay-user",
		"password": "relay-secret-pw", "from": "akkoord@example.org", "from_name": "Akkoord"}, &st), 200)
	var res struct{ OK bool }
	want(t, admin.do("POST", "/api/admin/mail/test", map[string]any{"to": "beheer@example.org"}, &res), 200)
	if !res.OK {
		t.Fatal("test mail failed")
	}
	want(t, admin.do("GET", "/api/admin/mail", nil, &st), 200)
	want(t, admin.do("PUT", "/api/admin/mail", map[string]any{"rev": st.Rev, "notices": true, "digest": true, "recovery": true}, nil), 200)
}

var mailLinkRe = regexp.MustCompile(`https://akkoord\.example(/m/[vhu]/[A-Za-z0-9_.-]+)(\?soort=[a-z]+)?`)

func links(m sentMail) []string {
	var out []string
	for _, x := range mailLinkRe.FindAllStringSubmatch(m.msg.Body, -1) {
		out = append(out, x[1]+x[2])
	}
	return out
}

// form posts a browser form (same origin) and returns the status and page.
func (c *client) form(path string, hdr map[string]string, values url.Values) (int, string) {
	c.t.Helper()
	req, _ := http.NewRequest("POST", c.url+path, strings.NewReader(values.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("Sec-Fetch-Site", "same-origin")
	for k, v := range hdr {
		req.Header.Set(k, v)
	}
	res, err := c.c.Do(req)
	if err != nil {
		c.t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return res.StatusCode, string(b)
}

func (c *client) page(path string) (int, string) {
	c.t.Helper()
	res, err := c.c.Get(c.url + path)
	if err != nil {
		c.t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return res.StatusCode, string(b)
}

type mailOut struct {
	Available, Verified, Notices, Digest, Recovery, Off, Failing bool
	Address                                                      string
	Kinds                                                        []string
	DigestOn                                                     bool `json:"digest_on"`
}

// confirm adds address for c and follows the link from the mail.
func (e *mailEnvT) confirm(t *testing.T, c *client, address string) {
	t.Helper()
	n := len(e.box.all())
	want(t, c.do("PUT", "/api/mail/address", map[string]string{"address": address}, nil), 200)
	ms := e.box.wait(t, n+1)
	l := links(ms[n])
	if len(l) != 1 || !strings.HasPrefix(l[0], "/m/v/") {
		t.Fatalf("verify mail: %+v", ms[n].msg)
	}
	if code, _ := c.form(l[0], nil, url.Values{"soort": {"ja"}}); code != 200 {
		t.Fatalf("verify = %d", code)
	}
}

func TestMailAdminRelay(t *testing.T) {
	var logs bytes.Buffer
	old := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&logs, nil)))
	defer slog.SetDefault(old)

	relay := mailtest.New(t, func(s *mailtest.Server) { s.User, s.Pass = "relay-user", "relay-secret-pw" })
	e := setupMail(t, mail.Send, relay)
	ctx := context.Background()
	ws, _ := e.st.CreateWorkspace(ctx, "De Wolven")
	anna := joined(t, e.ts, e.st, ws, "Anna")
	bas := joined(t, e.ts, e.st, ws, "Bas")
	makeAdmin(t, e.st, anna)
	want(t, bas.do("GET", "/api/admin/mail", nil, nil), 404)

	var st map[string]any
	want(t, anna.do("GET", "/api/admin/mail", nil, &st), 200)
	if st["configured"] != false || st["test_ok"] != false {
		t.Fatalf("fresh server: %v", st)
	}
	// Members see nothing to switch on until the relay works.
	var me mailOut
	want(t, bas.do("GET", "/api/mail", nil, &me), 200)
	if me.Available {
		t.Fatal("mail available without a relay")
	}
	rev := int64(st["rev"].(float64))
	// Plain SMTP only to a relay on this machine; unknown fields refused.
	want(t, anna.do("PUT", "/api/admin/mail", map[string]any{"rev": rev, "host": "relay.example.org", "port": 25, "mode": "local", "from": "akkoord@example.org"}, nil), 400)
	want(t, anna.do("PUT", "/api/admin/mail", map[string]any{"rev": rev, "secret": "x"}, nil), 400)
	want(t, anna.do("PUT", "/api/admin/mail", map[string]any{"rev": rev, "host": relay.Host, "port": relay.PortN(), "mode": "starttls", "user": "relay-user",
		"password": "relay-secret-pw", "from": "akkoord@example.org", "from_name": "Akkoord"}, &st), 200)
	if st["password_set"] != true || st["password"] != nil || strings.Contains(mustJSON(st), "relay-secret-pw") {
		t.Fatalf("status leaks the password: %v", st)
	}
	// The uses unlock only after a test mail that went through.
	want(t, anna.do("PUT", "/api/admin/mail", map[string]any{"rev": int64(st["rev"].(float64)), "notices": true}, nil), 409)
	var res struct {
		OK    bool
		Class string
	}
	want(t, anna.do("POST", "/api/admin/mail/test", map[string]any{"to": "beheer@example.org"}, &res), 200)
	if !res.OK || res.Class != "sent" {
		t.Fatalf("test mail: %+v", res)
	}
	got := relay.Messages()
	if len(got) != 1 || got[0].To != "beheer@example.org" || !got[0].TLS || got[0].User != "relay-user" || !strings.Contains(got[0].Data, "Subject: Testmail van Akkoord") {
		t.Fatalf("relay got %+v", got)
	}
	want(t, anna.do("GET", "/api/admin/mail", nil, &st), 200)
	want(t, anna.do("PUT", "/api/admin/mail", map[string]any{"rev": int64(st["rev"].(float64)), "notices": true, "recovery": true}, &st), 200)
	want(t, bas.do("GET", "/api/mail", nil, &me), 200)
	if !me.Available || !me.Notices || !me.Recovery || me.Digest {
		t.Fatalf("member view: %+v", me)
	}
	// A wrong password: a failed test names the step, not the relay's answer.
	want(t, anna.do("PUT", "/api/admin/mail", map[string]any{"rev": int64(st["rev"].(float64)), "password": "wrong-password-x"}, &st), 200)
	want(t, anna.do("POST", "/api/admin/mail/test", map[string]any{"to": "beheer@example.org"}, &res), 200)
	if res.OK || res.Class != "auth" {
		t.Fatalf("wrong password: %+v", res)
	}
	want(t, bas.do("GET", "/api/mail", nil, &me), 200)
	if me.Available || me.Notices {
		t.Fatalf("a changed relay needs a new test: %+v", me)
	}
	// The audit log and the server log carry no values.
	var log []store.LogEntry
	want(t, anna.do("GET", "/api/admin/log", nil, &log), 200)
	b := mustJSON(log) + logs.String()
	for _, secret := range []string{"relay-secret-pw", "wrong-password-x", "beheer@example.org", relay.Host + ":" + relay.Port} {
		if strings.Contains(b, secret) {
			t.Fatalf("%q in the logs:\n%s", secret, b)
		}
	}
	if !strings.Contains(mustJSON(log), "mail_relay") || !strings.Contains(mustJSON(log), "mail_test") || !strings.Contains(logs.String(), "outcome=auth") {
		t.Fatalf("logs: %s\n%s", mustJSON(log), logs.String())
	}
	// The CLI switch: off keeps the relay and stops everything.
	want(t, anna.do("PUT", "/api/admin/mail", map[string]any{"rev": int64(st["rev"].(float64)), "password": "relay-secret-pw"}, &st), 200)
	want(t, anna.do("POST", "/api/admin/mail/test", map[string]any{"to": "beheer@example.org"}, &res), 200)
	if err := e.st.SetMail(ctx, store.CLI, false); err != nil {
		t.Fatal(err)
	}
	want(t, bas.do("GET", "/api/mail", nil, &me), 200)
	if me.Available || !me.Off {
		t.Fatalf("switched off: %+v", me)
	}
	anon := newClient(t, e.ts.URL)
	want(t, anon.do("POST", "/api/mail/recover", map[string]string{"address": "bas@example.org"}, nil), 409)
}

func mustJSON(v any) string {
	b, _ := json.Marshal(v)
	return string(b)
}

func TestParseMailURL(t *testing.T) {
	for raw, want := range map[string]string{
		"smtps://akkoord@mail.example.org:465?from=akkoord@example.org": "tls mail.example.org 465 akkoord",
		"smtp+starttls://u@mail.example.org?from=akkoord@example.org":   "starttls mail.example.org 587 u",
		"smtp://localhost:25?from=akkoord@example.org":                  "local localhost 25 ",
	} {
		st, err := ParseMailURL(raw)
		if err != nil || st.Mode+" "+st.Host+" "+itoa(int64(st.Port))+" "+st.User != want {
			t.Fatalf("%s: %+v %v", raw, st, err)
		}
	}
	for _, bad := range []string{"smtp://relay.example.org:25?from=a@example.org", "smtps://u:pw@mail.example.org?from=a@example.org", "http://x", "smtps://mail.example.org"} {
		if _, err := ParseMailURL(bad); err == nil {
			t.Fatalf("accepted %s", bad)
		}
	}
}

func TestMailVerify(t *testing.T) {
	e := setupMail(t, nil, nil)
	ctx := context.Background()
	ws, _ := e.st.CreateWorkspace(ctx, "De Wolven")
	anna := joined(t, e.ts, e.st, ws, "Anna")
	makeAdmin(t, e.st, anna)
	e.relayOn(t, anna, "smtp.example.org", 587, "starttls")
	bas := joined(t, e.ts, e.st, ws, "Bas")
	other := joined(t, e.ts, e.st, ws, "Bas op de laptop")
	_ = other
	n := len(e.box.all())

	want(t, bas.do("PUT", "/api/mail/address", map[string]string{"address": "Bas <bas@example.org>"}, nil), 400)
	var me mailOut
	want(t, bas.do("PUT", "/api/mail/address", map[string]string{"address": " bas@example.org "}, &me), 200)
	if me.Address != "bas@example.org" || me.Verified {
		t.Fatalf("added: %+v", me)
	}
	ms := e.box.wait(t, n+1)
	v := ms[n]
	if v.msg.To != "bas@example.org" || v.msg.Unsubscribe != "" || len(links(v)) != 1 {
		t.Fatalf("verify mail: %+v", v.msg)
	}
	link := links(v)[0]
	// A link scanner's GET confirms nothing.
	if code, body := bas.page(link); code != 200 || !strings.Contains(body, "Ja, dit is mijn adres") {
		t.Fatalf("GET = %d", code)
	}
	want(t, bas.do("GET", "/api/mail", nil, &me), 200)
	if me.Verified {
		t.Fatal("GET verified the address")
	}
	// A cross-site form cannot use it.
	if code, _ := bas.form(link, map[string]string{"Sec-Fetch-Site": "cross-site"}, nil); code != 403 {
		t.Fatalf("cross-site = %d", code)
	}
	if code, body := newClient(t, e.ts.URL).form(link, nil, url.Values{"soort": {"ja"}}); code != 200 || !strings.Contains(body, "Bevestigd") {
		t.Fatalf("POST = %d %s", code, body)
	}
	want(t, bas.do("GET", "/api/mail", nil, &me), 200)
	if !me.Verified || strings.Join(me.Kinds, ",") != "requests,events,datum" {
		t.Fatalf("verified: %+v", me)
	}
	// Single use.
	if code, _ := bas.form(link, nil, nil); code != 404 {
		t.Fatalf("second use = %d", code)
	}
	// The other devices hear about it.
	if a := reclaimAlert(t, bas, "mail_added"); a == nil || a.Detail != "b…@example.org" {
		t.Fatalf("alert: %+v", a)
	}
	// Expiry: 24 hours.
	carl := joined(t, e.ts, e.st, ws, "Carl")
	n = len(e.box.all())
	want(t, carl.do("PUT", "/api/mail/address", map[string]string{"address": "carl@example.org"}, nil), 200)
	cl := links(e.box.wait(t, n+1)[n])[0]
	e.st.DB.Exec(`UPDATE mail_tokens SET expires_at = unixepoch() - 1`)
	if code, _ := carl.form(cl, nil, nil); code != 404 {
		t.Fatalf("expired = %d", code)
	}
	// Replacing a confirmed address needs a fresh sign-in (when there is a credential).
	want(t, bas.do("PUT", "/api/account/password", map[string]string{"username": "bas", "password": "lang-genoeg-1"}, nil), 200)
	staleAll(t, e.st)
	want(t, bas.do("PUT", "/api/mail/address", map[string]string{"address": "bas2@example.org"}, nil), 403)
	want(t, bas.do("DELETE", "/api/mail/address", nil, nil), 403)
	want(t, bas.do("POST", "/api/account/reauth", map[string]string{"password": "lang-genoeg-1"}, nil), 200)
	n = len(e.box.all())
	me = mailOut{}
	want(t, bas.do("DELETE", "/api/mail/address", nil, &me), 200)
	if me.Address != "" {
		t.Fatalf("removed: %+v", me)
	}
	// The removed address hears it (a security mail, no unsubscribe).
	ms = e.box.wait(t, n+1)
	if ms[n].msg.To != "bas@example.org" || !strings.Contains(ms[n].msg.Body, "verwijderd") || ms[n].msg.Unsubscribe != "" {
		t.Fatalf("removal mail: %+v", ms[n].msg)
	}
}

func TestMailNoEnumeration(t *testing.T) {
	e := setupMail(t, nil, nil)
	ctx := context.Background()
	ws, _ := e.st.CreateWorkspace(ctx, "De Wolven")
	anna := joined(t, e.ts, e.st, ws, "Anna")
	makeAdmin(t, e.st, anna)
	e.relayOn(t, anna, "smtp.example.org", 587, "starttls")
	e.confirm(t, anna, "anna@example.org")
	bas := joined(t, e.ts, e.st, ws, "Bas")

	// Adding an address that belongs to someone else answers the same.
	var a1, a2 map[string]any
	n := len(e.box.all())
	c1 := bas.do("PUT", "/api/mail/address", map[string]string{"address": "ANNA@example.org"}, &a1)
	taken := e.box.wait(t, n+1)[n]
	// One link a minute: move the log back.
	e.st.DB.Exec(`UPDATE mail_tokens SET created_at = created_at - 120`)
	e.st.DB.Exec(`UPDATE mail_sent SET at = at - 120`)
	c2 := bas.do("PUT", "/api/mail/address", map[string]string{"address": "nieuw@example.org"}, &a2)
	fresh := e.box.wait(t, n+2)[n+1]
	for _, k := range []string{"address", "added"} {
		delete(a1, k)
		delete(a2, k)
	}
	if c1 != c2 || mustJSON(a1) != mustJSON(a2) {
		t.Fatalf("answers differ: %d %v / %d %v", c1, a1, c2, a2)
	}
	if len(links(taken)) != 0 || !strings.Contains(taken.msg.Body, "hoort al bij een ander Akkoord-account") || len(links(fresh)) != 1 {
		t.Fatalf("mails: %+v / %+v", taken.msg, fresh.msg)
	}

	// Recovery: one answer for a known, an unknown and an unconfirmed address.
	anon := newClient(t, e.ts.URL)
	n = len(e.box.all())
	var r1, r2, r3 map[string]any
	k1 := anon.do("POST", "/api/mail/recover", map[string]string{"address": "Anna@Example.org"}, &r1)
	k2 := anon.do("POST", "/api/mail/recover", map[string]string{"address": "niemand@example.org"}, &r2)
	k3 := anon.do("POST", "/api/mail/recover", map[string]string{"address": "nieuw@example.org"}, &r3)
	if k1 != 202 || k1 != k2 || k2 != k3 || mustJSON(r1) != mustJSON(r2) || mustJSON(r2) != mustJSON(r3) {
		t.Fatalf("recover answers: %d %v %d %v %d %v", k1, r1, k2, r2, k3, r3)
	}
	ms := e.box.wait(t, n+1)
	time.Sleep(200 * time.Millisecond)
	if ms = e.box.all(); len(ms) != n+1 || ms[n].msg.To != "anna@example.org" {
		t.Fatalf("recovery mails: %+v", ms[n:])
	}
}

func TestMailRecovery(t *testing.T) {
	e := setupMail(t, nil, nil)
	ctx := context.Background()
	ws, _ := e.st.CreateWorkspace(ctx, "De Wolven")
	ws2, _ := e.st.CreateWorkspace(ctx, "Koperkapel")
	anna := joined(t, e.ts, e.st, ws, "Anna")
	makeAdmin(t, e.st, anna)
	e.relayOn(t, anna, "smtp.example.org", 587, "starttls")
	bas := joined(t, e.ts, e.st, ws, "Bas")
	joinWith(t, bas, e.st, ws2, "Bas")
	want(t, bas.do("PUT", "/api/account/password", map[string]string{"username": "bas", "password": "lang-genoeg-1"}, nil), 200)
	e.confirm(t, bas, "bas@example.org")

	// Signed out on a new phone: ask, get one mail with a link.
	phone := newClient(t, e.ts.URL)
	n := len(e.box.all())
	want(t, phone.do("POST", "/api/mail/recover", map[string]string{"address": "bas@example.org"}, nil), 202)
	m := e.box.wait(t, n+1)[n]
	if m.msg.To != "bas@example.org" || m.msg.Unsubscribe != "" || len(links(m)) != 1 || !strings.Contains(m.msg.Body, "30 minuten") {
		t.Fatalf("recovery mail: %+v", m.msg)
	}
	link := links(m)[0]
	// A second request within 15 minutes sends nothing.
	want(t, phone.do("POST", "/api/mail/recover", map[string]string{"address": "bas@example.org"}, nil), 202)
	time.Sleep(200 * time.Millisecond)
	if len(e.box.all()) != n+1 {
		t.Fatal("a second link within 15 minutes")
	}
	// GET signs nobody in; a cross-site POST neither.
	if code, body := phone.page(link); code != 200 || !strings.Contains(body, "Inloggen op dit apparaat") {
		t.Fatalf("GET = %d", code)
	}
	want(t, phone.do("GET", "/api/me", nil, nil), 401)
	if code, _ := phone.form(link, map[string]string{"Sec-Fetch-Site": "cross-site"}, nil); code != 403 {
		t.Fatalf("cross-site = %d", code)
	}
	// POST: signed in, all bands, no waiting.
	n = len(e.box.all())
	if code, _ := phone.form(link, nil, url.Values{"soort": {"ja"}}); code != 200 {
		t.Fatalf("POST = %d", code)
	}
	var me struct {
		Account int64
		Bands   []struct{ Name string }
	}
	want(t, phone.do("GET", "/api/me", nil, &me), 200)
	if len(me.Bands) != 2 {
		t.Fatalf("me: %+v", me)
	}
	// Single use; the old session stays and gets a notice; a security mail goes.
	if code, _ := newClient(t, e.ts.URL).form(link, nil, nil); code != 404 {
		t.Fatalf("second use = %d", code)
	}
	want(t, bas.do("GET", "/api/me", nil, nil), 200)
	if a := reclaimAlert(t, bas, "mail_recovered"); a == nil || a.Mine {
		t.Fatalf("alert: %+v", a)
	}
	sec := e.box.wait(t, n+1)[n]
	if sec.msg.To != "bas@example.org" || !strings.Contains(sec.msg.Body, "herstellink") || sec.msg.Unsubscribe != "" {
		t.Fatalf("security mail: %+v", sec.msg)
	}
	// Credentials are untouched; the recovered session may sign the old one out.
	var acc struct {
		Password int64
		Devices  []struct {
			Ref     string
			Current bool
		}
	}
	want(t, phone.do("GET", "/api/account", nil, &acc), 200)
	if acc.Password == 0 || len(acc.Devices) < 2 {
		t.Fatalf("account: %+v", acc)
	}
	for _, d := range acc.Devices {
		if !d.Current {
			want(t, phone.do("DELETE", "/api/devices/"+d.Ref, nil, nil), 204)
		}
	}
	want(t, bas.do("GET", "/api/me", nil, nil), 401)

	// An expired link: 30 minutes.
	e.st.DB.Exec(`UPDATE mail_tokens SET created_at = created_at - 3600`)
	n = len(e.box.all())
	want(t, phone.do("POST", "/api/mail/recover", map[string]string{"address": "bas@example.org"}, nil), 202)
	l2 := links(e.box.wait(t, n+1)[n])[0]
	e.st.DB.Exec(`UPDATE mail_tokens SET expires_at = unixepoch() - 1 WHERE used_at IS NULL`)
	if code, _ := newClient(t, e.ts.URL).form(l2, nil, nil); code != 404 {
		t.Fatalf("expired = %d", code)
	}
	// Recovery switched off: no link works.
	var st struct{ Rev int64 }
	want(t, anna.do("GET", "/api/admin/mail", nil, &st), 200)
	want(t, anna.do("PUT", "/api/admin/mail", map[string]any{"rev": st.Rev, "recovery": false}, nil), 200)
	want(t, phone.do("POST", "/api/mail/recover", map[string]string{"address": "bas@example.org"}, nil), 409)
}

// noticeEnv: Anna (admin) and Bas in De Wolven, Bas with a confirmed address.
func noticeEnv(t *testing.T) (*mailEnvT, *client, *client, int64) {
	e := setupMail(t, nil, nil)
	ctx := context.Background()
	ws, _ := e.st.CreateWorkspace(ctx, "De Wolven")
	anna := joined(t, e.ts, e.st, ws, "Anna")
	makeAdmin(t, e.st, anna)
	e.relayOn(t, anna, "smtp.example.org", 587, "starttls")
	bas := joined(t, e.ts, e.st, ws, "Bas")
	e.confirm(t, bas, "bas@example.org")
	return e, anna, bas, ws
}

// later: the notices so far were made 20 minutes before the mail clock.
func (e *mailEnvT) later(t *testing.T, now time.Time) {
	e.at(now)
	e.st.DB.Exec(`UPDATE notices SET created_at = ?`, now.Add(-20*time.Minute).UnixMilli())
	e.st.DB.Exec(`UPDATE mail_marks SET last_sent = 0`)
}

func TestMailNoticeKinds(t *testing.T) {
	e, anna, bas, _ := noticeEnv(t)
	ctx := context.Background()
	base := len(e.box.all())
	// Marker words in the message, a song and a note. The place may appear
	// in one spot only: a moved date's line says where it is now, the place
	// included (DESIGN §10.8, §10.15); nowhere else, and never in another mail.
	alg := channelID(t, anna, "Algemeen")
	want(t, anna.do("POST", "/api/convs/"+itoa(alg)+"/messages", map[string]any{"text": "@Bas het geheime woord is ZWEMBAD"}, nil), 201)
	anna.do("POST", "/api/songs", map[string]any{"title": "Liedje KROKODIL", "body": "[Verse]\nG\nTekst PAPEGAAI"}, nil)
	day := time.Now().AddDate(0, 0, 5).Format(time.DateOnly)
	var ev store.Event
	anna.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "repetitie", "start": "20:00", "place": "Zaal OLIFANT", "note": "Notitie GIRAF"}, &ev)
	anna.do("PUT", "/api/planner/events/"+itoa(ev.ID), map[string]any{"day": day, "part": "avond", "kind": "repetitie", "start": "21:00", "place": "Zaal OLIFANT", "rev": ev.Rev}, nil)

	// Still young: nothing yet.
	e.m.round(ctx)
	if len(e.box.all()) != base {
		t.Fatal("mailed before the wait")
	}
	// After the wait: talk is not chosen (default events and requests).
	e.later(t, time.Now().Add(time.Minute))
	e.m.round(ctx)
	ms := e.box.wait(t, base+1)
	m := ms[base].msg
	if m.To != "bas@example.org" || !strings.Contains(m.Body, "De repetitie van ") || !strings.Contains(m.Body, "verplaatst naar ") ||
		!strings.Contains(m.Body, "21:00, Zaal OLIFANT") || strings.Contains(m.Body, "noemde je") {
		t.Fatalf("notice mail: %+v", m)
	}
	if !strings.Contains(m.Body, "https://akkoord.example/b/de-wolven/planner/") || !strings.HasPrefix(m.Unsubscribe, "https://akkoord.example/m/u/") {
		t.Fatalf("links: %+v", m)
	}
	// Not twice.
	e.later(t, time.Now().Add(2*time.Minute))
	e.m.round(ctx)
	time.Sleep(50 * time.Millisecond)
	if len(e.box.all()) != base+1 {
		t.Fatal("mailed twice")
	}
	// Talk on: a mention comes, as push says it; never the text.
	want(t, bas.do("PUT", "/api/mail/prefs", map[string]any{"kinds": []string{"talk", "events", "requests"}}, nil), 200)
	want(t, anna.do("POST", "/api/convs/"+itoa(alg)+"/messages", map[string]any{"text": "@Bas nog een geheim: ZWEMBAD"}, nil), 201)
	e.later(t, time.Now().Add(3*time.Minute))
	e.m.round(ctx)
	ms = e.box.wait(t, base+2)
	m = ms[base+1].msg
	if !strings.Contains(m.Body, "Anna noemde je in Algemeen") {
		t.Fatalf("mention mail: %+v", m)
	}
	moved := ms[base].msg
	for _, l := range strings.Split(moved.Subject+"\n"+moved.Body, "\n") {
		if strings.Contains(l, "OLIFANT") && !strings.Contains(l, "verplaatst naar ") {
			t.Fatalf("the place outside the moved line: %q", l)
		}
	}
	if all := m.Subject + m.Body + htmlOf(t, ms[base+1]); strings.Contains(all, "OLIFANT") {
		t.Fatalf("the place in the mention mail: %s", all)
	}
	for _, x := range ms[base:] {
		all := x.msg.Subject + x.msg.Body + htmlOf(t, x)
		for _, marker := range []string{"ZWEMBAD", "KROKODIL", "PAPEGAAI", "GIRAF", "geheim"} {
			if strings.Contains(all, marker) {
				t.Fatalf("%s in a mail: %s", marker, all)
			}
		}
	}
	// Read within the wait: no mail.
	want(t, anna.do("POST", "/api/convs/"+itoa(alg)+"/messages", map[string]any{"text": "@Bas gelezen?"}, nil), 201)
	e.st.DB.Exec(`UPDATE notices SET read_at = 1 WHERE read_at IS NULL`)
	e.later(t, time.Now().Add(4*time.Minute))
	e.m.round(ctx)
	time.Sleep(50 * time.Millisecond)
	if len(e.box.all()) != base+2 {
		t.Fatal("mailed a notice that was read")
	}

	// Quiet hours: held until morning.
	e.m.quiet = true
	want(t, anna.do("POST", "/api/convs/"+itoa(alg)+"/messages", map[string]any{"text": "@Bas laat"}, nil), 201)
	night := time.Date(2026, 12, 21, 23, 30, 0, 0, e.m.zone)
	e.later(t, night)
	e.m.round(ctx)
	time.Sleep(50 * time.Millisecond)
	if len(e.box.all()) != base+2 {
		t.Fatal("mailed at night")
	}
	e.at(night.Add(10 * time.Hour)) // 09:30, past the shared quiet hours
	e.st.DB.Exec(`UPDATE notices SET created_at = ? WHERE read_at IS NULL`, night.Add(-20*time.Minute).UnixMilli())
	e.m.round(ctx)
	e.box.wait(t, base+3)
	e.m.quiet = false

	// One-click unsubscribe (RFC 8058): GET only shows a button.
	ms = e.box.all()
	u, _ := url.Parse(ms[len(ms)-1].msg.Unsubscribe)
	talk := u.Path + "?soort=talk"
	anon := newClient(t, e.ts.URL)
	if code, body := anon.page(talk); code != 200 || !strings.Contains(body, "Overleg") {
		t.Fatalf("GET = %d", code)
	}
	var me mailOut
	want(t, bas.do("GET", "/api/mail", nil, &me), 200)
	if !has(me.Kinds, "talk") {
		t.Fatal("GET switched it off")
	}
	// A mail program's POST: no cookie, no Origin.
	req, _ := http.NewRequest("POST", e.ts.URL+talk, strings.NewReader("List-Unsubscribe=One-Click"))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	res, err := http.DefaultClient.Do(req)
	if err != nil || res.StatusCode != 200 {
		t.Fatalf("one-click = %v %v", res, err)
	}
	want(t, bas.do("GET", "/api/mail", nil, &me), 200)
	if has(me.Kinds, "talk") || !has(me.Kinds, "events") {
		t.Fatalf("after one-click: %+v", me)
	}
	// It can only switch off; a forged token does nothing.
	if code, _ := anon.form("/m/u/"+itoa(1)+".AAAAAAAAAAAAAAAAAAAAAA?soort=alles", nil, nil); code != 404 {
		t.Fatalf("forged = %d", code)
	}
	if code, _ := anon.form(u.Path+"?soort=aan", nil, url.Values{"soort": {"aan"}}); code != 404 {
		t.Fatalf("switch on = %d", code)
	}
	if code, _ := anon.form(u.Path, nil, url.Values{"soort": {"alles"}}); code != 200 {
		t.Fatalf("alles = %d", code)
	}
	want(t, bas.do("GET", "/api/mail", nil, &me), 200)
	if len(me.Kinds) != 0 || me.DigestOn || !me.Verified {
		t.Fatalf("after alles: %+v", me)
	}
}

// Verrekenen by mail: Bas, who gets money from the gage, receives the
// fixed line for a sent transfer in his language with a link to the band's
// Pot; never the amount, a name or a note.
func TestMailSettleNotice(t *testing.T) {
	e, anna, bas, _ := noticeEnv(t)
	ctx := context.Background()
	base := len(e.box.all())
	want(t, bas.do("PUT", "/api/mail/prefs", map[string]any{"kinds": []string{"wbw"}}, nil), 200)
	setNoticeLanguage(t, bas, "en")
	year := time.Now().Format("2006")
	want(t, anna.do("POST", "/api/pot/entries", map[string]any{"kind": "inkomst", "category": "gage", "day": year + "-01-10", "amount": 12345, "holder": meID(anna),
		"note": "Notitie GIRAF", "shares": potShares(meID(anna), meID(bas))}, nil), 201)
	var p store.Pot
	want(t, anna.do("GET", "/api/pot?year="+year, nil, &p), 200)
	want(t, anna.do("POST", "/api/pot/verrekenen", map[string]any{"transfers": p.Money.Suggestion}, nil), 201)
	e.later(t, time.Now().Add(time.Minute))
	e.st.DB.Exec(`UPDATE scene_notices SET created_at = ?`, time.Now().Add(-19*time.Minute).UnixMilli())
	e.m.round(ctx)
	m := e.box.wait(t, base+1)[base]
	all := m.msg.Subject + m.msg.Body + htmlOf(t, m)
	if !strings.Contains(m.msg.Body, "De Wolven is settling up: a transfer with you is ready") || !strings.Contains(m.msg.Body, "https://akkoord.example/b/de-wolven/band/geld") {
		t.Fatalf("settle mail: %s", m.msg.Body)
	}
	for _, marker := range []string{"€", "61,72", "61.72", "GIRAF", "Anna"} {
		if strings.Contains(all, marker) {
			t.Fatalf("%s in the mail: %s", marker, all)
		}
	}
}

func TestMailRespectsVisibility(t *testing.T) {
	// A notice that is no longer the person's (they left the band) is not mailed.
	e, anna, bas, ws := noticeEnv(t)
	ctx := context.Background()
	base := len(e.box.all())
	want(t, bas.do("PUT", "/api/mail/prefs", map[string]any{"kinds": []string{"talk"}}, nil), 200)
	alg := channelID(t, anna, "Algemeen")
	want(t, anna.do("POST", "/api/convs/"+itoa(alg)+"/messages", map[string]any{"text": "@Bas hoi"}, nil), 201)
	e.st.DB.Exec(`UPDATE members SET removed_at = unixepoch() WHERE workspace_id = ? AND display_name = 'Bas'`, ws)
	e.later(t, time.Now().Add(time.Minute))
	e.m.round(ctx)
	time.Sleep(50 * time.Millisecond)
	if len(e.box.all()) != base {
		t.Fatalf("mailed a notice the person may not see: %+v", e.box.all()[base:])
	}
}

func TestMailBounce(t *testing.T) {
	e, anna, bas, _ := noticeEnv(t)
	ctx := context.Background()
	e.m.send = func(context.Context, mail.Config, mail.Message) error { return &mail.Error{Class: mail.Recipient} }
	alg := channelID(t, anna, "Algemeen")
	want(t, bas.do("PUT", "/api/mail/prefs", map[string]any{"kinds": []string{"talk"}}, nil), 200)
	for i := 0; i < 3; i++ {
		want(t, anna.do("POST", "/api/convs/"+itoa(alg)+"/messages", map[string]any{"text": "@Bas " + itoa(int64(i))}, nil), 201)
		e.later(t, time.Now().Add(time.Duration(i+1)*time.Minute))
		e.m.round(ctx)
	}
	var me mailOut
	want(t, bas.do("GET", "/api/mail", nil, &me), 200)
	if !me.Failing {
		t.Fatal("three refusals: not marked as failing")
	}
}

func TestMailLimits(t *testing.T) {
	e, anna, bas, _ := noticeEnv(t)
	ctx := context.Background()
	var st struct{ Rev int64 }
	want(t, anna.do("GET", "/api/admin/mail", nil, &st), 200)
	want(t, anna.do("PUT", "/api/admin/mail", map[string]any{"rev": st.Rev, "daily": 1}, nil), 200)
	want(t, bas.do("PUT", "/api/mail/prefs", map[string]any{"kinds": []string{"talk"}}, nil), 200)
	alg := channelID(t, anna, "Algemeen")
	base := len(e.box.all())
	for i := 0; i < 3; i++ {
		want(t, anna.do("POST", "/api/convs/"+itoa(alg)+"/messages", map[string]any{"text": "@Bas " + itoa(int64(i))}, nil), 201)
		e.later(t, time.Now().Add(time.Duration(i+1)*time.Minute))
		e.m.round(ctx)
	}
	time.Sleep(50 * time.Millisecond)
	if got := len(e.box.all()) - base; got != 1 {
		t.Fatalf("per person per day: %d mails", got)
	}
}

func TestMailDigest(t *testing.T) {
	e, anna, bas, _ := noticeEnv(t)
	ctx := context.Background()
	want(t, bas.do("PUT", "/api/mail/prefs", map[string]any{"kinds": []string{}, "digest": false}, nil), 200)
	monday := time.Date(2026, 12, 21, 8, 30, 0, 0, e.m.zone)
	for _, d := range []struct{ day, kind, place string }{{"2026-12-22", "repetitie", "Zaal OLIFANT"}, {"2026-12-26", "optreden", "Kroeg GIRAF"}, {"2027-01-05", "optreden", "Later"}} {
		want(t, anna.do("POST", "/api/planner/events", map[string]any{"day": d.day, "part": "avond", "kind": d.kind, "start": "20:00", "place": d.place, "note": "PAPEGAAI"}, nil), 201)
	}
	base := len(e.box.all())
	// Off: nothing.
	e.at(monday)
	e.m.round(ctx)
	time.Sleep(50 * time.Millisecond)
	if len(e.box.all()) != base {
		t.Fatal("digest while off")
	}
	want(t, bas.do("PUT", "/api/mail/prefs", map[string]any{"kinds": []string{}, "digest": true}, nil), 200)
	// Sunday evening: not yet.
	e.at(monday.Add(-12 * time.Hour))
	e.m.round(ctx)
	time.Sleep(50 * time.Millisecond)
	if len(e.box.all()) != base {
		t.Fatal("digest before Monday 08:00")
	}
	e.at(monday)
	e.m.round(ctx)
	m := e.box.wait(t, base+1)[base].msg
	for _, w := range []string{"De Wolven", "di 22 december · repetitie · 20:00", "za 26 december · optreden · 20:00", "Open Akkoord: https://akkoord.example/vandaag"} {
		if !strings.Contains(m.Body, w) {
			t.Fatalf("digest lacks %q:\n%s", w, m.Body)
		}
	}
	for _, w := range []string{"OLIFANT", "GIRAF", "PAPEGAAI", "5 januari"} {
		if strings.Contains(m.Body, w) {
			t.Fatalf("digest has %q:\n%s", w, m.Body)
		}
	}
	if !strings.Contains(m.Unsubscribe, "soort=digest") {
		t.Fatalf("unsubscribe: %s", m.Unsubscribe)
	}
	// Once a week.
	e.at(monday.Add(3 * time.Hour))
	e.m.round(ctx)
	time.Sleep(50 * time.Millisecond)
	if len(e.box.all()) != base+1 {
		t.Fatal("two digests in one week")
	}
	// An empty week: no mail.
	next := monday.AddDate(0, 0, 21)
	e.at(next)
	e.m.round(ctx)
	time.Sleep(50 * time.Millisecond)
	if len(e.box.all()) != base+1 {
		t.Fatal("an empty digest")
	}
}

func TestMailExportAndDelete(t *testing.T) {
	e, _, bas, _ := noticeEnv(t)
	ctx := context.Background()
	acct := accountOf(t, bas)
	x, err := e.st.MyData(ctx, acct)
	if err != nil {
		t.Fatal(err)
	}
	b := mustJSON(x.Docs["mail_address"])
	if !strings.Contains(b, "bas@example.org") || strings.Contains(mustJSON(x.Docs), "relay-secret-pw") {
		t.Fatalf("export: %s", b)
	}
	if _, err := e.st.DeleteAccount(ctx, acct, "Bas", store.DeleteOpts{OrphanOK: true}); err != nil {
		t.Fatal(err)
	}
	for _, table := range []string{"mail_addresses", "mail_tokens", "mail_marks", "mail_sent"} {
		var n int
		e.st.DB.QueryRow(`SELECT count(*) FROM `+table+` WHERE account_id = ?`, acct).Scan(&n)
		if n != 0 {
			t.Fatalf("%s kept %d rows", table, n)
		}
	}
}

func TestMailAdminSeesAddress(t *testing.T) {
	e, anna, bas, _ := noticeEnv(t)
	_ = bas
	var page struct {
		Items []store.AccountInfo
	}
	want(t, anna.do("GET", "/api/admin/accounts?page=1&q=Bas", nil, &page), 200)
	if len(page.Items) != 1 || page.Items[0].Email != "bas@example.org" {
		t.Fatalf("accounts: %s", mustJSON(page))
	}
	_ = e
}

// htmlOf renders a sent mail's HTML part ("" when it has none).
func htmlOf(t *testing.T, m sentMail) string {
	t.Helper()
	if m.msg.Page == nil {
		return ""
	}
	h, err := mail.RenderHTML(m.msg.Page, "cid:logo")
	if err != nil {
		t.Fatal(err)
	}
	return h
}

// Every mail has the branded HTML alternative from the same data: the same
// links as the text, the logo inline, no remote URLs, an unsubscribe link
// only in mail someone chose, every value escaped.
func TestMailHTML(t *testing.T) {
	e, anna, bas, _ := noticeEnv(t)
	ctx := context.Background()
	n := len(e.box.all())
	want(t, newClient(t, e.ts.URL).do("POST", "/api/mail/recover", map[string]string{"address": "bas@example.org"}, nil), 202)
	e.box.wait(t, n+1)
	day := time.Now().AddDate(0, 0, 5).Format(time.DateOnly)
	var ev store.Event
	anna.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "repetitie", "start": "20:00"}, &ev)
	anna.do("PUT", "/api/planner/events/"+itoa(ev.ID), map[string]any{"day": day, "part": "avond", "kind": "repetitie", "start": "21:00", "rev": ev.Rev}, nil)
	e.later(t, time.Now().Add(time.Minute))
	e.m.round(ctx)
	all := e.box.wait(t, n+2)
	hrefRe := regexp.MustCompile(`href="([^"]+)"`)
	kinds := map[string]bool{}
	for _, m := range all {
		p := m.msg.Page
		if p == nil {
			t.Fatalf("no HTML alternative: %q", m.msg.Subject)
		}
		h := htmlOf(t, m)
		if len(p.Logo) == 0 || !strings.Contains(h, `src="cid:logo"`) || !strings.Contains(h, "akkoord.example") {
			t.Fatalf("%q: no logo or server name", m.msg.Subject)
		}
		for _, x := range hrefRe.FindAllStringSubmatch(h, -1) {
			u := strings.ReplaceAll(x[1], "&amp;", "&")
			if !strings.HasPrefix(u, "https://akkoord.example/") {
				t.Fatalf("%q: a link to another host: %s", m.msg.Subject, u)
			}
			if strings.Contains(u, "/m/") && !strings.Contains(m.msg.Body, u) {
				t.Fatalf("%q: an HTML link the text lacks: %s", m.msg.Subject, u)
			}
		}
		chosen := m.msg.Unsubscribe != ""
		test := m.msg.Subject == "Testmail van Akkoord"
		if strings.Contains(h, "/m/u/") != chosen || p.Security != (!chosen && !test) {
			t.Fatalf("%q: unsubscribe link in HTML %v, chosen %v", m.msg.Subject, strings.Contains(h, "/m/u/"), chosen)
		}
		if p.Action != nil && !strings.Contains(m.msg.Body, p.Action.URL) && !strings.HasSuffix(p.Action.URL, "/beheer") {
			t.Fatalf("%q: the button's link is not in the text: %s", m.msg.Subject, p.Action.URL)
		}
		if strings.Contains(m.msg.Subject, "Inloggen") {
			kinds["recover"] = p.Action != nil && strings.Contains(p.Action.URL, "/m/h/")
		}
		if strings.Contains(m.msg.Subject, "Bevestig") {
			kinds["verify"] = p.Action != nil && strings.Contains(p.Action.URL, "/m/v/")
		}
		if m.msg.Subject == "Testmail van Akkoord" {
			kinds["test"] = true
		}
		if chosen {
			kinds["notice"] = strings.Contains(h, "Kiezen wat je krijgt") && strings.Contains(h, "De Wolven")
		}
	}
	if !kinds["recover"] || !kinds["verify"] || !kinds["test"] || !kinds["notice"] {
		t.Fatalf("mails seen: %v", kinds)
	}
	// A band name with markup is escaped in the HTML.
	a, _ := e.st.MailAddress(ctx, accountOf(t, bas))
	msg := e.m.noticeMail(ctx, e.m.settings(ctx), a, []*Alert{{Kind: "events", Title: `<script>alert("x")</script> 'Wolven'`, Body: "De repetitie is verplaatst", Path: "/vandaag"}}, noticeNL)
	h := htmlOf(t, sentMail{msg: msg})
	if strings.Contains(h, "<script") || strings.Contains(h, `"x"`) || !strings.Contains(h, "&lt;script&gt;alert(&#34;x&#34;)&lt;/script&gt; &#39;Wolven&#39;") {
		t.Fatalf("not escaped:\n%s", h)
	}
	// Beheer's preview: a sample with the logo as a data: URL, for admins only.
	var pv struct{ HTML string }
	want(t, anna.do("GET", "/api/admin/mail/preview", nil, &pv), 200)
	if !strings.Contains(pv.HTML, `src="data:image/png;base64,`) || !strings.Contains(pv.HTML, "De Voorbeeldband") || strings.Contains(pv.HTML, "<script") {
		t.Fatalf("preview: %.300s", pv.HTML)
	}
	if code := bas.do("GET", "/api/admin/mail/preview", nil, nil); code < 400 {
		t.Fatalf("a member sees the preview: %d", code)
	}
}

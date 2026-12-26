package server

import (
	"bytes"
	"context"
	"crypto/tls"
	"encoding/hex"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
	"github.com/stronk-dev/akkoord/internal/machine"
	"github.com/stronk-dev/akkoord/internal/store"
)

// syncBuf is a log sink the test reads while goroutines write.
type syncBuf struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (s *syncBuf) Write(p []byte) (int, error) { s.mu.Lock(); defer s.mu.Unlock(); return s.b.Write(p) }
func (s *syncBuf) String() string              { s.mu.Lock(); defer s.mu.Unlock(); return s.b.String() }

type machineRig struct {
	t    *testing.T
	ts   *httptest.Server
	st   *store.Store
	link *machineLink
	h    Handler
	ad   *client
	logs *syncBuf
	skip func(time.Duration)
	now  func() time.Time
}

// machineSetup: an app with the machine listener on a free loopback port
// and a fresh admin; every log line (app and machine) goes to rig.logs.
func machineSetup(t *testing.T, opts ...Option) *machineRig {
	logs := &syncBuf{}
	prev := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(logs, &slog.HandlerOptions{Level: slog.LevelDebug})))
	t.Cleanup(func() { slog.SetDefault(prev) })
	conn, err := dbtest.Open(context.Background(), filepath.Join(t.TempDir(), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	var off atomic.Int64
	now := func() time.Time { return time.Now().Add(time.Duration(off.Load())) }
	opts = append([]Option{withNow(now), WithMachines([]netip.AddrPort{netip.MustParseAddrPort("127.0.0.1:0")})}, opts...)
	h := New(conn, opts...).(Handler)
	ts := httptest.NewServer(h)
	t.Cleanup(func() { ts.Close(); h.Close() })
	st := &store.Store{DB: conn}
	ws, _ := st.CreateWorkspace(context.Background(), "Wolven")
	ad := joined(t, ts, st, ws, "Anna")
	makeAdmin(t, st, ad)
	return &machineRig{t: t, ts: ts, st: st, h: h, link: h.jobs.s.machines, ad: ad, logs: logs, now: now, skip: func(d time.Duration) { off.Add(int64(d)) }}
}

func (r *machineRig) code(name string) string {
	r.t.Helper()
	var out struct {
		Code    string
		Name    string
		Expires int64
	}
	want(r.t, r.ad.do("POST", "/api/admin/machines/codes", map[string]any{"name": name}, &out), 200)
	if !strings.HasPrefix(out.Code, "AKM1-") || out.Name != name {
		r.t.Fatalf("code: %+v", out)
	}
	return out.Code
}

type machineList struct {
	Listener string
	Listen   []string
	Machines []machineView
}

func (r *machineRig) list() machineList {
	r.t.Helper()
	var out machineList
	want(r.t, r.ad.do("GET", "/api/admin/machines", nil, &out), 200)
	return out
}

func (r *machineRig) until(what string, ok func() bool) {
	r.t.Helper()
	for end := time.Now().Add(10 * time.Second); time.Now().Before(end); time.Sleep(20 * time.Millisecond) {
		if ok() {
			return
		}
	}
	r.t.Fatalf("timed out: %s\n%s", what, r.logs.String())
}

// start runs a real machine (akkoord machine) in-process with this code.
func (r *machineRig) start(code string, dir string) (stop func(), enrolled <-chan string) {
	return r.startWith(code, dir, nil)
}

// startWith runs a machine whose config tune may change (lanes, offers).
func (r *machineRig) startWith(code string, dir string, tune func(*machine.Config)) (stop func(), enrolled <-chan string) {
	ctx, cancel := context.WithCancel(context.Background())
	ch := make(chan string, 4)
	done := make(chan struct{})
	cfg := machine.Config{StateDir: dir, Code: code, Version: "v-test", Heartbeat: 50 * time.Millisecond, Now: r.now,
		Store:      filepath.Join(dir, "pool"),
		Processing: &machine.Processing{Kinds: []string{"peaks", "proxy", "bogus"}, Checks: []machine.Check{{Name: "ffmpeg", OK: true}}},
		Log:        slog.Default(), Enrolled: func(id string) { ch <- id }}
	if tune != nil {
		tune(&cfg)
	}
	go func() {
		defer close(done)
		machine.Run(ctx, cfg)
	}()
	stop = func() { cancel(); <-done }
	r.t.Cleanup(stop)
	return stop, ch
}

// fakeMachine enrolls a machine over real mutual TLS that offers these
// processing kinds and whose lanes only record their assignment: the test
// speaks the lane protocol itself with the machine's own certificate.
func (r *machineRig) fakeMachine(name string, kinds ...string) (id string, lane func() machine.Assignment) {
	r.t.Helper()
	var mu sync.Mutex
	var cur machine.Assignment
	_, enrolled := r.startWith(r.code(name), r.t.TempDir(), func(c *machine.Config) {
		c.Store = ""
		c.Processing = &machine.Processing{Kinds: kinds, Checks: []machine.Check{{Name: "ffmpeg", OK: true}}}
		c.Lanes = func(ctx context.Context, a machine.Assignment) {
			mu.Lock()
			cur = a
			mu.Unlock()
			<-ctx.Done()
			mu.Lock()
			cur = machine.Assignment{}
			mu.Unlock()
		}
	})
	id = <-enrolled
	r.until(name+" connected", func() bool { return r.link.connected()[id] })
	return id, func() machine.Assignment { mu.Lock(); defer mu.Unlock(); return cur }
}

// duty gives or takes a duty through Beheer.
func (r *machineRig) duty(id, subject string, on bool, code int) {
	r.t.Helper()
	want(r.t, r.ad.do("PUT", "/api/admin/machines/"+id+"/duties", map[string]any{"subject": subject, "on": on, "rev": r.machine(id).Rev}, nil), code)
}

// laneCall speaks to a lane as the machine with this assignment.
func laneCall(t *testing.T, a machine.Assignment, method, route string, body []byte, hdr map[string]string) (int, []byte) {
	t.Helper()
	req, err := http.NewRequestWithContext(t.Context(), method, a.Base+route, bytes.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	for k, v := range hdr {
		req.Header.Set(k, v)
	}
	res, err := a.Client(10 * time.Second).Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return res.StatusCode, b
}

// rawEnroll calls the enroll route directly, as a stranger would.
func (r *machineRig) rawEnroll(code string, origin string) (int, string) {
	r.t.Helper()
	j, err := machine.ParseJoin(code)
	if err != nil {
		r.t.Fatal(err)
	}
	_, _, csr, _ := machine.NewKey()
	body, _ := json.Marshal(machine.EnrollRequest{Secret: j.Secret[:], CSR: csr})
	hc := &http.Client{Transport: &http.Transport{TLSClientConfig: &tls.Config{InsecureSkipVerify: true, MinVersion: tls.VersionTLS13}}}
	req, _ := http.NewRequest("POST", "https://"+r.link.addrs[0].String()+machine.PathEnroll, bytes.NewReader(body))
	if origin != "" {
		req.Header.Set("Origin", origin)
	}
	res, err := hc.Do(req)
	if err != nil {
		r.t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return res.StatusCode, string(b)
}

func (r *machineRig) machine(id string) machineView {
	for _, m := range r.list().Machines {
		if m.ID == id {
			return m
		}
	}
	r.t.Fatalf("machine %s not listed", id)
	return machineView{}
}

// A fake machine enrolls over real mutual TLS with a Beheer code, reports
// its offers and stays connected; the code works once; nothing secret is
// logged or listed.
func TestPersonalMachineStatus(t *testing.T) {
	r := machineSetup(t)
	ws, _ := r.st.CreateWorkspace(t.Context(), "Trio")
	who := joined(t, r.ts, r.st, ws, "Anna")
	var me struct{ Account int64 }
	want(t, who.do("GET", "/api/me", nil, &me), 200)
	if me.Account == 0 {
		t.Fatal(me)
	}
	_, enrolled := r.start(r.code("Kelder"), t.TempDir())
	var id string
	select {
	case id = <-enrolled:
	case <-time.After(10 * time.Second):
		t.Fatal("not enrolled")
	}
	r.until("online", func() bool { return r.machine(id).Connected })
	path := "/api/admin/machines/" + id + "/status-account"
	read := func(c *client) []map[string]any {
		var out struct{ Machines []map[string]any }
		want(t, c.do("GET", "/api/me/overzicht", nil, &out), 200)
		return out.Machines
	}
	if len(read(who)) != 0 {
		t.Fatal("display name matched issuer")
	}
	payload := map[string]any{"account": me.Account, "rev": r.machine(id).Rev}
	want(t, who.do("PUT", path, payload, nil), 404)
	want(t, r.ad.do("PUT", path, payload, nil), 204)
	want(t, r.ad.do("PUT", path, payload, nil), 409)
	got := read(who)
	if len(got) != 1 || got[0]["name"] != "Kelder" || got[0]["can_stop"] != true || len(read(r.ad)) != 0 {
		t.Fatal(got)
	}
	for k := range got[0] {
		switch k {
		case "name", "duties", "running", "free", "can_stop":
		default:
			t.Fatalf("unexpected owner field %s", k)
		}
	}
	if _, err := r.st.DB.Exec("INSERT INTO placement_machines(subject,machine_id,created_at) VALUES ('job:peaks',?,0)", id); err != nil {
		t.Fatal(err)
	}
	if got := read(who); len(got) != 1 || got[0]["can_stop"] != false || got[0]["duties"] != float64(1) {
		t.Fatal(got)
	}
	payload["account"] = 0
	payload["rev"] = r.machine(id).Rev
	want(t, r.ad.do("PUT", path, payload, nil), 204)
	if len(read(who)) != 0 {
		t.Fatal("still visible after unlink")
	}
}

func TestMachineEnroll(t *testing.T) {
	r := machineSetup(t)
	l := r.list()
	// Deze server is listed first, as the built-in machine.
	if l.Listener != "on" || len(l.Listen) != 1 || len(l.Machines) != 1 || l.Machines[0].ID != store.AppMachine || l.Machines[0].Status != "connected" {
		t.Fatalf("listener: %+v", l)
	}
	if got := r.st.Setting(context.Background(), store.MachinesListenKey); got != l.Listen[0] {
		t.Fatalf("recorded listener %q", got)
	}
	code := r.code("kelder")
	dir := t.TempDir()
	_, enrolled := r.start(code, dir)
	var id string
	select {
	case id = <-enrolled:
	case <-time.After(10 * time.Second):
		t.Fatal("not enrolled\n" + r.logs.String())
	}
	r.until("connected with offers", func() bool {
		m := r.machine(id)
		return m.Status == "connected" && m.Connected && m.Version == "v-test" && strings.Contains(string(m.Offers), `"kinds":["peaks","proxy"]`)
	})
	m := r.machine(id)
	if m.Name != "kelder" || m.AllowFrom != "127.0.0.1" || m.CertNotAfter < time.Now().Add(89*24*time.Hour).Unix() || m.CreatedBy != "Anna" {
		t.Fatalf("machine: %+v", m)
	}
	if !strings.Contains(string(m.Offers), `"id":"main"`) || strings.Contains(string(m.Offers), "bogus") {
		t.Fatalf("offers: %s", m.Offers)
	}
	// The key stays on the machine, private.
	for _, f := range []string{"key.pem", "cert.pem", "ca.pem", "link.json"} {
		fi, err := os.Stat(filepath.Join(dir, f))
		if err != nil || fi.Mode().Perm() != 0o600 {
			t.Fatalf("%s: %v %v", f, fi, err)
		}
	}
	key, _ := os.ReadFile(filepath.Join(dir, "key.pem"))

	// The code is spent; a wrong one gets the same answer; a browser
	// Origin is refused before anything else.
	used, body := r.rawEnroll(code, "")
	j, _ := machine.ParseJoin(code)
	j.Secret[0] ^= 1
	wrong, body2 := r.rawEnroll(j.String(), "")
	if used != 403 || wrong != 403 || body != body2 {
		t.Fatalf("reuse %d %q, wrong %d %q", used, body, wrong, body2)
	}
	if c, _ := r.rawEnroll(r.code("zolder"), "https://akkoord.example"); c != 403 {
		t.Fatalf("origin: %d", c)
	}

	// Names stay unique among linked machines.
	want(t, r.ad.do("POST", "/api/admin/machines/codes", map[string]any{"name": "kelder"}, nil), 409)
	want(t, r.ad.do("POST", "/api/admin/machines/codes", map[string]any{"name": "kel/der"}, nil), 400)
	want(t, r.ad.do("POST", "/api/admin/machines/codes", map[string]any{"name": "lang", "minutes": 25 * 60}, nil), 400)

	// Nothing secret in logs, responses or the audit log.
	var raw bytes.Buffer
	res, _ := r.ad.c.Get(r.ts.URL + "/api/admin/machines")
	io.Copy(&raw, res.Body)
	res.Body.Close()
	var audit []store.LogEntry
	want(t, r.ad.do("GET", "/api/admin/log", nil, &audit), 200)
	ab, _ := json.Marshal(audit)
	j, _ = machine.ParseJoin(code)
	for _, secret := range []string{code, strings.ReplaceAll(code, "-", "")[5:], hex.EncodeToString(j.Secret[:]), string(key[30:60])} {
		for where, text := range map[string]string{"logs": r.logs.String(), "api": raw.String(), "audit": string(ab)} {
			if strings.Contains(text, secret) {
				t.Fatalf("%s shows a secret", where)
			}
		}
	}
	if !strings.Contains(string(ab), "machine enrolled") || !strings.Contains(string(ab), "machine code") {
		t.Fatalf("audit: %s", ab)
	}
}

// Codes run out; the enrollment limiter stops guessing.
func TestMachineCodeExpiryAndLimit(t *testing.T) {
	r := machineSetup(t)
	code := r.code("kelder")
	r.skip(machine.CodeTTL + time.Minute)
	if c, _ := r.rawEnroll(code, ""); c != 403 {
		t.Fatalf("expired code: %d", c)
	}
	limited := false
	for range 20 {
		if c, _ := r.rawEnroll(code, ""); c == 429 {
			limited = true
			break
		}
	}
	if !limited {
		t.Fatal("no enrollment limit")
	}
}

// Revoking in Beheer closes the machine's lanes at once and its
// certificate is refused at the handshake, without a restart; a CLI
// revocation is noticed within a second.
func TestMachineRevoke(t *testing.T) {
	r := machineSetup(t)
	_, e1 := r.start(r.code("kelder"), t.TempDir())
	id1 := <-e1
	dir2 := t.TempDir()
	_, e2 := r.start(r.code("zolder"), dir2)
	id2 := <-e2
	r.until("both connected", func() bool { c := r.link.connected(); return c[id1] && c[id2] })

	m := r.machine(id1)
	want(t, r.ad.do("POST", "/api/admin/machines/"+id1+"/revoke", map[string]any{"rev": m.Rev + 5}, nil), 409)
	want(t, r.ad.do("POST", "/api/admin/machines/"+id1+"/revoke", map[string]any{"rev": m.Rev}, nil), 204)
	start := time.Now()
	r.until("lanes closed", func() bool { return !r.link.connected()[id1] })
	if time.Since(start) > time.Second {
		t.Fatalf("closing took %v", time.Since(start))
	}
	r.until("revoked listed", func() bool { return r.machine(id1).Status == "revoked" })
	r.until("machine notices", func() bool { return strings.Contains(r.logs.String(), "machine access refused") })
	if !r.link.connected()[id2] {
		t.Fatal("the other machine lost its link")
	}

	// The CLI path: the registry only. The sweep closes the lanes.
	if _, err := r.st.RevokeMachine(context.Background(), store.CLI, id2, -1); err != nil {
		t.Fatal(err)
	}
	start = time.Now()
	r.until("CLI revocation closes lanes", func() bool { return !r.link.connected()[id2] })
	if time.Since(start) > 2*time.Second {
		t.Fatalf("closing took %v", time.Since(start))
	}
	// Its certificate is refused at the handshake.
	cert, err := tls.LoadX509KeyPair(filepath.Join(dir2, "cert.pem"), filepath.Join(dir2, "key.pem"))
	if err != nil {
		t.Fatal(err)
	}
	conn, err := tls.Dial("tcp", r.link.addrs[0].String(), &tls.Config{InsecureSkipVerify: true, MinVersion: tls.VersionTLS13, Certificates: []tls.Certificate{cert}})
	if err == nil {
		conn.SetReadDeadline(time.Now().Add(2 * time.Second))
		_, err = conn.Read(make([]byte, 1))
		conn.Close()
	}
	if err == nil || !strings.Contains(err.Error(), "bad certificate") {
		t.Fatalf("revoked handshake: %v", err)
	}
	// The name is free again, for a new code.
	r.code("kelder")
}

// The machine renews its certificate over the control lane once fewer than
// 30 days remain: no restart, the link stays up and the old certificate
// stops working.
func TestMachineRenew(t *testing.T) {
	r := machineSetup(t)
	dir := t.TempDir()
	_, e := r.start(r.code("kelder"), dir)
	id := <-e
	r.until("connected", func() bool { return r.link.connected()[id] })
	before := r.machine(id)
	old, _ := tls.LoadX509KeyPair(filepath.Join(dir, "cert.pem"), filepath.Join(dir, "key.pem"))

	r.skip(machine.ClientTTL - machine.RenewBefore + 24*time.Hour) // 61 days on
	r.until("renewed", func() bool { m := r.machine(id); return m.Fingerprint != before.Fingerprint })
	after := r.machine(id)
	if after.CertNotAfter <= before.CertNotAfter {
		t.Fatalf("not extended: %d → %d", before.CertNotAfter, after.CertNotAfter)
	}
	seen := after.Seen
	r.until("still heartbeating", func() bool { m := r.machine(id); return m.Seen > seen || m.Connected && m.Status == "connected" })
	if !strings.Contains(r.logs.String(), "machine certificate renewed") {
		t.Fatal("no renewal logged")
	}
	cur, _ := tls.LoadX509KeyPair(filepath.Join(dir, "cert.pem"), filepath.Join(dir, "key.pem"))
	if machine.FingerprintHex(cur.Leaf) != after.Fingerprint {
		t.Fatal("machine kept another certificate")
	}
	conn, err := tls.Dial("tcp", r.link.addrs[0].String(), &tls.Config{InsecureSkipVerify: true, MinVersion: tls.VersionTLS13, Certificates: []tls.Certificate{old}})
	if err == nil {
		conn.SetReadDeadline(time.Now().Add(2 * time.Second))
		_, err = conn.Read(make([]byte, 1))
		conn.Close()
	}
	if err == nil {
		t.Fatal("the replaced certificate still works")
	}
}

// A machine dialling from another source than it enrolled from is refused.
func TestMachineSource(t *testing.T) {
	r := machineSetup(t)
	_, e := r.start(r.code("kelder"), t.TempDir())
	id := <-e
	r.until("connected", func() bool { return r.link.connected()[id] })
	if err := r.st.SetMachineSource(context.Background(), store.CLI, id, "10.9.9.9"); err != nil {
		t.Fatal(err)
	}
	r.until("refused from another source", func() bool { return strings.Contains(r.logs.String(), "unexpected source") })
	if err := r.st.SetMachineSource(context.Background(), store.CLI, id, "127.0.0.0/8"); err != nil {
		t.Fatal(err)
	}
	if !store.AllowedSource("127.0.0.0/8", netip.MustParseAddr("127.0.0.1")) || store.AllowedSource("10.0.0.1", netip.MustParseAddr("10.0.0.2")) || !store.AllowedSource("", netip.MustParseAddr("10.0.0.2")) {
		t.Fatal("AllowedSource")
	}
}

// Without -machines-listen there is no listener and no code.
func TestMachinesOff(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	makeAdmin(t, st, a)
	var l machineList
	want(t, a.do("GET", "/api/admin/machines", nil, &l), 200)
	if l.Listener != "off" || len(l.Machines) != 1 || l.Machines[0].Transport != "builtin" {
		t.Fatalf("%+v", l)
	}
	var raw map[string]json.RawMessage
	want(t, a.do("GET", "/api/admin/machines", nil, &raw), 200)
	if string(raw["listen"]) != "[]" || !strings.HasPrefix(string(raw["machines"]), `[{"id":"app"`) {
		t.Fatalf("lists must be arrays: %s %s", raw["listen"], raw["machines"])
	}
	var out map[string]any
	want(t, a.do("POST", "/api/admin/machines/codes", map[string]any{"name": "kelder"}, &out), 409)
	if out["off"] != true {
		t.Fatal(out)
	}
	b := joined(t, ts, st, ws, "Bas")
	want(t, b.do("GET", "/api/admin/machines", nil, nil), 404)
}

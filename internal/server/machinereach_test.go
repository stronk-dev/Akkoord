package server

import (
	"bytes"
	"context"
	"net"
	"net/netip"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/machine"
)

// A machine on another network checks the listener before it enrolls (P0-54):
// the app says what each listener address is and that it answers there;
// `akkoord machine -check` dials it with the join code, which stays unused,
// and Machine toevoegen hears the check by the code's check id. A used,
// expired or unknown code is refused; an unreachable address says why.
func TestMachineReachCheck(t *testing.T) {
	r := machineSetup(t)
	var self struct {
		Listener string
		Addrs    []listenAddr
	}
	want(t, r.ad.do("GET", "/api/admin/machines/reach", nil, &self), 200)
	if self.Listener != "on" || len(self.Addrs) != 1 || !self.Addrs[0].OK || self.Addrs[0].Kind != machine.KindLoopback || !strings.HasPrefix(self.Addrs[0].Addr, "127.0.0.1:") {
		t.Fatalf("self-test: %+v", self)
	}

	var made struct {
		Code, Name, Check string
	}
	want(t, r.ad.do("POST", "/api/admin/machines/codes", map[string]any{"name": "kelder"}, &made), 200)
	if len(made.Check) != 64 {
		t.Fatalf("no check id: %+v", made)
	}
	var state struct {
		Name  string
		Open  bool
		Heard *reachHeard
	}
	want(t, r.ad.do("GET", "/api/admin/machine-checks/"+made.Check, nil, &state), 200)
	if state.Name != "kelder" || !state.Open || state.Heard != nil {
		t.Fatalf("before the check: %+v", state)
	}

	var out bytes.Buffer
	if err := machine.CheckReach(context.Background(), made.Code, t.TempDir(), &out); err != nil {
		t.Fatalf("check: %v\n%s", err, out.String())
	}
	if !strings.Contains(out.String(), `ok   `+self.Addrs[0].Addr+`: reached the app; the code is for "kelder"`) || strings.Contains(out.String(), made.Code) {
		t.Fatalf("check output: %s", out.String())
	}
	want(t, r.ad.do("GET", "/api/admin/machine-checks/"+made.Check, nil, &state), 200)
	if state.Heard == nil || state.Heard.From != "127.0.0.1" || state.Heard.Via != self.Addrs[0].Addr || !state.Open {
		t.Fatalf("after the check: %+v", state)
	}
	if strings.Contains(r.logs.String(), made.Code) {
		t.Fatal("the code is in the log")
	}

	// The code still enrolls after the check; then a check is refused.
	stop, enrolled := r.start(made.Code, t.TempDir())
	defer stop()
	select {
	case <-enrolled:
	case <-time.After(10 * time.Second):
		t.Fatalf("no enrollment after the check\n%s", r.logs.String())
	}
	out.Reset()
	if err := machine.CheckReach(context.Background(), made.Code, t.TempDir(), &out); err == nil || !strings.Contains(out.String(), "used, expired or unknown") {
		t.Fatalf("a used code: %v %s", err, out.String())
	}
	want(t, r.ad.do("GET", "/api/admin/machine-checks/"+made.Check, nil, &state), 200)
	if state.Open {
		t.Fatalf("a used code is open: %+v", state)
	}
	want(t, r.ad.do("GET", "/api/admin/machine-checks/"+strings.Repeat("0", 64), nil, nil), 404)

	// An expired code is refused by the check as well.
	want(t, r.ad.do("POST", "/api/admin/machines/codes", map[string]any{"name": "zolder", "minutes": 1}, &made), 200)
	r.skip(2 * time.Minute)
	out.Reset()
	if err := machine.CheckReach(context.Background(), made.Code, t.TempDir(), &out); err == nil || !strings.Contains(out.String(), "used, expired or unknown") {
		t.Fatalf("an expired code: %v %s", err, out.String())
	}

	// Members are not admins: neither route exists for them.
	ws, _ := r.st.Workspaces(context.Background())
	m := joined(t, r.ts, r.st, ws[0].ID, "Bram")
	want(t, m.do("GET", "/api/admin/machines/reach", nil, nil), 404)
	want(t, m.do("GET", "/api/admin/machine-checks/"+made.Check, nil, nil), 404)
}

// An address nothing listens on, or another server's listener, fails with
// the step and a reason; a machine with a saved link checks that link.
func TestMachineReachFailures(t *testing.T) {
	r := machineSetup(t)
	code := r.code("kelder")
	j, _ := machine.ParseJoin(code)

	// Nothing listens on this port.
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	dead := netip.MustParseAddrPort(ln.Addr().String())
	ln.Close()
	d := machine.Dial(context.Background(), dead, j.CA, j.Secret[:], time.Second, nil)
	if d.OK || d.Step != "tcp" || !strings.Contains(d.Why, "nothing listens") {
		t.Fatalf("dead port: %+v", d)
	}
	// The right address but another CA: not this app's listener.
	live := r.link.addrs[0]
	d = machine.Dial(context.Background(), live, [32]byte{1}, j.Secret[:], 2*time.Second, nil)
	if d.OK || d.Step != "tls" {
		t.Fatalf("wrong CA: %+v", d)
	}
	// A wrong secret: reached, refused.
	d = machine.Dial(context.Background(), live, j.CA, make([]byte, 16), 2*time.Second, nil)
	if d.OK || d.Step != "code" {
		t.Fatalf("wrong secret: %+v", d)
	}

	// Enrolled: -check without a code uses the saved link.
	dir := t.TempDir()
	stop, enrolled := r.start(code, dir)
	<-enrolled
	stop()
	var out bytes.Buffer
	if err := machine.CheckReach(context.Background(), "", dir, &out); err != nil || !strings.Contains(out.String(), "saved link of kelder") || !strings.Contains(out.String(), "ok   "+live.String()+": reached the app") {
		t.Fatalf("saved link: %v %s", err, out.String())
	}
	if err := machine.CheckReach(context.Background(), "", t.TempDir(), &out); err == nil || !strings.Contains(err.Error(), "no join code") {
		t.Fatalf("nothing to check: %v", err)
	}
}

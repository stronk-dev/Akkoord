package server

import (
	"bytes"
	"context"
	"io"
	"net"
	"net/netip"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/machine"
	"github.com/stronk-dev/akkoord/internal/store"
)

// forward stands in for Docker's published port: it accepts on a host
// address and copies to the listener inside the container.
func forward(t *testing.T, to netip.AddrPort) netip.AddrPort {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { ln.Close() })
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			go func() {
				defer c.Close()
				up, err := net.Dial("tcp", to.String())
				if err != nil {
					return
				}
				defer up.Close()
				go io.Copy(up, c)
				io.Copy(c, up)
			}()
		}
	}()
	return netip.MustParseAddrPort(ln.Addr().String())
}

type advertiseView struct {
	Addrs []string
	Fixed bool
}

type machineListAdv struct {
	Listener  string
	Listen    []string
	Bound     []string
	Advertise advertiseView
}

// An app in a Docker container listens on its container address; a machine
// on another host reaches it through a port published on the host. The
// address for machines (Beheer or -machines-advertise) is what the join code
// and the listener certificate carry, within the same private limits.
func TestMachineAdvertise(t *testing.T) {
	inside, err := net.Listen("tcp", "[::1]:0")
	if err != nil {
		t.Skip("no IPv6 loopback")
	}
	inside.Close()
	r := machineSetup(t, WithMachines([]netip.AddrPort{netip.MustParseAddrPort("[::1]:0")}))
	bound := r.link.addrs[0]
	published := forward(t, bound)

	// Before: the code carries the address inside the container.
	j, _ := machine.ParseJoin(r.code("eerst"))
	if len(j.Addrs) != 1 || j.Addrs[0] != bound {
		t.Fatalf("before: %v", j.Addrs)
	}

	// Refused: public, shared (Tailscale IPv4), any address, a name.
	for _, bad := range []string{"203.0.113.5:42090", "100.101.102.103:42090", "0.0.0.0:42090", "akkoord.example"} {
		var e struct{ Error string }
		want(t, r.ad.do("PUT", "/api/admin/machines/advertise", map[string]any{"addrs": bad}, &e), 400)
		if bad == "100.101.102.103:42090" && !strings.Contains(e.Error, "fd7a:115c:a1e0") {
			t.Fatalf("shared address unexplained: %q", e.Error)
		}
	}

	var got machineListAdv
	want(t, r.ad.do("PUT", "/api/admin/machines/advertise", map[string]any{"addrs": published.String()}, &got), 200)
	if len(got.Advertise.Addrs) != 1 || got.Advertise.Addrs[0] != published.String() || got.Advertise.Fixed {
		t.Fatalf("saved: %+v", got)
	}
	want(t, r.ad.do("GET", "/api/admin/machines", nil, &got), 200)
	if len(got.Listen) != 1 || got.Listen[0] != published.String() || len(got.Bound) != 1 || got.Bound[0] != bound.String() {
		t.Fatalf("list: %+v", got)
	}

	// The code carries the published address only; the CLI's code as well.
	var made struct{ Code, Check string }
	want(t, r.ad.do("POST", "/api/admin/machines/codes", map[string]any{"name": "kelder"}, &made), 200)
	j, _ = machine.ParseJoin(made.Code)
	if len(j.Addrs) != 1 || j.Addrs[0] != published {
		t.Fatalf("code carries %v, want %v", j.Addrs, published)
	}
	cli, _, _, err := MachineCode(context.Background(), r.st, store.Actor{}, "zolder", time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	if jc, _ := machine.ParseJoin(cli); len(jc.Addrs) != 1 || jc.Addrs[0] != published {
		t.Fatalf("CLI code carries %v", jc.Addrs)
	}

	// The self-test lists the published address; the machine's check
	// passes the listener certificate on it and arrives via the inside one.
	var self struct {
		Addrs []listenAddr
		Bound []string
	}
	want(t, r.ad.do("GET", "/api/admin/machines/reach", nil, &self), 200)
	if len(self.Addrs) != 1 || self.Addrs[0].Addr != published.String() || !self.Addrs[0].Advertised || !self.Addrs[0].OK || len(self.Bound) != 1 {
		t.Fatalf("self-test: %+v", self)
	}
	var out bytes.Buffer
	if err := machine.CheckReach(context.Background(), made.Code, t.TempDir(), &out); err != nil || !strings.Contains(out.String(), "ok   "+published.String()) {
		t.Fatalf("check: %v\n%s", err, out.String())
	}
	var state struct{ Heard *reachHeard }
	want(t, r.ad.do("GET", "/api/admin/machine-checks/"+made.Check, nil, &state), 200)
	if state.Heard == nil || state.Heard.Via != bound.String() {
		t.Fatalf("heard: %+v", state.Heard)
	}

	// It enrolls and keeps its link through the published port.
	stop, enrolled := r.start(made.Code, t.TempDir())
	defer stop()
	select {
	case <-enrolled:
	case <-time.After(10 * time.Second):
		t.Fatalf("no enrollment through the published port\n%s", r.logs.String())
	}
	if strings.Contains(r.logs.String(), made.Code) || strings.Contains(r.logs.String(), cli) {
		t.Fatal("a code is in the log")
	}

	// A bare address takes the listener's port; empty goes back to the
	// listener's own addresses.
	want(t, r.ad.do("PUT", "/api/admin/machines/advertise", map[string]any{"addrs": "10.0.0.5"}, &got), 200)
	if len(got.Advertise.Addrs) != 1 || got.Advertise.Addrs[0] != netip.AddrPortFrom(netip.MustParseAddr("10.0.0.5"), bound.Port()).String() {
		t.Fatalf("bare: %+v", got.Advertise)
	}
	want(t, r.ad.do("PUT", "/api/admin/machines/advertise", map[string]any{"addrs": ""}, &got), 200)
	j, _ = machine.ParseJoin(r.code("later"))
	if len(got.Advertise.Addrs) != 0 || len(j.Addrs) != 1 || j.Addrs[0] != bound {
		t.Fatalf("cleared: %+v %v", got.Advertise, j.Addrs)
	}

	// Members have no such route.
	ws, _ := r.st.Workspaces(context.Background())
	m := joined(t, r.ts, r.st, ws[0].ID, "Bram")
	want(t, m.do("PUT", "/api/admin/machines/advertise", map[string]any{"addrs": "10.0.0.5"}, nil), 404)
}

// -machines-advertise fixes the address: Beheer shows it and cannot change it.
func TestMachineAdvertiseFlag(t *testing.T) {
	r := machineSetup(t, WithMachineAdvertise([]netip.AddrPort{netip.MustParseAddrPort("192.168.1.10:0")}))
	port := r.link.addrs[0].Port()
	var got machineListAdv
	want(t, r.ad.do("GET", "/api/admin/machines", nil, &got), 200)
	wantAddr := netip.AddrPortFrom(netip.MustParseAddr("192.168.1.10"), port).String()
	if !got.Advertise.Fixed || len(got.Advertise.Addrs) != 1 || got.Advertise.Addrs[0] != wantAddr {
		t.Fatalf("flag: %+v", got)
	}
	want(t, r.ad.do("PUT", "/api/admin/machines/advertise", map[string]any{"addrs": "10.0.0.5"}, nil), 409)
	j, _ := machine.ParseJoin(r.code("kelder"))
	if len(j.Addrs) != 1 || j.Addrs[0].String() != wantAddr {
		t.Fatalf("code: %v", j.Addrs)
	}
	// The listener certificate names both the inside and the advertised address.
	c, err := r.link.listenerCert(nil)
	if err != nil {
		t.Fatal(err)
	}
	var ips []string
	for _, ip := range c.Leaf.IPAddresses {
		ips = append(ips, ip.String())
	}
	if strings.Join(ips, ",") != "127.0.0.1,192.168.1.10" {
		t.Fatalf("certificate names %v", ips)
	}
}

package machine

import (
	"net/netip"
	"strings"
	"testing"
)

// The dialog names each listener address by its network (P0-54).
func TestReachKind(t *testing.T) {
	for _, c := range []struct{ addr, iface, want string }{
		{"127.0.0.1", "lo", KindLoopback},
		{"::1", "", KindLoopback},
		{"10.8.0.1", "wg0", KindWireGuard},
		{"10.8.0.1", "WireGuard", KindWireGuard},
		{"fd7a:115c:a1e0::1", "", KindTailscale},
		{"fd7a:115c:a1e0::1", "utun4", KindTailscale},
		{"10.1.2.3", "tailscale0", KindTailscale},
		{"172.17.0.1", "docker0", KindDocker},
		{"172.30.80.1", "br-1a2b3c", KindDocker},
		{"169.254.10.2", "eth1", KindLinkLocal},
		{"192.168.1.20", "eth0", KindLAN},
		{"10.0.0.2", "", KindLAN},
		{"fd00::5", "", KindLAN},
	} {
		if got := Kind(netip.MustParseAddr(c.addr), c.iface); got != c.want {
			t.Errorf("%s on %q: %s, want %s", c.addr, c.iface, got, c.want)
		}
	}
}

// Rule 5 as written: the listener takes loopback, private and link-local
// addresses only. A Tailscale IPv4 address (100.64.0.0/10) is shared, not
// private: the error points at the tailnet's IPv6 address instead, which is.
func TestParseListenTailnet(t *testing.T) {
	if _, err := ParseListen("100.101.102.103:42090"); err == nil || !strings.Contains(err.Error(), "fd7a:115c:a1e0") {
		t.Fatalf("CGNAT accepted or unexplained: %v", err)
	}
	got, err := ParseListen("[fd7a:115c:a1e0::1]:42090,10.8.0.1:42090")
	if err != nil || len(got) != 2 {
		t.Fatalf("tailnet IPv6 and WireGuard: %v %v", got, err)
	}
	for _, bad := range []string{"0.0.0.0:42090", "203.0.113.5:42090", "[2001:db8::1]:42090", "[::]:42090"} {
		if _, err := ParseListen(bad); err == nil {
			t.Fatalf("accepted %s", bad)
		}
	}
	if !Shared(netip.MustParseAddr("100.64.0.1")) || Shared(netip.MustParseAddr("10.0.0.1")) || Shared(netip.MustParseAddr("100.128.0.1")) {
		t.Fatal("Shared")
	}
}

// The advertised address (a Docker app behind a published port) follows the
// listener's limits: private, loopback or link-local, never the shared
// Tailscale IPv4 range; a bare address takes the listener's port.
func TestParseAdvertise(t *testing.T) {
	got, err := ParseAdvertise("10.0.0.5, [fd7a:115c:a1e0::1]:42091", 42090)
	if err != nil || len(got) != 2 || got[0].String() != "10.0.0.5:42090" || got[1].String() != "[fd7a:115c:a1e0::1]:42091" {
		t.Fatalf("advertise: %v %v", got, err)
	}
	if got, err := ParseAdvertise("192.168.1.10", 0); err != nil || got[0].Port() != 0 {
		t.Fatalf("a bare address before the listener is known keeps port 0: %v %v", got, err)
	}
	if _, err := ParseAdvertise("100.101.102.103:42090", 42090); err == nil || !strings.Contains(err.Error(), "fd7a:115c:a1e0") {
		t.Fatalf("CGNAT accepted or unexplained: %v", err)
	}
	for _, bad := range []string{"0.0.0.0:42090", "203.0.113.5", "[2001:db8::1]:42090", "[::]:42090", "akkoord.example:42090", "[fe80::1%eth0]:42090"} {
		if _, err := ParseAdvertise(bad, 42090); err == nil {
			t.Fatalf("accepted %s", bad)
		}
	}
	if got, err := ParseAdvertise(" ", 42090); err != nil || len(got) != 0 {
		t.Fatalf("empty: %v %v", got, err)
	}
}

// A heartbeat's addresses replace the machine's list only within the
// listener's limits; the address that answered last stays as a fallback.
func TestFollowAddrs(t *testing.T) {
	ap := netip.MustParseAddrPort
	cur := []netip.AddrPort{ap("172.17.0.2:42090")}
	live := cur[0]
	next, ok := followAddrs([]string{"192.168.1.10:42090"}, cur, live)
	if !ok || len(next) != 2 || next[0] != ap("192.168.1.10:42090") || next[1] != live {
		t.Fatalf("follow: %v %v", next, ok)
	}
	if _, ok := followAddrs([]string{"172.17.0.2:42090"}, cur, live); ok {
		t.Fatal("unchanged list saved again")
	}
	for _, bad := range [][]string{nil, {"203.0.113.5:42090"}, {"100.101.102.103:42090"}, {"192.168.1.10:0"}, {"kelder:42090"}, {"192.168.1.10:42090", "8.8.8.8:42090"},
		{"10.0.0.1:1", "10.0.0.2:1", "10.0.0.3:1", "10.0.0.4:1", "10.0.0.5:1", "10.0.0.6:1", "10.0.0.7:1", "10.0.0.8:1", "10.0.0.9:1"}} {
		if _, ok := followAddrs(bad, cur, live); ok {
			t.Fatalf("accepted %v", bad)
		}
	}
}

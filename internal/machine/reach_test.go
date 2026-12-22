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

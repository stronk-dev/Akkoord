package machine

import (
	"crypto/tls"
	"crypto/x509"
	"net/netip"
	"strings"
	"testing"
	"time"
)

func TestJoinCodeRoundTrip(t *testing.T) {
	addrs := []netip.AddrPort{netip.MustParseAddrPort("10.0.0.2:42090"), netip.MustParseAddrPort("127.0.0.1:42090"), netip.MustParseAddrPort("[fd00::5]:42090")}
	j, err := NewJoin(addrs, [32]byte{1, 2, 3})
	if err != nil {
		t.Fatal(err)
	}
	code := j.String()
	if !strings.HasPrefix(code, "AKM1-") {
		t.Fatal(code)
	}
	for _, typed := range []string{code, strings.ToLower(code), "  AKM1-" + strings.ReplaceAll(code[5:], "-", "") + "\n"} {
		got, err := ParseJoin(typed)
		if err != nil || got.CA != j.CA || got.Secret != j.Secret || len(got.Addrs) != 3 || got.Addrs[2] != addrs[2] {
			t.Fatalf("%q → %+v %v", typed, got, err)
		}
	}
	for _, bad := range []string{"", "AKM1-", "AKM2-" + code[5:], code[:len(code)-4], code + "AAAA"} {
		if _, err := ParseJoin(bad); err == nil {
			t.Fatalf("accepted %q", bad)
		}
	}
	// A code never points at a public address.
	pub, _ := NewJoin([]netip.AddrPort{netip.MustParseAddrPort("8.8.8.8:42090")}, [32]byte{})
	if _, err := ParseJoin(pub.String()); err == nil {
		t.Fatal("public address accepted")
	}
}

func TestParseListen(t *testing.T) {
	got, err := ParseListen("127.0.0.1:42090, 10.1.2.3:42090,[fe80::1]:1")
	if err != nil || len(got) != 3 {
		t.Fatal(got, err)
	}
	for _, bad := range []string{"0.0.0.0:42090", "8.8.8.8:1", "[::]:1", "akkoord:1", "127.0.0.1"} {
		if _, err := ParseListen(bad); err == nil {
			t.Fatalf("accepted %q", bad)
		}
	}
	if got, err := ParseListen(""); err != nil || len(got) != 0 {
		t.Fatal(got, err)
	}
}

func TestCAChain(t *testing.T) {
	now := time.Now()
	c, k, err := NewCA(now)
	if err != nil {
		t.Fatal(err)
	}
	ca, err := LoadCA(c, k)
	if err != nil {
		t.Fatal(err)
	}
	addr := netip.MustParseAddrPort("127.0.0.1:42090")
	lc, err := ca.ListenerCert([]netip.AddrPort{addr}, now)
	if err != nil {
		t.Fatal(err)
	}
	cs := tls.ConnectionState{PeerCertificates: []*x509.Certificate{lc.Leaf, ca.Cert}}
	if err := VerifyListener(Fingerprint(ca.Cert), "127.0.0.1", now)(cs); err != nil {
		t.Fatal(err)
	}
	if VerifyListener([32]byte{9}, "127.0.0.1", now)(cs) == nil {
		t.Fatal("another CA pin accepted")
	}
	if VerifyListener(Fingerprint(ca.Cert), "10.0.0.1", now)(cs) == nil {
		t.Fatal("wrong address accepted")
	}
	// A different CA cannot stand in for the pinned one.
	c2, k2, _ := NewCA(now)
	other, _ := LoadCA(c2, k2)
	if VerifyListener(Fingerprint(ca.Cert), "127.0.0.1", now)(tls.ConnectionState{PeerCertificates: []*x509.Certificate{lc.Leaf, other.Cert}}) == nil {
		t.Fatal("foreign chain accepted")
	}
	_, _, csr, _ := NewKey()
	cert, _, err := ca.SignClient(csr, "m_test", now, ClientTTL)
	if err != nil || cert.Subject.CommonName != "m_test" || cert.NotAfter.Sub(now) < ClientTTL-2*time.Second {
		t.Fatal(cert.NotAfter, err)
	}
	if _, _, err := ca.SignClient([]byte("nope"), "m_test", now, ClientTTL); err == nil {
		t.Fatal("bad CSR signed")
	}
}

// A re-point code carries the listener addresses and the CA fingerprint,
// no secret; it is never mistaken for a join code or the other way round.
func TestRepointCode(t *testing.T) {
	addrs := []netip.AddrPort{netip.MustParseAddrPort("10.0.0.7:42090"), netip.MustParseAddrPort("[fd00::7]:42090")}
	var ca [32]byte
	ca[3] = 9
	r, err := NewRepoint(addrs, ca)
	if err != nil {
		t.Fatal(err)
	}
	code := r.String()
	if !strings.HasPrefix(code, "AKP1-") || !IsRepoint(" "+strings.ToLower(code)) {
		t.Fatal(code)
	}
	back, err := ParseRepoint(strings.ToLower(code[:5] + strings.ReplaceAll(code[5:], "-", " ")))
	if err != nil || back.CA != ca || len(back.Addrs) != 2 || back.Addrs[1] != addrs[1] {
		t.Fatal(back, err)
	}
	if _, err := ParseJoin(code); err == nil {
		t.Fatal("a re-point code parsed as a join code")
	}
	j, _ := NewJoin(addrs, ca)
	if _, err := ParseRepoint(j.String()); err == nil || IsRepoint(j.String()) {
		t.Fatal("a join code parsed as a re-point code")
	}
	if _, err := NewRepoint([]netip.AddrPort{netip.MustParseAddrPort("8.8.8.8:1")}, ca); err != nil {
		t.Fatal(err)
	}
	if _, err := ParseRepoint(Repoint{Addrs: []netip.AddrPort{netip.MustParseAddrPort("8.8.8.8:1")}, CA: ca}.String()); err == nil {
		t.Fatal("a public address in a re-point code")
	}
}

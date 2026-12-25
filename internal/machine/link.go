// Package machine is the link between the app and its enrolled machines
// (DESIGN §9, TOPOLOGY §11): the app's machine CA, single-use join codes
// (AKM1), the wire shapes of the control lane and the machine side of the
// link (`akkoord machine`).
//
// A machine always dials the app. The app listens on a separate private
// listener (never the public reverse proxy) with TLS 1.3. The only route a
// peer without a client certificate may call is enrollment, which needs a
// join code. The machine's private key never leaves the machine.
package machine

import (
	"bytes"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base32"
	"encoding/binary"
	"encoding/hex"
	"encoding/pem"
	"errors"
	"math/big"
	"net/netip"
	"slices"
	"strings"
	"time"
)

// Wire protocol of the link (reported on the control lane).
const (
	LinkProtocol = 1
	// Paths on the machine listener. Every request is a POST.
	PathEnroll  = "/m/v1/enroll"
	PathControl = "/m/v1/control"
	PathRenew   = "/m/v1/renew"
	// Lanes: the jobs lane (claim, source, outputs) and the objects lane
	// (objects and catalogue), each mounted under its prefix.
	PathJobs    = "/m/v1/jobs/"
	PathObjects = "/m/v1/objects/"
)

// Lifetimes. ClientTTL is the machine certificate, RenewBefore the window
// in which the machine asks for a new one over the control lane, ListenerTTL
// the app's own listener certificate (re-issued by the app, trusted via the
// CA), CATTL the CA itself.
const (
	ClientTTL   = 90 * 24 * time.Hour
	RenewBefore = 30 * 24 * time.Hour
	ListenerTTL = 30 * 24 * time.Hour
	CATTL       = 20 * 365 * 24 * time.Hour
	// Heartbeat is the control lane's period; a machine counts as not
	// reachable after Stale without contact.
	Heartbeat = 5 * time.Second
	Stale     = 20 * time.Second
	// Join codes live 30 minutes by default and at most a day.
	CodeTTL    = 30 * time.Minute
	MaxCodeTTL = 24 * time.Hour
)

var b32 = base32.StdEncoding.WithPadding(base32.NoPadding)

// ---------- join codes ----------

// Join is what an AKM1 code carries: where the app's machine listener is,
// the SHA-256 of the app's machine CA (pinned before anything is sent) and
// a 128-bit secret. The app stores only the secret's hash.
type Join struct {
	Addrs  []netip.AddrPort
	CA     [32]byte
	Secret [16]byte
}

const codePrefix = "AKM1-"

var errCode = errors.New("not a valid AKM1 join code")

// NewJoin makes a code with a fresh secret.
func NewJoin(addrs []netip.AddrPort, ca [32]byte) (Join, error) {
	j := Join{Addrs: addrs, CA: ca}
	if len(addrs) == 0 || len(addrs) > 8 {
		return j, errors.New("join code: 1 to 8 listener addresses")
	}
	_, err := rand.Read(j.Secret[:])
	return j, err
}

// String is the code people copy: AKM1- and base32 in groups of five.
func (j Join) String() string {
	var b bytes.Buffer
	encodeAddrs(&b, j.Addrs)
	b.Write(j.CA[:])
	b.Write(j.Secret[:])
	return groupCode(codePrefix, b.Bytes())
}

func encodeAddrs(b *bytes.Buffer, addrs []netip.AddrPort) {
	b.WriteByte(byte(len(addrs)))
	for _, a := range addrs {
		ip := a.Addr().Unmap()
		if ip.Is4() {
			b.WriteByte(4)
			v := ip.As4()
			b.Write(v[:])
		} else {
			b.WriteByte(6)
			v := ip.As16()
			b.Write(v[:])
		}
		binary.Write(b, binary.BigEndian, a.Port())
	}
}

// groupCode is prefix and base32 in groups of five.
func groupCode(prefix string, raw []byte) string {
	enc := b32.EncodeToString(raw)
	var out strings.Builder
	out.WriteString(prefix)
	for i := 0; i < len(enc); i += 5 {
		if i > 0 {
			out.WriteByte('-')
		}
		out.WriteString(enc[i:min(i+5, len(enc))])
	}
	return out.String()
}

// decodeCode reads prefix and base32; spaces, dashes and case do not matter.
func decodeCode(prefix, s string) ([]byte, bool) {
	s = strings.ToUpper(strings.TrimSpace(s))
	if !strings.HasPrefix(s, prefix) {
		return nil, false
	}
	raw := strings.NewReplacer("-", "", " ", "", "\n", "", "\t", "", "\r", "").Replace(s[len(prefix):])
	b, err := b32.DecodeString(raw)
	return b, err == nil && len(b) > 0
}

// decodeAddrs reads 1 to 8 private listener addresses; it returns the rest.
func decodeAddrs(b []byte) ([]netip.AddrPort, []byte, bool) {
	n := int(b[0])
	b = b[1:]
	if n < 1 || n > 8 {
		return nil, nil, false
	}
	var out []netip.AddrPort
	for range n {
		if len(b) < 1 {
			return nil, nil, false
		}
		size := map[byte]int{4: 4, 6: 16}[b[0]]
		if size == 0 || len(b) < 1+size+2 {
			return nil, nil, false
		}
		ip, _ := netip.AddrFromSlice(b[1 : 1+size])
		port := binary.BigEndian.Uint16(b[1+size:])
		b = b[1+size+2:]
		a := netip.AddrPortFrom(ip, port)
		if !Private(a) {
			return nil, nil, false
		}
		out = append(out, a)
	}
	return out, b, true
}

// ParseJoin reads a code; spaces, dashes and case do not matter.
func ParseJoin(s string) (Join, error) {
	var j Join
	b, ok := decodeCode(codePrefix, s)
	if !ok {
		return j, errCode
	}
	addrs, b, ok := decodeAddrs(b)
	if !ok || len(b) != 32+16 {
		return j, errCode
	}
	j.Addrs = addrs
	copy(j.CA[:], b[:32])
	copy(j.Secret[:], b[32:])
	return j, nil
}

// SecretHash is what the app stores for a code.
func SecretHash(secret []byte) string {
	h := sha256.Sum256(secret)
	return hex.EncodeToString(h[:])
}

// Private: the machine listener and the addresses in a code are loopback,
// private, link-local or carrier-grade NAT (100.64.0.0/10, the IPv4
// addresses of Tailscale and similar overlays; band leader's decision,
// 25 Dec 2026), never a public address.
func Private(a netip.AddrPort) bool {
	return a.IsValid() && a.Port() != 0 && privateAddr(a.Addr())
}

func privateAddr(ip netip.Addr) bool {
	ip = ip.Unmap()
	return ip.Zone() == "" && (ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || Shared(ip))
}

// ErrPublic: an address the listener refuses because anyone on the
// internet could reach it (a public address, or an unspecified one that
// binds every interface). Beheer names it in plain words.
var ErrPublic = errors.New("not a private address")

// PublicError is the refusal of one public address.
type PublicError struct{ What, Addr string }

func (e *PublicError) Error() string {
	return e.What + ": " + e.Addr + " is a public address: machines connect only over a loopback, private, link-local or carrier-grade NAT (100.64.0.0/10, Tailscale) address"
}
func (e *PublicError) Unwrap() error { return ErrPublic }

// ParseListen reads -machines-listen: comma-separated ip:port, each private.
// Port 0 picks a free port (tests).
func ParseListen(raw string) ([]netip.AddrPort, error) {
	return parseAddrs("machines listen", raw, func(f string) (netip.AddrPort, error) {
		a, err := netip.ParseAddrPort(f)
		if err != nil {
			return a, errors.New("machines listen: " + f + " is not ip:port")
		}
		return a, nil
	})
}

// ParseAdvertise reads the address for machines (-machines-advertise or
// Beheer): where a machine reaches the listener when that is not where it
// binds, such as an app in a Docker container behind a port published on a
// private host address. Comma-separated ip:port or a bare ip, which takes
// port (the listener's; 0 while it is unknown). The same limits as the
// listener: loopback, private, link-local or carrier-grade NAT, never a
// public one.
func ParseAdvertise(raw string, port uint16) ([]netip.AddrPort, error) {
	return parseAddrs("machines advertise", raw, func(f string) (netip.AddrPort, error) {
		if a, err := netip.ParseAddrPort(f); err == nil {
			return a, nil
		}
		ip, err := netip.ParseAddr(strings.TrimSuffix(strings.TrimPrefix(f, "["), "]"))
		if err != nil {
			return netip.AddrPort{}, errors.New("machines advertise: " + f + " is not an IP address or ip:port")
		}
		return netip.AddrPortFrom(ip, port), nil
	})
}

func parseAddrs(what, raw string, parse func(string) (netip.AddrPort, error)) ([]netip.AddrPort, error) {
	var out []netip.AddrPort
	for _, f := range strings.Split(raw, ",") {
		f = strings.TrimSpace(f)
		if f == "" {
			continue
		}
		a, err := parse(f)
		if err != nil {
			return nil, err
		}
		a = netip.AddrPortFrom(a.Addr().Unmap(), a.Port())
		ip := a.Addr()
		if ip.Zone() != "" {
			return nil, errors.New(what + ": " + f + " names an interface zone; give the address alone")
		}
		if !privateAddr(ip) {
			return nil, &PublicError{what, f}
		}
		if !slices.Contains(out, a) {
			out = append(out, a)
		}
	}
	if len(out) > 8 {
		return nil, errors.New(what + ": at most 8 addresses")
	}
	return out, nil
}

// ---------- the machine CA ----------

// CA is the app's machine CA. It signs machine client certificates and the
// listener's server certificate. The key stays on the app.
type CA struct {
	Cert    *x509.Certificate
	Key     *ecdsa.PrivateKey
	CertPEM []byte
}

func serial() *big.Int {
	n, _ := rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 127))
	return n.Add(n, big.NewInt(1))
}

// NewCA makes a fresh CA: the PEM certificate and the PEM key.
func NewCA(now time.Time) (certPEM, keyPEM []byte, err error) {
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return nil, nil, err
	}
	tpl := &x509.Certificate{
		SerialNumber:          serial(),
		Subject:               pkix.Name{CommonName: "Akkoord machine CA"},
		NotBefore:             now.Add(-time.Hour),
		NotAfter:              now.Add(CATTL),
		KeyUsage:              x509.KeyUsageCertSign | x509.KeyUsageDigitalSignature,
		BasicConstraintsValid: true,
		IsCA:                  true,
		MaxPathLenZero:        true,
	}
	der, err := x509.CreateCertificate(rand.Reader, tpl, tpl, &key.PublicKey, key)
	if err != nil {
		return nil, nil, err
	}
	kd, err := x509.MarshalECPrivateKey(key)
	if err != nil {
		return nil, nil, err
	}
	return pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}), pem.EncodeToMemory(&pem.Block{Type: "EC PRIVATE KEY", Bytes: kd}), nil
}

// LoadCA parses a stored CA.
func LoadCA(certPEM, keyPEM []byte) (*CA, error) {
	cb, _ := pem.Decode(certPEM)
	kb, _ := pem.Decode(keyPEM)
	if cb == nil || kb == nil {
		return nil, errors.New("machine CA: bad PEM")
	}
	cert, err := x509.ParseCertificate(cb.Bytes)
	if err != nil {
		return nil, err
	}
	key, err := x509.ParseECPrivateKey(kb.Bytes)
	if err != nil {
		return nil, err
	}
	return &CA{Cert: cert, Key: key, CertPEM: certPEM}, nil
}

// Fingerprint is the SHA-256 of a certificate's DER.
func Fingerprint(c *x509.Certificate) [32]byte { return sha256.Sum256(c.Raw) }

// FingerprintHex is Fingerprint in lower-case hex (what the registry keeps).
func FingerprintHex(c *x509.Certificate) string {
	f := Fingerprint(c)
	return hex.EncodeToString(f[:])
}

// SignClient signs a machine's CSR: CN = the machine id, client auth only.
func (ca *CA) SignClient(csrDER []byte, id string, now time.Time, ttl time.Duration) (*x509.Certificate, []byte, error) {
	csr, err := x509.ParseCertificateRequest(csrDER)
	if err != nil || csr.CheckSignature() != nil {
		return nil, nil, errors.New("machine CSR: invalid")
	}
	pub, ok := csr.PublicKey.(*ecdsa.PublicKey)
	if !ok || pub.Curve != elliptic.P256() {
		return nil, nil, errors.New("machine CSR: P-256 key required")
	}
	tpl := &x509.Certificate{
		SerialNumber: serial(),
		Subject:      pkix.Name{CommonName: id},
		NotBefore:    now.Add(-5 * time.Minute),
		NotAfter:     now.Add(ttl),
		KeyUsage:     x509.KeyUsageDigitalSignature,
		ExtKeyUsage:  []x509.ExtKeyUsage{x509.ExtKeyUsageClientAuth},
	}
	der, err := x509.CreateCertificate(rand.Reader, tpl, ca.Cert, pub, ca.Key)
	if err != nil {
		return nil, nil, err
	}
	cert, err := x509.ParseCertificate(der)
	if err != nil {
		return nil, nil, err
	}
	return cert, pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}), nil
}

// ListenerCert is the listener's server certificate for its addresses. The
// chain carries the CA, so a machine that has only the CA fingerprint (from
// its join code) can verify it.
func (ca *CA) ListenerCert(addrs []netip.AddrPort, now time.Time) (*tls.Certificate, error) {
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return nil, err
	}
	tpl := &x509.Certificate{
		SerialNumber: serial(),
		Subject:      pkix.Name{CommonName: "Akkoord machine listener"},
		NotBefore:    now.Add(-5 * time.Minute),
		NotAfter:     now.Add(ListenerTTL),
		KeyUsage:     x509.KeyUsageDigitalSignature,
		ExtKeyUsage:  []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
	}
	for _, a := range addrs {
		tpl.IPAddresses = append(tpl.IPAddresses, a.Addr().AsSlice())
	}
	der, err := x509.CreateCertificate(rand.Reader, tpl, ca.Cert, &key.PublicKey, ca.Key)
	if err != nil {
		return nil, err
	}
	leaf, err := x509.ParseCertificate(der)
	if err != nil {
		return nil, err
	}
	return &tls.Certificate{Certificate: [][]byte{der, ca.Cert.Raw}, PrivateKey: key, Leaf: leaf}, nil
}

// NewKey makes a machine key and a CSR for it.
func NewKey() (key *ecdsa.PrivateKey, keyPEM, csrDER []byte, err error) {
	key, err = ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return
	}
	csrDER, err = x509.CreateCertificateRequest(rand.Reader, &x509.CertificateRequest{Subject: pkix.Name{CommonName: "akkoord machine"}}, key)
	if err != nil {
		return
	}
	kd, err := x509.MarshalECPrivateKey(key)
	if err != nil {
		return
	}
	keyPEM = pem.EncodeToMemory(&pem.Block{Type: "EC PRIVATE KEY", Bytes: kd})
	return
}

// VerifyListener checks the app's listener chain against the pinned CA
// fingerprint: the CA must be in the chain and sign the leaf for host.
func VerifyListener(pin [32]byte, host string, now time.Time) func(tls.ConnectionState) error {
	return func(cs tls.ConnectionState) error {
		if len(cs.PeerCertificates) == 0 {
			return errors.New("machine link: no listener certificate")
		}
		roots := x509.NewCertPool()
		found := false
		for _, c := range cs.PeerCertificates[1:] {
			if Fingerprint(c) == pin {
				roots.AddCert(c)
				found = true
			}
		}
		if !found {
			return errors.New("machine link: the listener is not signed by the pinned machine CA")
		}
		_, err := cs.PeerCertificates[0].Verify(x509.VerifyOptions{Roots: roots, DNSName: host, CurrentTime: now, KeyUsages: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth}})
		return err
	}
}

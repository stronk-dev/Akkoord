package machine

// Reaching the listener from another network (deploy/machine/README.md "On
// another network"). The listener stays on loopback, private, link-local or
// carrier-grade NAT addresses (AGENTS rule 5); a machine elsewhere reaches one through a
// private network the operator sets up: a LAN, WireGuard, Tailscale or a
// Docker network. Two checks tell whether that works before anything is
// enrolled: the app dials its own listener addresses and says what each one
// is (Kind), and `akkoord machine -check` dials them from the machine with
// the join code, without using it (CheckReach). The check announces itself on
// PathReach with the code's secret, so Machine toevoegen hears it.

import (
	"bytes"
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

// PathReach is the check's announcement: {secret} → 200 {name} while the
// code is open, 403 when it is used, expired or unknown. It enrolls nothing.
const PathReach = "/m/v1/reach"

// ReachRequest is what -check sends: only the join code's secret.
type ReachRequest struct {
	Secret []byte `json:"secret"`
}

// ReachReply names the machine the code was made for.
type ReachReply struct {
	Name string `json:"name"`
}

// Address kinds, for the dialog's words.
const (
	KindLoopback  = "loopback"  // this host only (a container with --network host)
	KindLinkLocal = "linklocal" // a direct cable or the same switch, no router
	KindWireGuard = "wireguard" // a WireGuard interface (wg0, …)
	KindTailscale = "tailscale" // the tailnet (tailscale0, fd7a:115c:a1e0::/48)
	KindDocker    = "docker"    // a Docker bridge on this host (docker0, br-…)
	KindLAN       = "lan"       // another private network
)

var (
	tailnet6 = netip.MustParsePrefix("fd7a:115c:a1e0::/48")
	cgnat    = netip.MustParsePrefix("100.64.0.0/10")
)

// Kind says what network a listener address is on, from the address and
// the name of the interface that holds it ("" when unknown).
func Kind(a netip.Addr, iface string) string {
	a = a.Unmap()
	name := strings.ToLower(iface)
	switch {
	case a.IsLoopback():
		return KindLoopback
	case strings.HasPrefix(name, "tailscale") || tailnet6.Contains(a) || cgnat.Contains(a):
		return KindTailscale
	case strings.HasPrefix(name, "wg") || strings.HasPrefix(name, "wireguard"):
		return KindWireGuard
	case name == "docker0" || strings.HasPrefix(name, "br-"):
		return KindDocker
	case a.IsLinkLocalUnicast():
		return KindLinkLocal
	}
	return KindLAN
}

// Shared is a Tailscale or carrier-grade NAT IPv4 address (100.64.0.0/10,
// RFC 6598). Rule 5 counts it as private (band leader's decision, 25 Dec
// 2026): an overlay such as Tailscale hands these out to its own hosts, and
// the internet cannot route them.
func Shared(a netip.Addr) bool { return cgnat.Contains(a.Unmap()) }

// Interface finds the interface that holds a, "" when none does.
func Interface(a netip.Addr) string {
	ifs, err := net.Interfaces()
	if err != nil {
		return ""
	}
	for _, i := range ifs {
		addrs, err := i.Addrs()
		if err != nil {
			continue
		}
		for _, x := range addrs {
			if n, ok := x.(*net.IPNet); ok {
				if ip, ok := netip.AddrFromSlice(n.IP); ok && ip.Unmap() == a.Unmap() {
					return i.Name
				}
			}
		}
	}
	return ""
}

// Reach is one listener address as a check saw it.
type Reach struct {
	Addr netip.AddrPort
	// OK: TCP, the pinned TLS handshake and (with a secret) the code.
	OK bool
	// Step that failed: "tcp", "tls" or "code"; Why in words for a log.
	Step, Why string
	Name      string // the machine name the code was made for
}

// Dial checks one address: TCP within timeout, a TLS handshake that the
// pinned CA signs, and with a secret the PathReach announcement.
func Dial(ctx context.Context, a netip.AddrPort, pin [32]byte, secret []byte, timeout time.Duration, now func() time.Time) Reach {
	r := Reach{Addr: a}
	if now == nil {
		now = time.Now
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	raw, err := (&net.Dialer{}).DialContext(ctx, "tcp", a.String())
	if err != nil {
		r.Step, r.Why = "tcp", tcpWhy(err)
		return r
	}
	host := a.Addr().Unmap().String()
	cfg := &tls.Config{MinVersion: tls.VersionTLS13, InsecureSkipVerify: true, ServerName: host, VerifyConnection: VerifyListener(pin, host, now())}
	c := tls.Client(raw, cfg)
	if err := c.HandshakeContext(ctx); err != nil {
		raw.Close()
		r.Step, r.Why = "tls", "something answers, but not this app's machine listener (its certificate does not match the code): "+err.Error()
		return r
	}
	if secret == nil {
		c.Close()
		r.OK = true
		return r
	}
	body, _ := json.Marshal(ReachRequest{Secret: secret})
	used := false
	tr := &http.Transport{DialTLSContext: func(context.Context, string, string) (net.Conn, error) {
		if used {
			return nil, errors.New("one connection")
		}
		used = true
		return c, nil
	}}
	defer tr.CloseIdleConnections()
	req, _ := http.NewRequestWithContext(ctx, "POST", "https://"+a.String()+PathReach, bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	res, err := (&http.Client{Transport: tr}).Do(req)
	if err != nil {
		r.Step, r.Why = "code", "the listener did not answer the check: "+err.Error()
		return r
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(res.Body, 4<<10))
	switch res.StatusCode {
	case http.StatusOK:
		var rep ReachReply
		json.Unmarshal(b, &rep)
		r.OK, r.Name = true, rep.Name
	case http.StatusNotFound:
		// An app from before the check: the listener is reached all the same.
		r.OK = true
	default:
		r.Step, r.Why = "code", "reached the app, but this join code is used, expired or unknown: make a new one in Beheer → Machines"
	}
	return r
}

func tcpWhy(err error) string {
	var ne net.Error
	switch {
	case errors.Is(err, syscall.ECONNREFUSED):
		return "refused: this host reaches the address, but nothing listens there (is it in AKKOORD_MACHINES_LISTEN, and is Akkoord running?) or a firewall rejects it"
	case errors.Is(err, syscall.ENETUNREACH), errors.Is(err, syscall.EHOSTUNREACH):
		return "no route: this host is not on that network (join the LAN, WireGuard or tailnet first)"
	case errors.As(err, &ne) && ne.Timeout(), errors.Is(err, context.DeadlineExceeded):
		return "no answer: no route to that network, or a firewall drops the port"
	}
	return err.Error()
}

// CheckReach is `akkoord machine -check`: it dials every listener address in the
// join code, or in the saved link when there is no code, and writes one line
// per address. It enrolls nothing and never prints the code. It returns an
// error when no address works.
func CheckReach(ctx context.Context, code, stateDir string, out io.Writer) error {
	var addrs []netip.AddrPort
	var pin [32]byte
	var secret []byte
	switch {
	case strings.TrimSpace(code) != "":
		j, err := ParseJoin(code)
		if err != nil {
			return err
		}
		addrs, pin, secret = j.Addrs, j.CA, j.Secret[:]
		fmt.Fprintf(out, "checking the app's machine listener from this host with the join code (not used up)\n")
	default:
		st, err := loadState(stateDir)
		if err != nil {
			if errors.Is(err, errNoState) {
				return errors.New("no join code (AKKOORD_MACHINE_CODE or the join file) and no saved link in " + filepath.Clean(stateDir))
			}
			return err
		}
		addrs, pin = st.addrs, st.pin
		fmt.Fprintf(out, "checking the app's machine listener from this host with the saved link of %s\n", st.Name)
	}
	ok := false
	for _, a := range addrs {
		r := Dial(ctx, a, pin, secret, 5*time.Second, nil)
		switch {
		case r.OK && r.Name != "":
			fmt.Fprintf(out, "ok   %s: reached the app; the code is for %q\n", a, r.Name)
		case r.OK:
			fmt.Fprintf(out, "ok   %s: reached the app\n", a)
		default:
			fmt.Fprintf(out, "fail %s: %s\n", a, r.Why)
		}
		if a.Addr().IsLoopback() && !r.OK {
			fmt.Fprintf(out, "     %s is the app host itself: only a machine on that host (a container with --network host) reaches it\n", a.Addr())
		}
		ok = ok || r.OK
	}
	if !ok {
		return errors.New("no listener address answered: see deploy/machine/README.md, On another network")
	}
	return nil
}

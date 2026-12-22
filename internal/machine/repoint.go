package machine

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/netip"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"
)

// ---------- re-pointing a machine at a moved listener ----------
//
// After a restore onto another host (DESIGN §9, "Restoring into place") the
// app has the same machine CA (it is in the database) and still knows every
// machine's certificate, but listens at a new address. A re-point code
// (AKP1) carries only the new listener addresses and the CA's fingerprint:
// no secret. A machine takes it only when the fingerprint is the one it
// pinned at enrollment, so a code can only ever point it at the same app,
// which still has to accept its certificate. The machine keeps its id, its
// key and its duties.

const repointPrefix = "AKP1-"

var errRepoint = errors.New("not a valid AKP1 re-point code")

// ErrRefused: the app does not know this machine (any more).
var ErrRefused = errRefused

// ErrOtherApp: the code is for another app (another machine CA).
var ErrOtherApp = errors.New("this code is for another Akkoord server (its machine CA differs from the one this machine trusts)")

// Repoint is what an AKP1 code carries.
type Repoint struct {
	Addrs []netip.AddrPort
	CA    [32]byte
}

// NewRepoint makes the code for these listener addresses.
func NewRepoint(addrs []netip.AddrPort, ca [32]byte) (Repoint, error) {
	if len(addrs) == 0 || len(addrs) > 8 {
		return Repoint{}, errors.New("re-point code: 1 to 8 listener addresses")
	}
	return Repoint{Addrs: addrs, CA: ca}, nil
}

// String is the code people copy: AKP1- and base32 in groups of five.
func (r Repoint) String() string {
	var b bytes.Buffer
	encodeAddrs(&b, r.Addrs)
	b.Write(r.CA[:])
	return groupCode(repointPrefix, b.Bytes())
}

// IsRepoint reports whether s looks like a re-point code (not a join code).
func IsRepoint(s string) bool {
	return strings.HasPrefix(strings.ToUpper(strings.TrimSpace(s)), repointPrefix)
}

// ParseRepoint reads a code; spaces, dashes and case do not matter.
func ParseRepoint(s string) (Repoint, error) {
	var r Repoint
	b, ok := decodeCode(repointPrefix, s)
	if !ok {
		return r, errRepoint
	}
	addrs, b, ok := decodeAddrs(b)
	if !ok || len(b) != 32 {
		return r, errRepoint
	}
	r.Addrs = addrs
	copy(r.CA[:], b)
	return r, nil
}

// RepointState points the machine's link (link.json in dir) at the code's
// addresses. It keeps the id, the key and the certificate. from is where it
// pointed before; changed is false when it already pointed there.
func RepointState(dir string, r Repoint) (from []string, changed bool, err error) {
	st, err := loadState(dir)
	if errors.Is(err, errNoState) {
		return nil, false, errors.New("this machine is not enrolled yet: use a join code (AKM1-…) from Beheer → Machines")
	}
	if err != nil {
		return nil, false, err
	}
	if st.pin != r.CA {
		return st.Addrs, false, ErrOtherApp
	}
	from = slices.Clone(st.Addrs)
	var to []string
	for _, a := range r.Addrs {
		to = append(to, a.String())
	}
	if slices.Equal(from, to) {
		return from, false, nil
	}
	st.Addrs = to
	b, _ := json.MarshalIndent(st, "", "  ")
	return from, true, writeFile(dir, "link.json", b)
}

// ReachApp checks, with the machine's own certificate, that the app answers
// at the addresses in its link: nil when one does and accepts the machine.
// It sends nothing but the TLS handshake and one empty request.
func ReachApp(ctx context.Context, dir string) (string, error) {
	st, err := loadState(dir)
	if err != nil {
		return "", err
	}
	st.now = time.Now
	hc := st.client(true)
	defer hc.CloseIdleConnections()
	var last error
	for _, a := range st.addrs {
		req, _ := http.NewRequestWithContext(ctx, "GET", "https://"+a.String()+"/m/v1/reach", nil)
		res, err := hc.Do(req)
		if err != nil {
			var op *net.OpError
			switch {
			case strings.Contains(err.Error(), "bad certificate") || strings.Contains(err.Error(), "certificate required"):
				return a.String(), errRefused
			case strings.Contains(err.Error(), "pinned machine CA"):
				return a.String(), ErrOtherApp
			case errors.As(err, &op):
				last = fmt.Errorf("%s: %w", a, op.Err)
			default:
				last = fmt.Errorf("%s: %w", a, err)
			}
			continue
		}
		res.Body.Close()
		return a.String(), nil
	}
	return "", last
}

// linkStamp is when link.json last changed: a running machine reloads its
// link when a re-point rewrote it.
func linkStamp(dir string) time.Time {
	fi, err := os.Stat(filepath.Join(dir, "link.json"))
	if err != nil {
		return time.Time{}
	}
	return fi.ModTime()
}

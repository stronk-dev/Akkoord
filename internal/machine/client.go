package machine

import (
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/netip"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
)

// Config is `akkoord machine`. The join code comes from JoinFile (written
// by the installer; deleted after use) or, only while the machine has no
// state yet, from Code (AKKOORD_MACHINE_CODE). An AKP1 re-point code in
// Code applies at every start, also to a linked machine. The code is never logged.
type Config struct {
	StateDir                           string
	JoinFile                           string
	Code                               string
	envRepointed                       bool     // an AKP1 Code was applied in this run
	Store                              string   // -store: a folder for recordings and media (offered only)
	Catalogue                          string   // -catalogue: a folder for the catalogue index (offered only)
	Spaces                             []string // host grants, never taken from the link
	StoreBudgetMiB, CatalogueBudgetMiB int64
	folders                            []FolderStatus
	pools                              []Pool
	// Ready measures a GPU host's readiness (ready.go), at enrollment and
	// every ReadyEvery while linked; nil reports none.
	Ready   func(context.Context) *Ready
	ready   *Ready
	readyAt time.Time
	Probe   Probe
	Version string

	// Lanes runs the duties the app assigns; Run restarts it when they
	// change and stops it when the app refuses the machine. nil: the
	// machine only heartbeats.
	Lanes func(ctx context.Context, a Assignment)
	// EnrollOnly stops after a successful enrollment (the deploy tooling
	// enrolls before it starts the service).
	EnrollOnly bool

	Log *slog.Logger
	// Tests: the clock, the heartbeat period and a fixed processing report.
	Now        func() time.Time
	Heartbeat  time.Duration
	Processing *Processing
	// Enrolled, when set, hears the machine's id after enrollment.
	Enrolled func(id string)
}

// state is what the machine keeps in StateDir (0700): its key, its
// certificate, the CA and where the app listens.
type state struct {
	ID    string   `json:"id"`
	Name  string   `json:"name"`
	Addrs []string `json:"addrs"`
	CA    string   `json:"ca_sha256"`

	pin   [32]byte
	now   func() time.Time
	addrs []netip.AddrPort
	mu    sync.Mutex
	cert  *tls.Certificate
	live  netip.AddrPort // the address that answered last
}

var (
	errRefused = errors.New("machine link: the app refused this machine (revoked or replaced)")
	errNoState = errors.New("machine link: not enrolled")
	errRelink  = errors.New("machine link: re-pointed")
)

func (c *Config) now() time.Time {
	if c.Now != nil {
		return c.Now()
	}
	return time.Now()
}

func (c *Config) log() *slog.Logger {
	if c.Log != nil {
		return c.Log
	}
	return slog.Default()
}

// Run keeps the machine linked until ctx ends: enroll with a code when
// there is one, then heartbeat on the control lane and renew the
// certificate in time. A refused machine waits for a new join code.
func Run(ctx context.Context, cfg Config) error {
	if cfg.StateDir == "" || !filepath.IsAbs(cfg.StateDir) {
		return errors.New("machine: -state must be an absolute folder")
	}
	if err := checkSpaces(cfg.Spaces); err != nil {
		return err
	}
	if err := os.MkdirAll(cfg.StateDir, 0o700); err != nil {
		return err
	}
	if cfg.Heartbeat == 0 {
		cfg.Heartbeat = Heartbeat
	}
	proc := cfg.Processing
	if proc == nil {
		p := cfg.Probe.Run(ctx)
		proc = &p
	}
	cfg.log().Info("machine self-check", "kinds", strings.Join(proc.Kinds, ","))
	waiting, refused := false, false
	backoff := time.Second
	lanes := &laneRunner{run: cfg.Lanes}
	defer lanes.stop()
	for ctx.Err() == nil {
		st, err := loadState(cfg.StateDir)
		if st != nil {
			st.now = cfg.now
		}
		if err != nil && !errors.Is(err, errNoState) {
			cfg.log().Error("machine state unreadable", "err", err)
		}
		code, fromFile := cfg.joinCode(st == nil || refused)
		if IsRepoint(code) {
			// A re-point code in the join file: the app moved (a restore
			// onto another host). Same app, same identity, new address.
			raw := code
			code = ""
			if r, err := ParseRepoint(raw); err != nil {
				cfg.log().Warn("machine re-point: the code in the join file is not valid", "err", err)
			} else if st == nil {
				cfg.log().Warn("machine re-point: not enrolled yet; a re-point code needs an enrolled machine")
			} else if from, changed, err := RepointState(cfg.StateDir, r); err != nil {
				cfg.log().Warn("machine re-point refused", "err", err)
			} else {
				if changed {
					cfg.log().Info("machine re-pointed at the app's new listener", "from", strings.Join(from, ","), "to", fmt.Sprint(r.Addrs))
				}
				refused = false
				st, _ = loadState(cfg.StateDir)
				if st != nil {
					st.now = cfg.now
				}
			}
			if fromFile {
				os.Remove(cfg.JoinFile)
			} else {
				cfg.envRepointed = true
			}
		}
		if code != "" {
			cfg.folders, cfg.pools = nil, nil
			cfg.measure(ctx)
			next, err := cfg.enroll(ctx, code, cfg.offers(*proc))
			if err == nil {
				st, refused, waiting = next, false, false
				if fromFile {
					os.Remove(cfg.JoinFile)
				}
				cfg.log().Info("machine enrolled", "name", st.Name, "id", st.ID)
				if cfg.Enrolled != nil {
					cfg.Enrolled(st.ID)
				}
				if cfg.EnrollOnly {
					return nil
				}
			} else {
				var ne net.Error
				if errors.As(err, &ne) {
					cfg.log().Warn("machine enrollment failed: the app's machine listener is not reachable from here; `akkoord machine -check` tells per address why (deploy/machine/README.md, On another network)", "err", err)
				} else {
					cfg.log().Warn("machine enrollment failed: check that the join code is current and unused", "err", err)
				}
				if st == nil || refused {
					sleep(ctx, 15*time.Second)
					continue
				}
			}
		}
		if st == nil || refused {
			if !waiting {
				cfg.log().Info("machine waiting for a join code", "file", cfg.JoinFile)
				waiting = true
			}
			sleep(ctx, 5*time.Second)
			continue
		}
		if cfg.EnrollOnly {
			return nil // already enrolled
		}
		err = cfg.link(ctx, st, proc, lanes)
		switch {
		case ctx.Err() != nil:
		case errors.Is(err, errRelink):
			cfg.log().Info("machine link re-pointed; connecting to the new address")
			continue
		case errors.Is(err, errRefused):
			cfg.log().Warn("machine access refused: revoked in Beheer or replaced; enroll again with a new join code")
			// Nothing runs for an app that no longer knows this machine.
			lanes.stop()
			refused = true
		default:
			cfg.log().Warn("machine link down", "err", err)
			sleep(ctx, backoff)
			backoff = min(backoff*2, time.Minute)
			continue
		}
		backoff = time.Second
	}
	return nil
}

func sleep(ctx context.Context, d time.Duration) {
	select {
	case <-ctx.Done():
	case <-time.After(d):
	}
}

// joinCode: a code in the join file always counts (the operator wants this
// machine enrolled again); the environment only while there is no state.
func (c *Config) joinCode(fresh bool) (string, bool) {
	if c.JoinFile != "" {
		if b, err := os.ReadFile(c.JoinFile); err == nil && strings.TrimSpace(string(b)) != "" {
			return strings.TrimSpace(string(b)), true
		}
	}
	code := strings.TrimSpace(c.Code)
	// A re-point code in AKKOORD_MACHINE_CODE also applies to a linked
	// machine, once per start: a Docker machine follows a restored app
	// with an environment change and a restart.
	if IsRepoint(code) {
		if c.envRepointed {
			return "", false
		}
		return code, false
	}
	if fresh {
		return code, false
	}
	return "", false
}

func (c *Config) offers(p Processing) Offers {
	o := Offers{Version: c.Version, Protocols: map[string]int{"link": LinkProtocol}, Pools: []Pool{}, Processing: p}
	o.OS, o.Arch, o.CPUs = host()
	if c.Store != "" {
		o.Pools = append(o.Pools, pool("main", []string{"recordings", "media", "backups"}, c.Store))
	}
	if c.Catalogue != "" {
		o.Pools = append(o.Pools, pool("catalogue", []string{"catalogue"}, c.Catalogue))
	}
	o.Spaces, o.Folders = c.spaces(), c.folders
	o.Ready = c.ready
	o.Pools = append(o.Pools, c.pools...)
	return o
}

// measure refreshes the readiness report when it is older than ReadyEvery.
func (c *Config) measure(ctx context.Context) {
	if c.Ready == nil || !c.readyAt.IsZero() && c.now().Sub(c.readyAt) < ReadyEvery {
		return
	}
	c.ready, c.readyAt = c.Ready(ctx), c.now()
}

// client is an HTTPS client that pins the CA and dials the listener.
func (st *state) client(withCert bool) *http.Client {
	cfg := &tls.Config{
		MinVersion: tls.VersionTLS13,
		// Verification is VerifyListener: the pinned CA must sign the leaf.
		InsecureSkipVerify: true,
	}
	cfg.VerifyConnection = func(cs tls.ConnectionState) error {
		host := cs.ServerName
		return VerifyListener(st.pin, host, st.now())(cs)
	}
	if withCert {
		cfg.GetClientCertificate = func(*tls.CertificateRequestInfo) (*tls.Certificate, error) {
			st.mu.Lock()
			defer st.mu.Unlock()
			return st.cert, nil
		}
	}
	tr := &http.Transport{TLSClientConfig: cfg, ForceAttemptHTTP2: false, MaxIdleConnsPerHost: 2, IdleConnTimeout: 30 * time.Second,
		DialContext: (&net.Dialer{Timeout: 5 * time.Second}).DialContext, TLSHandshakeTimeout: 5 * time.Second, ResponseHeaderTimeout: 15 * time.Second}
	// The listener's certificate names its IP addresses.
	tr.DialTLSContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
		host, _, _ := net.SplitHostPort(addr)
		c := cfg.Clone()
		c.ServerName = host
		d := &tls.Dialer{NetDialer: &net.Dialer{Timeout: 5 * time.Second}, Config: c}
		return d.DialContext(ctx, network, addr)
	}
	return &http.Client{Transport: tr, Timeout: 20 * time.Second}
}

// post sends JSON to the first listener address that answers.
func (st *state) post(ctx context.Context, hc *http.Client, path string, in, out any) error {
	body, _ := json.Marshal(in)
	var last error
	for _, a := range st.addrs {
		req, _ := http.NewRequestWithContext(ctx, "POST", "https://"+a.String()+path, bytes.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		res, err := hc.Do(req)
		if err != nil {
			if strings.Contains(err.Error(), "bad certificate") {
				return errRefused
			}
			last = err
			continue
		}
		b, _ := io.ReadAll(io.LimitReader(res.Body, 1<<20))
		res.Body.Close()
		switch {
		case res.StatusCode == http.StatusForbidden:
			return errRefused
		case res.StatusCode != http.StatusOK:
			return fmt.Errorf("machine link: %s answered %d", path, res.StatusCode)
		}
		st.mu.Lock()
		st.live = a
		st.mu.Unlock()
		return json.Unmarshal(b, out)
	}
	return last
}

func (c *Config) enroll(ctx context.Context, code string, offers Offers) (*state, error) {
	j, err := ParseJoin(code)
	if err != nil {
		return nil, err
	}
	_, keyPEM, csr, err := NewKey()
	if err != nil {
		return nil, err
	}
	st := &state{pin: j.CA, addrs: j.Addrs, now: c.now}
	var rep EnrollReply
	err = st.post(ctx, st.client(false), PathEnroll, EnrollRequest{Secret: j.Secret[:], CSR: csr, Offers: offers}, &rep)
	if errors.Is(err, errRefused) {
		return nil, errors.New("join code refused")
	}
	if err != nil {
		return nil, err
	}
	ca, _ := pem.Decode([]byte(rep.CA))
	if ca == nil {
		return nil, errors.New("enroll: no CA")
	}
	caCert, err := x509.ParseCertificate(ca.Bytes)
	if err != nil || Fingerprint(caCert) != j.CA {
		return nil, errors.New("enroll: the CA does not match the join code")
	}
	cert, err := tls.X509KeyPair([]byte(rep.Cert), keyPEM)
	if err != nil {
		return nil, err
	}
	if _, err := cert.Leaf.Verify(x509.VerifyOptions{Roots: pool1(caCert), KeyUsages: []x509.ExtKeyUsage{x509.ExtKeyUsageClientAuth}}); err != nil || cert.Leaf.Subject.CommonName != rep.ID {
		return nil, errors.New("enroll: certificate does not verify")
	}
	st.ID, st.Name, st.CA = rep.ID, rep.Name, hex.EncodeToString(j.CA[:])
	for _, a := range j.Addrs {
		st.Addrs = append(st.Addrs, a.String())
	}
	st.cert = &cert
	if err := saveState(c.StateDir, st, keyPEM, []byte(rep.Cert), []byte(rep.CA)); err != nil {
		return nil, err
	}
	return st, nil
}

func pool1(c *x509.Certificate) *x509.CertPool {
	p := x509.NewCertPool()
	p.AddCert(c)
	return p
}

// link heartbeats until an error; it renews the certificate when the app
// says so or fewer than RenewBefore remain, and keeps the lanes on the
// duties of the last reply.
func (c *Config) link(ctx context.Context, st *state, proc *Processing, lanes *laneRunner) error {
	hc := st.client(true)
	defer hc.CloseIdleConnections()
	announced := false
	t := time.NewTicker(c.Heartbeat)
	defer t.Stop()
	stamp := linkStamp(c.StateDir)
	for {
		if linkStamp(c.StateDir) != stamp {
			// `akkoord machine repoint` rewrote the link: reload it.
			return errRelink
		}
		if code, _ := c.joinCode(false); IsRepoint(code) {
			// A re-point code was put in the join file: Run applies it.
			return errRelink
		}
		c.measure(ctx)
		var rep ControlReply
		if err := st.post(ctx, hc, PathControl, c.offers(*proc), &rep); err != nil {
			return err
		}
		if !announced {
			c.log().Info("machine linked", "name", rep.Name, "id", rep.ID)
			announced = true
		}
		c.follow(st, rep.Addrs)
		st.mu.Lock()
		base := "https://" + st.live.String()
		st.mu.Unlock()
		a := Assignment{ID: st.ID, Duties: rep.Duties, Vault: rep.Vault, Backups: rep.Backups, Base: base, Client: st.laneClient}
		changed := c.applyFolders(rep.Folders, &a)
		lanes.set(ctx, a)
		st.mu.Lock()
		left := st.cert.Leaf.NotAfter.Sub(c.now())
		st.mu.Unlock()
		if rep.Renew || left < RenewBefore {
			if err := c.renew(ctx, st, hc); err != nil {
				c.log().Warn("machine certificate renewal failed; trying again on the next heartbeat", "err", err)
			} else {
				c.log().Info("machine certificate renewed")
			}
		}
		if changed {
			continue
		} // acknowledge a folder change without waiting another heartbeat
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-t.C:
		}
	}
}

// follow keeps the addresses the app now gives out (a changed address for
// machines) in front of the state's list, the one that answered last
// behind them as a fallback, and saves them; the CA pin stays the same, so
// a new address must still present the pinned listener. Anything outside
// the listener's limits makes the machine keep what it has.
func (c *Config) follow(st *state, raw []string) {
	next, ok := followAddrs(raw, st.addrs, st.live)
	if !ok {
		return
	}
	prev, prevS := st.addrs, st.Addrs
	st.mu.Lock()
	st.addrs, st.Addrs = next, nil
	for _, a := range next {
		st.Addrs = append(st.Addrs, a.String())
	}
	st.mu.Unlock()
	b, _ := json.MarshalIndent(st, "", "  ")
	if err := writeFile(c.StateDir, "link.json", b); err != nil {
		st.mu.Lock()
		st.addrs, st.Addrs = prev, prevS
		st.mu.Unlock()
		c.log().Warn("machine: saving the app's new address failed", "err", err)
		return
	}
	c.log().Info("machine: the app's address changed", "addrs", strings.Join(st.Addrs, ","))
}

// followAddrs: the new list, or false when nothing changes or the reply is
// unusable (none, more than a join code holds, or not private).
func followAddrs(raw []string, cur []netip.AddrPort, live netip.AddrPort) ([]netip.AddrPort, bool) {
	if len(raw) == 0 || len(raw) > 8 {
		return nil, false
	}
	var next []netip.AddrPort
	for _, r := range raw {
		a, err := netip.ParseAddrPort(r)
		if err != nil || !Private(a) {
			return nil, false
		}
		if !slices.Contains(next, a) {
			next = append(next, a)
		}
	}
	if live.IsValid() && !slices.Contains(next, live) && len(next) < 8 {
		next = append(next, live)
	}
	if slices.Equal(next, cur) {
		return nil, false
	}
	return next, true
}

// laneClient is an HTTPS client with the machine's certificate for a lane;
// timeout 0 leaves transfers unbounded (the lanes bound their own calls).
func (st *state) laneClient(timeout time.Duration) *http.Client {
	hc := st.client(true)
	hc.Timeout = timeout
	if tr, ok := hc.Transport.(*http.Transport); ok {
		tr.ResponseHeaderTimeout = 30 * time.Minute
		tr.MaxIdleConnsPerHost = 4
	}
	return hc
}

// laneRunner keeps one Lanes run going for the current assignment.
type laneRunner struct {
	run    func(context.Context, Assignment)
	key    string
	cancel context.CancelFunc
	done   chan struct{}
}

func (l *laneRunner) set(ctx context.Context, a Assignment) {
	if l.run == nil || a.key() == l.key && l.cancel != nil {
		return
	}
	l.stop()
	l.key = a.key()
	if len(a.Duties) == 0 {
		return
	}
	lctx, cancel := context.WithCancel(context.WithoutCancel(ctx))
	done := make(chan struct{})
	l.cancel, l.done = cancel, done
	go func() {
		defer close(done)
		l.run(lctx, a)
	}()
}

// stop ends the current run and waits for it.
func (l *laneRunner) stop() {
	if l.cancel != nil {
		l.cancel()
		<-l.done
		l.cancel, l.done = nil, nil
	}
	l.key = ""
}

func (c *Config) renew(ctx context.Context, st *state, hc *http.Client) error {
	_, keyPEM, csr, err := NewKey()
	if err != nil {
		return err
	}
	var rep RenewReply
	if err := st.post(ctx, hc, PathRenew, RenewRequest{CSR: csr}, &rep); err != nil {
		return err
	}
	cert, err := tls.X509KeyPair([]byte(rep.Cert), keyPEM)
	if err != nil {
		return err
	}
	ca, err := os.ReadFile(filepath.Join(c.StateDir, "ca.pem"))
	if err != nil {
		return err
	}
	if err := saveState(c.StateDir, st, keyPEM, []byte(rep.Cert), ca); err != nil {
		return err
	}
	st.mu.Lock()
	st.cert = &cert
	st.mu.Unlock()
	// The old certificate is no longer accepted: new connections only.
	hc.CloseIdleConnections()
	return nil
}

func writeFile(dir, name string, b []byte) error {
	tmp := filepath.Join(dir, "."+name+".tmp")
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, filepath.Join(dir, name))
}

// saveState writes the key and certificate before link.json, so a
// half-written state never looks enrolled.
func saveState(dir string, st *state, keyPEM, certPEM, caPEM []byte) error {
	b, _ := json.MarshalIndent(st, "", "  ")
	for _, f := range []struct {
		name string
		b    []byte
	}{{"key.pem", keyPEM}, {"cert.pem", certPEM}, {"ca.pem", caPEM}, {"link.json", b}} {
		if err := writeFile(dir, f.name, f.b); err != nil {
			return err
		}
	}
	return nil
}

func loadState(dir string) (*state, error) {
	b, err := os.ReadFile(filepath.Join(dir, "link.json"))
	if errors.Is(err, os.ErrNotExist) {
		return nil, errNoState
	}
	if err != nil {
		return nil, err
	}
	st := &state{}
	if err := json.Unmarshal(b, st); err != nil {
		return nil, err
	}
	pin, err := hex.DecodeString(st.CA)
	if err != nil || len(pin) != 32 {
		return nil, errors.New("machine state: bad CA pin")
	}
	copy(st.pin[:], pin)
	for _, a := range st.Addrs {
		ap, err := netip.ParseAddrPort(a)
		if err != nil || !Private(ap) {
			return nil, errors.New("machine state: bad listener address")
		}
		st.addrs = append(st.addrs, ap)
	}
	cert, err := tls.LoadX509KeyPair(filepath.Join(dir, "cert.pem"), filepath.Join(dir, "key.pem"))
	if err != nil {
		return nil, err
	}
	st.cert = &cert
	return st, nil
}

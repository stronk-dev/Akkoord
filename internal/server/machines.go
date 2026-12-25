package server

// The machine link (DESIGN §9, TOPOLOGY §11): enrolled machines, whoever
// owns them (AGENTS.md rule 5), dial a separate private listener
// (-machines-listen) with mutual TLS. The app owns the machine CA.
// Enrollment needs a single-use AKM1 code from Beheer or `akkoord admin machine code`. A new machine has no duties;
// it reports what it can do on the control lane every few seconds.
//
//	GET  /api/admin/machines                 the registry and the listener
//	POST /api/admin/machines/codes {name, minutes}   a join code, shown once
//    PUT /api/admin/machines/{id}/folders {space,class,budget_mib,rev,remove?}
//	POST /api/admin/machines/{id}/revoke {rev}       closes its lanes at once
//
// On the machine listener (never the public one; machine.Path*):
//
//	POST /m/v1/enroll   {secret, csr, offers}   without a client certificate, as is /m/v1/reach (machinereach.go)
//	POST /m/v1/control  offers → duties, renew  heartbeat
//	POST /m/v1/renew    {csr} → cert            a new certificate, no restart

import (
	"context"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"net/netip"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/stronk-dev/akkoord/internal/machine"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/vaultlink"
	"github.com/stronk-dev/akkoord/internal/version"
)

// WithMachines opens the machine listener on these private addresses.
func WithMachines(addrs []netip.AddrPort) Option {
	return func(s *server) { s.machineAddrs = addrs }
}

type machineLink struct {
	s       *server
	ca      *machine.CA
	addrs   []netip.AddrPort // as bound (port 0 resolved)
	adv     advertised       // the address for machines (machineadvertise.go)
	err     string           // why the listener is not open
	servers []*http.Server
	limits  *attempts
	heard   reachLog // what `akkoord machine -check` announced (machinereach.go)

	clientTTL, renewBefore time.Duration

	mu     sync.Mutex
	cert   *tls.Certificate
	certIP string // the addresses cert names
	conns  map[net.Conn]string
	byID   map[string]map[net.Conn]bool
	hubs   map[string]*vaultlink.Hub // objects lanes by machine id
	stop   chan struct{}
	closed sync.Once
}

type connKey struct{}

var errMachineRefused = errors.New("machine refused")

// loadMachineCA returns the app's machine CA, made on first use.
func loadMachineCA(ctx context.Context, st *store.Store) (*machine.CA, error) {
	c, k, err := st.MachineCA(ctx, func() ([]byte, []byte, error) { return machine.NewCA(time.Now()) })
	if err != nil {
		return nil, err
	}
	return machine.LoadCA(c, k)
}

// MachineCode makes a single-use join code for a proposed machine name, for
// the addresses the running app listens on. The code is returned once and
// never stored or logged; the registry keeps its hash.
func MachineCode(ctx context.Context, st *store.Store, a store.Actor, name string, ttl time.Duration) (code, cleaned string, expires int64, err error) {
	if ttl <= 0 {
		ttl = machine.CodeTTL
	}
	if ttl > machine.MaxCodeTTL {
		return "", "", 0, errors.New("a join code lasts at most 24 hours")
	}
	addrs := st.MachineCodeAddrs(ctx)
	if len(addrs) == 0 {
		return "", "", 0, errMachinesOff
	}
	ca, err := loadMachineCA(ctx, st)
	if err != nil {
		return "", "", 0, err
	}
	j, err := machine.NewJoin(addrs, machine.Fingerprint(ca.Cert))
	if err != nil {
		return "", "", 0, err
	}
	cleaned, expires, err = st.CreateMachineCode(ctx, a, name, machine.SecretHash(j.Secret[:]), ttl)
	if err != nil {
		return "", "", 0, err
	}
	return j.String(), cleaned, expires, nil
}

// RepointCode is the AKP1 code for the addresses machines dial now (the
// address for machines when one is set, else the listener's own): machines
// enrolled with an earlier address take it after a restore onto another
// host (`akkoord machine repoint`). It holds no secret.
func RepointCode(ctx context.Context, st *store.Store) (string, error) {
	addrs := st.MachineCodeAddrs(ctx)
	if len(addrs) == 0 {
		return "", errMachinesOff
	}
	ca, err := loadMachineCA(ctx, st)
	if err != nil {
		return "", err
	}
	r, err := machine.NewRepoint(addrs, machine.Fingerprint(ca.Cert))
	if err != nil {
		return "", err
	}
	return r.String(), nil
}

// repointView: after the listener moved, the machines still dialling the
// old address and the code that brings them here (Beheer → Machines).
func (s *server) repointView(ctx context.Context) map[string]any {
	if s.machines == nil || len(s.machines.addrs) == 0 {
		return nil
	}
	mv, ok, err := s.st.MachinesMoved(ctx)
	if err != nil || !ok {
		return nil
	}
	code, err := RepointCode(ctx, s.st)
	if err != nil {
		return nil
	}
	waiting := []map[string]any{}
	for _, m := range mv.Waiting {
		waiting = append(waiting, map[string]any{"id": m.ID, "name": m.Name, "seen": m.Seen})
	}
	return map[string]any{"code": code, "from": mv.From, "at": mv.At, "waiting": waiting}
}

var errMachinesOff = errors.New("the machine listener is off: set -machines-listen (AKKOORD_MACHINES_LISTEN) to a private address")

func (s *server) startMachines() {
	l := &machineLink{s: s, limits: &attempts{}, clientTTL: machine.ClientTTL, renewBefore: machine.RenewBefore,
		conns: map[net.Conn]string{}, byID: map[string]map[net.Conn]bool{}, hubs: map[string]*vaultlink.Hub{}, stop: make(chan struct{})}
	if s.machineTimes != nil {
		l.clientTTL, l.renewBefore = s.machineTimes[0], s.machineTimes[1]
	}
	s.machines = l
	ctx := context.Background()
	ca, err := loadMachineCA(ctx, s.st)
	if err != nil {
		slog.Error("machine CA unavailable; the machine listener stays closed", "err", err)
		l.err = "ca"
		return
	}
	l.ca = ca
	// Checkpoint keys of processing machines: stable across restarts,
	// unknown to the machines.
	s.stems = newStemsBridge(sha256.Sum256(append([]byte("akkoord checkpoints\x00"), ca.Key.D.Bytes()...)))
	var lns []net.Listener
	for _, a := range s.machineAddrs {
		ln, err := net.Listen("tcp", a.String())
		if err != nil {
			slog.Error("machine listener", "addr", a.String(), "err", err)
			l.err = "listen"
			continue
		}
		bound, _ := netip.ParseAddrPort(ln.Addr().String())
		l.addrs = append(l.addrs, netip.AddrPortFrom(bound.Addr().Unmap(), bound.Port()))
		lns = append(lns, ln)
	}
	if err := s.st.SetMachinesListen(ctx, l.addrs); err != nil {
		slog.Error("machine listener: recording its addresses failed", "err", err)
	}
	l.loadAdvertise(ctx)
	if len(lns) == 0 {
		return
	}
	cfg := &tls.Config{
		MinVersion:             tls.VersionTLS13,
		ClientAuth:             tls.VerifyClientCertIfGiven,
		ClientCAs:              x509.NewCertPool(),
		GetCertificate:         l.listenerCert,
		Time:                   s.now,
		SessionTicketsDisabled: true,
		// Checked on every handshake: a revoked or replaced certificate
		// is refused here, also after a revocation from the CLI.
		VerifyConnection: func(cs tls.ConnectionState) error {
			if len(cs.PeerCertificates) == 0 {
				return nil // enrollment only
			}
			if _, err := s.st.LinkedMachine(context.Background(), machine.FingerprintHex(cs.PeerCertificates[0])); err != nil {
				return errMachineRefused
			}
			return nil
		},
	}
	cfg.ClientCAs.AddCert(ca.Cert)
	mux := http.NewServeMux()
	mux.HandleFunc(machine.PathEnroll, l.limits.limit(l.enroll))
	mux.HandleFunc(machine.PathReach, l.limits.limit(l.reach))
	// /herstel "Van een machine": only while a fresh server's page waits
	// for a machine, with the restore code's secret (machinepull.go).
	mux.HandleFunc(machine.PathRestoreHello, l.limits.limit(l.restoreHello))
	mux.HandleFunc(machine.PathRestoreNext, l.restoreNext)
	mux.HandleFunc(machine.PathRestoreObject, l.restoreObject)
	mux.HandleFunc(machine.PathControl, l.authed(l.control))
	mux.HandleFunc(machine.PathRenew, l.authed(l.renew))
	mux.HandleFunc(machine.PathJobs, l.authed(l.jobs))
	mux.HandleFunc(machine.PathObjects, l.authed(l.objects))
	guard := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Machines only: POST (the jobs lane also GET and PUT), no browser
		// Origin, never cookies.
		if !laneMethod(r) || r.Header.Get("Origin") != "" || r.Header.Get("Cookie") != "" {
			writeErr(w, http.StatusForbidden, "refused")
			return
		}
		mux.ServeHTTP(w, r)
	})
	for _, ln := range lns {
		srv := &http.Server{Handler: guard, TLSConfig: cfg, ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 60 * time.Second,
			// Handshake failures (a revoked machine, a port scan) are warnings.
			ErrorLog: slog.NewLogLogger(slog.Default().Handler(), slog.LevelWarn),
			ConnContext: func(ctx context.Context, c net.Conn) context.Context {
				return context.WithValue(ctx, connKey{}, c)
			},
			ConnState: func(c net.Conn, st http.ConnState) {
				if st == http.StateClosed || st == http.StateHijacked {
					l.untrack(c)
				}
			},
		}
		l.servers = append(l.servers, srv)
		go srv.ServeTLS(ln, "", "")
		slog.Info("machine listener", "addr", ln.Addr().String())
	}
	go l.sweep()
}

// listenerCert is the listener's server certificate, re-issued by the app
// a week before it runs out (machines trust the CA, not the leaf).
func (l *machineLink) listenerCert(*tls.ClientHelloInfo) (*tls.Certificate, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.s.now()
	names := l.certAddrs()
	key := fmt.Sprint(names)
	if l.cert == nil || l.certIP != key || l.cert.Leaf.NotAfter.Sub(now) < 7*24*time.Hour {
		c, err := l.ca.ListenerCert(names, now)
		if err != nil {
			return nil, err
		}
		l.cert, l.certIP = c, key
	}
	return l.cert, nil
}

func (l *machineLink) track(id string, r *http.Request) {
	c, ok := r.Context().Value(connKey{}).(net.Conn)
	if !ok {
		return
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if _, ok := l.conns[c]; ok {
		return
	}
	l.conns[c] = id
	if l.byID[id] == nil {
		l.byID[id] = map[net.Conn]bool{}
	}
	l.byID[id][c] = true
}

func (l *machineLink) untrack(c net.Conn) {
	l.mu.Lock()
	defer l.mu.Unlock()
	id, ok := l.conns[c]
	if !ok {
		return
	}
	delete(l.conns, c)
	delete(l.byID[id], c)
	if len(l.byID[id]) == 0 {
		delete(l.byID, id)
	}
}

// kick closes every open lane of a machine.
func (l *machineLink) kick(id string) {
	l.mu.Lock()
	var cs []net.Conn
	for c := range l.byID[id] {
		cs = append(cs, c)
	}
	l.mu.Unlock()
	for _, c := range cs {
		c.Close()
	}
}

// connected: machines with an open lane now.
func (l *machineLink) connected() map[string]bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	out := map[string]bool{}
	for id := range l.byID {
		out[id] = true
	}
	return out
}

// linked: machine id has an open lane now.
func (l *machineLink) linked(id string) bool {
	if l == nil {
		return false
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	_, ok := l.byID[id]
	return ok
}

// sweep closes the lanes of machines revoked elsewhere (the CLI) within a
// second.
func (l *machineLink) sweep() {
	t := time.NewTicker(time.Second)
	defer t.Stop()
	for {
		select {
		case <-l.stop:
			return
		case <-t.C:
		}
		var ids []string
		for id := range l.connected() {
			ids = append(ids, id)
		}
		if len(ids) == 0 {
			continue
		}
		for _, id := range l.s.st.MachineRevokedAmong(context.Background(), ids) {
			l.kick(id)
			l.s.release(id)
		}
	}
}

func (l *machineLink) close() {
	if l == nil {
		return
	}
	l.closed.Do(func() {
		close(l.stop)
		for _, srv := range l.servers {
			srv.Close()
		}
		l.mu.Lock()
		for id, h := range l.hubs {
			h.Close()
			delete(l.hubs, id)
		}
		l.mu.Unlock()
	})
}

func source(r *http.Request) netip.Addr {
	a, _ := netip.ParseAddrPort(r.RemoteAddr)
	return a.Addr().Unmap()
}

// authed: a machine with a current certificate, dialling from its source.
func (l *machineLink) authed(h func(http.ResponseWriter, *http.Request, store.Machine)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.TLS == nil || len(r.TLS.PeerCertificates) == 0 {
			writeErr(w, http.StatusForbidden, "refused")
			return
		}
		m, err := l.s.st.LinkedMachine(r.Context(), machine.FingerprintHex(r.TLS.PeerCertificates[0]))
		if err != nil || !store.AllowedSource(m.AllowFrom, source(r)) {
			if err == nil {
				slog.Warn("machine dialled from an unexpected source", "machine", m.Name, "id", m.ID)
			}
			w.Header().Set("Connection", "close")
			writeErr(w, http.StatusForbidden, "refused")
			return
		}
		l.track(m.ID, r)
		h(w, r, m)
	}
}

// enroll: a code's secret and a CSR → the machine's certificate. Any
// problem with the code is the same 403, so there is no oracle; failures
// count against the source's limit.
func (l *machineLink) enroll(w http.ResponseWriter, r *http.Request) {
	var in machine.EnrollRequest
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 256<<10)).Decode(&in) != nil || len(in.Secret) != 16 || len(in.CSR) == 0 {
		writeErr(w, http.StatusForbidden, "refused")
		return
	}
	offers := cleanOffers(in.Offers)
	var certPEM []byte
	m, err := l.s.st.EnrollMachine(r.Context(), store.Enrollment{
		Hash: machine.SecretHash(in.Secret), From: source(r), Version: in.Offers.Version, Offers: offers,
		Sign: func(id string) (string, int64, error) {
			cert, p, err := l.ca.SignClient(in.CSR, id, l.s.now(), l.clientTTL)
			if err != nil {
				return "", 0, errors.Join(store.ErrMachineRefused, err)
			}
			certPEM = p
			return machine.FingerprintHex(cert), cert.NotAfter.Unix(), nil
		},
	})
	if errors.Is(err, store.ErrMachineRefused) {
		writeErr(w, http.StatusForbidden, "refused")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	slog.Info("machine enrolled", "machine", m.Name, "id", m.ID)
	l.s.adminChanged()
	writeJSON(w, http.StatusOK, machine.EnrollReply{ID: m.ID, Name: m.Name, Cert: string(certPEM), CA: string(l.ca.CertPEM)})
}

func (l *machineLink) control(w http.ResponseWriter, r *http.Request, m store.Machine) {
	var in machine.Offers
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&in) != nil {
		writeErr(w, http.StatusBadRequest, "bad offers")
		return
	}
	fresh := l.s.now().Unix()-m.Seen > int64(machine.Stale/time.Second)
	if err := l.s.st.MachineContact(r.Context(), m.ID, mclip(in.Version, 40), cleanOffers(in)); err != nil {
		serverErr(w, err)
		return
	}
	folders, err := l.controlFolders(r, m.ID, in)
	if err != nil {
		serverErr(w, err)
		return
	}
	if fresh {
		l.s.adminChanged() // back in contact: open Beheer pages redraw
	}
	renew := time.Unix(m.CertNotAfter, 0).Sub(l.s.now()) < l.renewBefore
	duties, vault, backups := l.s.controlDuties(m.ID)
	writeJSON(w, http.StatusOK, machine.ControlReply{Folders: folders, ID: m.ID, Name: m.Name, Duties: duties, Vault: vault, Backups: backups, Renew: renew, Heartbeat: int(machine.Heartbeat / time.Second), Addrs: addrStrings(l.codeAddrs())})
}

func (l *machineLink) renew(w http.ResponseWriter, r *http.Request, m store.Machine) {
	var in machine.RenewRequest
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&in) != nil {
		writeErr(w, http.StatusBadRequest, "bad request")
		return
	}
	cert, p, err := l.ca.SignClient(in.CSR, m.ID, l.s.now(), l.clientTTL)
	if err != nil {
		writeErr(w, http.StatusBadRequest, "bad request")
		return
	}
	if err := l.s.st.RenewMachine(r.Context(), m.ID, m.Fingerprint, machine.FingerprintHex(cert), cert.NotAfter.Unix()); err != nil {
		writeErr(w, http.StatusForbidden, "refused")
		return
	}
	slog.Info("machine certificate renewed", "machine", m.Name, "id", m.ID, "until", cert.NotAfter.UTC().Format(time.DateOnly))
	writeJSON(w, http.StatusOK, machine.RenewReply{Cert: string(p)})
}

func mclip(s string, n int) string {
	s = strings.ToValidUTF8(s, "")
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	return string([]rune(s)[:n])
}

var offerKinds = append(append([]string{"parts"}, machine.AudioKinds...), machine.VideoKinds...)

// cleanOffers keeps a bounded, known subset of a machine's report.
func cleanOffers(o machine.Offers) []byte {
	out := machine.Offers{Version: mclip(o.Version, 40), OS: mclip(o.OS, 16), Arch: mclip(o.Arch, 16), CPUs: min(max(o.CPUs, 0), 4096),
		Protocols: map[string]int{}, Pools: []machine.Pool{}, Processing: machine.Processing{Kinds: []string{}, Checks: []machine.Check{}, Restricted: o.Processing.Restricted}}
	for k, v := range o.Protocols {
		if len(out.Protocols) < 8 {
			out.Protocols[mclip(k, 16)] = v
		}
	}
	for _, g := range o.Spaces[:min(len(o.Spaces), machine.MaxSpaces)] {
		if len(g.ID) != 32 || g.Total == 0 || g.Free > g.Total || g.StoreLimit < 0 || g.CatalogueLimit < 0 {
			continue
		}
		if _, err := hex.DecodeString(g.ID); err != nil {
			continue
		}
		g.Mount, g.FS = mclip(g.Mount, 180), mclip(g.FS, 32)
		out.Spaces = append(out.Spaces, g)
	}
	for _, p := range o.Pools[:min(len(o.Pools), 8)] {
		c := machine.Pool{Managed: p.Managed, ID: mclip(p.ID, 24), Path: mclip(p.Path, 200), Free: p.Free, Total: p.Total, OK: p.OK, Reason: mclip(p.Reason, 24), Classes: []string{}}
		for _, cl := range p.Classes[:min(len(p.Classes), 8)] {
			c.Classes = append(c.Classes, mclip(cl, 24))
		}
		out.Pools = append(out.Pools, c)
	}
	for _, k := range o.Processing.Kinds {
		if slices.Contains(offerKinds, k) && !slices.Contains(out.Processing.Kinds, k) {
			out.Processing.Kinds = append(out.Processing.Kinds, k)
		}
	}
	for _, c := range o.Processing.Checks[:min(len(o.Processing.Checks), 16)] {
		out.Processing.Checks = append(out.Processing.Checks, machine.Check{Name: mclip(c.Name, 24), OK: c.OK, Reason: mclip(c.Reason, 24)})
	}
	out.Ready = cleanReady(o.Ready)
	b, _ := json.Marshal(out)
	return b
}

var (
	readyNVIDIA = []string{"ok", "missing", "failed", "off"}
	readyVideo  = []string{"", "sessions", "video", "memory", "unknown"}
	readyParts  = []string{"", "video", "memory", "busy", "unknown"}
	readyVer    = regexp.MustCompile(`^[0-9][0-9.]{0,23}$`)
)

// cleanReady keeps a GPU host's readiness to known words and bounded
// numbers; anything else is dropped, not shown.
func cleanReady(r *machine.Ready) *machine.Ready {
	if r == nil || !slices.Contains(readyNVIDIA, r.NVIDIA) {
		return nil
	}
	out := &machine.Ready{At: max(r.At, 0), NVIDIA: r.NVIDIA, NVENCLimit: min(max(r.NVENCLimit, 0), 64), GPUs: []machine.ReadyGPU{}}
	if readyVer.MatchString(r.Driver) {
		out.Driver = r.Driver
	}
	if readyVer.MatchString(r.CUDA) {
		out.CUDA = r.CUDA
	}
	pct := func(n int) int { return min(max(n, 0), 100) }
	for _, g := range r.GPUs[:min(len(r.GPUs), 32)] {
		if g.Index < 0 || g.Index > 255 || !slices.Contains(readyVideo, g.Video) || !slices.Contains(readyParts, g.Parts) {
			continue
		}
		out.GPUs = append(out.GPUs, machine.ReadyGPU{Index: g.Index, Name: mclip(g.Name, 64), Busy: pct(g.Busy), Encode: pct(g.Encode), Decode: pct(g.Decode),
			Free: min(max(g.Free, 0), 1<<20), NVENCUsed: min(max(g.NVENCUsed, -1), 1<<16), Video: g.Video, Parts: g.Parts})
	}
	if p := r.Parts; p != nil {
		out.Parts = &machine.ReadyParts{Script: p.Script, Python: p.Python, Models: []machine.ReadyModel{}}
		for _, m := range p.Models[:min(len(p.Models), 8)] {
			out.Parts.Models = append(out.Parts.Models, machine.ReadyModel{Name: mclip(m.Name, 64), OK: m.OK})
		}
	}
	return out
}

// ---------- Beheer ----------

type machineView struct {
	store.Machine
	Folders   []store.MachineFolder `json:"folders,omitempty"`
	Status    string                `json:"status"` // connected · unreachable · expiring · expired · revoked
	Connected bool                  `json:"connected"`
	Duties    []string              `json:"duties"`
}

func (s *server) machineStatus(m store.Machine, open bool) string {
	now := s.now().Unix()
	switch {
	case m.Transport == "builtin":
		return "connected"
	case m.State == "revoked":
		return "revoked"
	case m.CertNotAfter <= now:
		return "expired"
	case now-m.Seen > int64(machine.Stale/time.Second) && !open:
		return "unreachable"
	case m.CertNotAfter-now < 7*86400:
		return "expiring"
	}
	return "connected"
}

func (s *server) adminMachines(w http.ResponseWriter, r *http.Request) {
	ms, err := s.st.Machines(r.Context())
	if err != nil {
		serverErr(w, err)
		return
	}
	open := map[string]bool{}
	listen := []string{}
	state := "off"
	if l := s.machines; l != nil {
		open = l.connected()
		listen = l.listenView()
		state = "on"
		if l.err != "" && len(l.addrs) == 0 {
			state = "failed"
		}
	}
	out := make([]machineView, 0, len(ms))
	duties := s.duties()
	for _, m := range ms {
		ds := duties[m.ID]
		if ds == nil {
			ds = []string{}
		}
		v := machineView{Machine: m, Status: s.machineStatus(m, open[m.ID]), Connected: open[m.ID], Duties: ds}
		if m.Transport == "builtin" {
			// Deze server first, always connected, in the same shape.
			v.Connected, v.Version, v.Seen = true, appVersion(), s.now().Unix()
			out = append([]machineView{v}, out...)
			continue
		}
		v.Folders, err = s.st.MachineFolders(r.Context(), m.ID)
		if err != nil {
			serverErr(w, err)
			return
		}
		out = append(out, v)
	}
	// What this server can take: whether recordings may live on a machine.
	storage := s.vault != nil && s.vault.storage != nil
	writeJSON(w, http.StatusOK, map[string]any{"listener": state, "listen": listen, "bound": s.machines.boundView(), "advertise": s.machines.advertiseView(),
		"machines": out, "storage": storage, "catalogue": s.catalogueWhere(r.Context())})
}

func (s *server) adminMachineCode(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Name    string `json:"name"`
		Minutes int    `json:"minutes"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	if s.machines == nil || len(s.machines.addrs) == 0 {
		writeJSON(w, http.StatusConflict, map[string]any{"error": errMachinesOff.Error(), "off": true})
		return
	}
	code, name, exp, err := MachineCode(r.Context(), s.st, s.actor(r), in.Name, time.Duration(in.Minutes)*time.Minute)
	switch {
	case errors.Is(err, store.ErrMachineName):
		writeErr(w, http.StatusBadRequest, err.Error())
	case errors.Is(err, store.ErrMachineTaken):
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "taken": true})
	case err != nil && strings.Contains(err.Error(), "at most"):
		writeErr(w, http.StatusBadRequest, err.Error())
	case err != nil:
		serverErr(w, err)
	default:
		s.adminChanged()
		// The default Docker bridge reaches a private IPv4 address only: a
		// listener on loopback or IPv6 alone (a tailnet) needs the host's
		// network in the docker run line (machinereach.go).
		loopback, hostNet := true, true
		for _, a := range s.machines.codeAddrs() {
			loopback = loopback && a.Addr().IsLoopback()
			hostNet = hostNet && (a.Addr().IsLoopback() || a.Addr().Is6())
		}
		img := machineInstall(version.Version)
		writeJSON(w, http.StatusOK, map[string]any{"code": code, "name": name, "expires": exp,
			"image": img.Image, "image_cuda": img.CUDA, "image_parts": img.Parts, "binary": img.Binary, "loopback": loopback, "host_network": hostNet, "check": codeCheck(code)})
	}
}

// machineImage is where a machine of this release comes from, for the
// docker run and download lines in Machine toevoegen (deploy/machine/README.md).
// A release build names its own tag; any other build the newest release.
const machineImage = "ghcr.io/stronk-dev/akkoord-machine"

var releaseTag = regexp.MustCompile(`^v[0-9]{4}\.[0-9]{2}\.[0-9]{2}(\.[0-9]{1,5})?$`)

// Parts is the CUDA machine with the Partijen runtime (no models).
type machineFrom struct{ Image, CUDA, Parts, Binary string }

func machineInstall(v string) machineFrom {
	if releaseTag.MatchString(v) {
		return machineFrom{machineImage + ":" + v, machineImage + ":" + v + "-cuda", machineImage + ":" + v + "-parts", version.Source + "/releases/download/" + v + "/akkoord-linux-amd64"}
	}
	return machineFrom{machineImage + ":latest", machineImage + ":cuda", machineImage + ":parts", version.Source + "/releases/latest/download/akkoord-linux-amd64"}
}

func (s *server) adminRevokeMachine(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Rev int64 `json:"rev"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	if in.Rev == 0 {
		in.Rev = -1
	}
	m, err := s.st.RevokeMachine(r.Context(), s.actor(r), r.PathValue("id"), in.Rev)
	if err != nil {
		adminErr(w, err)
		return
	}
	if s.machines != nil {
		s.machines.kick(m.ID)
	}
	s.release(m.ID)
	slog.Info("machine revoked", "machine", m.Name, "id", m.ID)
	s.adminChanged()
	w.WriteHeader(http.StatusNoContent)
}

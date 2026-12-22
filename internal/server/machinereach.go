package server

// Reaching the machine listener from another network (P0-54, DESIGN §9
// *Machines*, deploy/machine/README.md "On another network"). The listener
// keeps to loopback, private and link-local addresses (AGENTS rule 5).
// Machine toevoegen tests it from both ends before a code is used:
//
//	GET  /api/admin/machines/reach          each address a code carries: its kind, its interface, whether it answers here
//	GET  /api/admin/machine-checks/{check}  a code by its check id: name, still open, the last -check heard
//	POST /m/v1/reach {secret}               `akkoord machine -check` announces itself (listener; enrolls nothing)
//
// What a check sent is kept in memory only, for the code's lifetime: when,
// from which address and on which listener address. Never the code.

import (
	"encoding/json"
	"net"
	"net/http"
	"net/netip"
	"slices"
	"sync"
	"time"

	"github.com/stronk-dev/akkoord/internal/machine"
)

// reachHeard is the last -check for one code.
type reachHeard struct {
	At   int64  `json:"at"`
	From string `json:"from"`
	Via  string `json:"via"`
}

type reachLog struct {
	mu    sync.Mutex
	heard map[string]reachHeard // by the code's secret hash
}

func (g *reachLog) put(hash string, h reachHeard) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.heard == nil {
		g.heard = map[string]reachHeard{}
	}
	// Codes last a day at most: drop what is older.
	for k, v := range g.heard {
		if h.At-v.At > int64(machine.MaxCodeTTL/time.Second) {
			delete(g.heard, k)
		}
	}
	g.heard[hash] = h
}

func (g *reachLog) get(hash string) (reachHeard, bool) {
	g.mu.Lock()
	defer g.mu.Unlock()
	h, ok := g.heard[hash]
	return h, ok
}

// reach answers `akkoord machine -check`: 200 with the name while the code
// can still enroll, 403 otherwise. The code stays unused.
func (l *machineLink) reach(w http.ResponseWriter, r *http.Request) {
	var in machine.ReachRequest
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&in) != nil || len(in.Secret) != 16 {
		writeErr(w, http.StatusForbidden, "refused")
		return
	}
	hash := machine.SecretHash(in.Secret)
	name, open, ok, err := l.s.st.MachineCodeState(r.Context(), hash)
	if err != nil {
		serverErr(w, err)
		return
	}
	if !ok || !open {
		writeErr(w, http.StatusForbidden, "refused")
		return
	}
	via := ""
	if c, ok := r.Context().Value(connKey{}).(net.Conn); ok {
		if a, err := netip.ParseAddrPort(c.LocalAddr().String()); err == nil {
			via = netip.AddrPortFrom(a.Addr().Unmap(), a.Port()).String()
		}
	}
	l.heard.put(hash, reachHeard{At: l.s.now().Unix(), From: source(r).String(), Via: via})
	l.s.adminChanged()
	writeJSON(w, http.StatusOK, machine.ReachReply{Name: name})
}

// listenAddr is one listener address as the app sees it.
type listenAddr struct {
	Addr  string `json:"addr"`
	Kind  string `json:"kind"`  // machine.Kind*
	Iface string `json:"iface"` // the interface holding it, "" when unknown
	OK    bool   `json:"ok"`    // the listener answers here with this app's certificate
	Why   string `json:"why,omitempty"`
	// Advertised: the address for machines (machineadvertise.go), not one
	// the listener binds; from inside a container it may not answer here
	// while a machine on the host's network reaches it.
	Advertised bool `json:"advertised,omitempty"`
}

// adminMachinesReach dials each listener address from the app itself: the
// listener answers there with its own certificate. Whether a machine on
// another network reaches it is what `akkoord machine -check` tells.
func (s *server) adminMachinesReach(w http.ResponseWriter, r *http.Request) {
	l := s.machines
	state := "off"
	if l != nil {
		state = "on"
		if l.err != "" && len(l.addrs) == 0 {
			state = "failed"
		}
	}
	out := []listenAddr{}
	if l != nil && l.ca != nil {
		pin := machine.Fingerprint(l.ca.Cert)
		addrs := l.codeAddrs()
		adv := !slices.Equal(addrs, l.addrs)
		res := make([]listenAddr, len(addrs))
		var wg sync.WaitGroup
		for i, a := range addrs {
			wg.Add(1)
			go func() {
				defer wg.Done()
				iface := machine.Interface(a.Addr())
				d := machine.Dial(r.Context(), a, pin, nil, 2*time.Second, s.now)
				res[i] = listenAddr{Addr: a.String(), Kind: machine.Kind(a.Addr(), iface), Iface: iface, OK: d.OK, Why: d.Why, Advertised: adv}
			}()
		}
		wg.Wait()
		out = res
	}
	writeJSON(w, http.StatusOK, map[string]any{"listener": state, "addrs": out, "bound": l.boundView(), "advertise": l.advertiseView()})
}

// adminMachineCodeCheck is a code by its check id (its secret's hash, from
// POST /api/admin/machines/codes): whether it can still enroll and the last
// -check heard for it.
func (s *server) adminMachineCodeCheck(w http.ResponseWriter, r *http.Request) {
	hash := r.PathValue("check")
	if len(hash) != 64 {
		writeErr(w, http.StatusNotFound, "no such code")
		return
	}
	name, open, ok, err := s.st.MachineCodeState(r.Context(), hash)
	if err != nil {
		serverErr(w, err)
		return
	}
	if !ok {
		writeErr(w, http.StatusNotFound, "no such code")
		return
	}
	out := map[string]any{"name": name, "open": open, "heard": nil}
	if s.machines != nil {
		if h, ok := s.machines.heard.get(hash); ok {
			out["heard"] = h
		}
	}
	writeJSON(w, http.StatusOK, out)
}

// codeCheck is the check id of a code just made.
func codeCheck(code string) string {
	j, err := machine.ParseJoin(code)
	if err != nil {
		return ""
	}
	return machine.SecretHash(j.Secret[:])
}

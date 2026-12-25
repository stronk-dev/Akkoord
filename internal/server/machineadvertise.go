package server

// The address for machines (DESIGN §9 *Machines*, deploy/machine/README.md
// "Docker"). An app in a Docker container binds the machine listener on its
// container address; a machine on another host reaches it through a port
// the operator publishes on a private host address. That address is what
// the join code and the listener certificate must carry. It is set in
// Beheer → Machines or fixed with -machines-advertise (which wins), within
// the listener's own limits (AGENTS rule 5): loopback, private or
// link-local, never public, never Tailscale's shared IPv4 range.
//
//	PUT /api/admin/machines/advertise {addrs}   "ip[:port], …"; "" clears; 409 when the flag fixed it
//
// It changes what new codes carry. Linked machines keep dialling the
// addresses from their own code; the certificate names every address in
// force, the listener's own included.

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/netip"
	"os"
	"slices"
	"sync"

	"github.com/stronk-dev/akkoord/internal/machine"
)

// WithMachineAdvertise fixes the address for machines (-machines-advertise).
// A port 0 takes the listener's first port.
func WithMachineAdvertise(addrs []netip.AddrPort) Option {
	return func(s *server) { s.machineAdv = addrs }
}

type advertised struct {
	mu    sync.Mutex
	addrs []netip.AddrPort
	fixed bool
}

func (a *advertised) get() ([]netip.AddrPort, bool) {
	a.mu.Lock()
	defer a.mu.Unlock()
	return slices.Clone(a.addrs), a.fixed
}

func (a *advertised) set(addrs []netip.AddrPort, fixed bool) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.addrs, a.fixed = addrs, fixed
}

// loadAdvertise runs once the listener is bound: the flag, else Beheer's.
func (l *machineLink) loadAdvertise(ctx context.Context) {
	fixed := slices.Clone(l.s.machineAdv)
	if len(l.addrs) > 0 {
		for i, a := range fixed {
			if a.Port() == 0 {
				fixed[i] = netip.AddrPortFrom(a.Addr(), l.addrs[0].Port())
			}
		}
	}
	if err := l.s.st.SetMachinesAdvertiseFixed(ctx, fixed); err != nil {
		slog.Error("machine listener: recording its advertised address failed", "err", err)
	}
	if len(fixed) > 0 {
		l.adv.set(fixed, true)
		return
	}
	addrs, _ := l.s.st.MachinesAdvertise(ctx)
	l.adv.set(addrs, false)
}

// codeAddrs: what a join code carries now.
func (l *machineLink) codeAddrs() []netip.AddrPort {
	if l == nil || len(l.addrs) == 0 {
		return nil
	}
	if a, _ := l.adv.get(); len(a) > 0 {
		return a
	}
	return l.addrs
}

// certAddrs: the listener's own addresses and the advertised ones.
func (l *machineLink) certAddrs() []netip.AddrPort {
	out := slices.Clone(l.addrs)
	a, _ := l.adv.get()
	for _, x := range a {
		if !slices.ContainsFunc(out, func(y netip.AddrPort) bool { return y.Addr() == x.Addr() }) {
			out = append(out, x)
		}
	}
	return out
}

func addrStrings(addrs []netip.AddrPort) []string {
	out := []string{}
	for _, a := range addrs {
		out = append(out, a.String())
	}
	return out
}

// listenView: the addresses machines dial (what a code carries).
func (l *machineLink) listenView() []string { return addrStrings(l.codeAddrs()) }

// boundView: where the listener binds.
func (l *machineLink) boundView() []string {
	if l == nil {
		return []string{}
	}
	return addrStrings(l.addrs)
}

// inContainer: the app runs in a Docker or Podman container, where the
// listener's address is the container's own (Beheer then explains the
// address for machines).
var inContainer = sync.OnceValue(func() bool {
	for _, f := range []string{"/.dockerenv", "/run/.containerenv"} {
		if _, err := os.Stat(f); err == nil {
			return true
		}
	}
	return false
})

func (l *machineLink) advertiseView() map[string]any {
	if l == nil {
		return map[string]any{"addrs": []string{}, "fixed": false, "container": inContainer()}
	}
	a, fixed := l.adv.get()
	return map[string]any{"addrs": addrStrings(a), "fixed": fixed, "container": inContainer()}
}

func (s *server) adminMachineAdvertise(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Addrs string `json:"addrs"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	l := s.machines
	if l == nil || len(l.addrs) == 0 {
		writeJSON(w, http.StatusConflict, map[string]any{"error": errMachinesOff.Error(), "off": true})
		return
	}
	if _, fixed := l.adv.get(); fixed {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "the address for machines is fixed with -machines-advertise", "fixed": true})
		return
	}
	addrs, err := machine.ParseAdvertise(in.Addrs, l.addrs[0].Port())
	if err != nil {
		// code public: Beheer says why in plain words (anyone on the
		// internet could reach it); invalid: not an address at all.
		code := "invalid"
		if errors.Is(err, machine.ErrPublic) {
			code = "public"
		}
		writeProblem(w, http.StatusBadRequest, code, err.Error())
		return
	}
	if err := s.st.SetMachinesAdvertise(r.Context(), s.actor(r), addrs); err != nil {
		serverErr(w, err)
		return
	}
	l.adv.set(addrs, false)
	s.adminChanged()
	writeJSON(w, http.StatusOK, map[string]any{"listen": l.listenView(), "bound": l.boundView(), "advertise": l.advertiseView()})
}

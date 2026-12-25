package server

import (
	"errors"
	"net/http"
	"net/netip"
	"strings"
	"sync"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func linkError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, 404, "link or request unavailable")
	case errors.Is(err, store.ErrBusy):
		writeErr(w, 429, "too many requests")
	default:
		serverErr(w, err)
	}
}

func (s *server) claim(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Ticket string
		Cancel bool
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.Ticket == "" {
		writeErr(w, 400, "missing ticket")
		return
	}
	if req.Cancel {
		if err := s.st.Cancel(r.Context(), req.Ticket); err != nil {
			serverErr(w, err)
			return
		}
		w.WriteHeader(204)
		return
	}
	acct := s.signedInAccount(r)
	if ws := s.st.TicketBand(r.Context(), req.Ticket); ws != 0 && !s.growthOpen(w, r, ws, true) {
		return
	}
	tok, id, err := s.st.Claim(r.Context(), req.Ticket, acct)
	if errors.Is(err, store.ErrWaiting) {
		w.WriteHeader(202)
		return
	}
	if errors.Is(err, store.ErrAlreadyMember) {
		writeErr(w, http.StatusConflict, "already a member")
		return
	}
	if err != nil {
		linkError(w, err)
		return
	}
	if tok == "" {
		s.joinedBand(w, r, acct, id)
		return
	}
	s.signedIn(w, r, tok)
}

func (s *server) requests(w http.ResponseWriter, r *http.Request) {
	if member(r).Tier != store.TierLid { // letting people in is a lid's job (tiers.go)
		writeJSON(w, 200, []store.Request{})
		return
	}
	v, err := s.st.Requests(r.Context(), member(r))
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, 200, v)
}

func (s *server) decide(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct{ Approve *bool }
	if !readJSON(w, r, &req) {
		return
	}
	if req.Approve == nil {
		writeErr(w, 400, "missing decision")
		return
	}
	if err := s.st.Decide(r.Context(), member(r), id, *req.Approve); err != nil {
		linkError(w, err)
		return
	}
	s.requestsChanged(r) // a refusal says nothing else; a newcomer let in also pings members when they arrive
	w.WriteHeader(204)
}

// requestsChanged: a request was decided or a link withdrawn, so the other
// lids' open Leden pages refetch their lists now (W39: R1 must not tap Toelaten
// on a request a bandmate already refused). A bare ping: no id, no name;
// liveFor keeps it to the players, and GET /api/requests decides what each sees.
func (s *server) requestsChanged(r *http.Request) {
	s.hub.publish(member(r).Workspace.ID, liveEvent{Type: "changed", Topic: "requests", Client: clientID(r)})
}

func (s *server) links(w http.ResponseWriter, r *http.Request) {
	v, err := s.st.Links(r.Context(), member(r))
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, 200, v)
}

func (s *server) revoke(w http.ResponseWriter, r *http.Request) {
	if err := s.st.Revoke(r.Context(), member(r), r.PathValue("ref")); err != nil {
		linkError(w, err)
		return
	}
	s.requestsChanged(r)
	w.WriteHeader(204)
}

// Reserve a failed attempt before lookup to also bound parallel requests.
// Successful lookups and pending approval polls return the reservation.
// The global cap bounds the map, which is discarded every minute.
const perIP, global = 15, 300

type attempts struct {
	mu     sync.Mutex
	proxy  netip.Addr
	minute int64
	total  int
	byIP   map[netip.Addr]int
}

func (a *attempts) client(r *http.Request) netip.Addr {
	peer, _ := netip.ParseAddrPort(r.RemoteAddr)
	ip := peer.Addr().Unmap()
	if a.proxy.IsValid() && ip == a.proxy {
		if real, err := netip.ParseAddr(r.Header.Get("X-Real-IP")); err == nil {
			ip = real.Unmap()
		}
	}
	if ip.Is6() {
		ip = netip.PrefixFrom(ip, 64).Masked().Addr()
	}
	return ip
}

type linkResponse struct {
	http.ResponseWriter
	failed bool
}

func (w *linkResponse) WriteHeader(code int) {
	w.failed = code >= 400
	w.ResponseWriter.WriteHeader(code)
}

func (a *attempts) limit(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ip := a.client(r)
		a.mu.Lock()
		minute := time.Now().Unix() / 60
		if a.minute != minute {
			a.minute = minute
			a.byIP = make(map[netip.Addr]int)
			a.total = 0
		}
		if a.total >= global || a.byIP[ip] >= perIP {
			a.mu.Unlock()
			if !strings.HasPrefix(r.URL.Path, "/api/") { // a person on a link page gets the busy page (W92)
				busyPage(w, r, secondsLeft(time.Now()))
				return
			}
			w.Header().Set("Retry-After", "60")
			writeErr(w, 429, "try again later")
			return
		}
		a.total++
		a.byIP[ip]++
		a.mu.Unlock()
		res := &linkResponse{ResponseWriter: w}
		next(res, r)
		if !res.failed {
			a.mu.Lock()
			if a.minute == minute {
				a.total--
				a.byIP[ip]--
				if a.byIP[ip] == 0 {
					delete(a.byIP, ip)
				}
			}
			a.mu.Unlock()
		}
	}
}

// every is limit for calls that cost something even when they succeed
// (opening a pairing request): each one counts against the minute's budget.
func (a *attempts) every(next http.HandlerFunc) http.HandlerFunc {
	return a.limit(func(w http.ResponseWriter, r *http.Request) {
		next(w, r)
		if lr, ok := w.(*linkResponse); ok {
			lr.failed = true
		}
	})
}

// personalJoins lists who a personal invite let in while the lids may still
// refuse them (DESIGN §6.1, Band → Leden → Wacht op jullie).
//
//	GET  /api/personal-joins
//	POST /api/personal-joins/{id}/refuse   Toch weigeren (within 24 hours)
func (s *server) personalJoins(w http.ResponseWriter, r *http.Request) {
	v, err := s.st.PersonalJoins(r.Context(), member(r))
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

func (s *server) refusePersonal(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	err := s.st.RefusePersonal(r.Context(), member(r), id)
	if errors.Is(err, store.ErrRefuseClosed) || errors.Is(err, store.ErrNotFound) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "refusing is no longer possible", "closed": true})
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	s.hub.disconnect(id)
	s.sweepPleinen(clientID(r))
	// The refused newcomer is out: the other lids' Net binnen and member list follow.
	s.hub.publish(member(r).Workspace.ID, liveEvent{Type: "changed", Topic: "members", Client: clientID(r)})
	s.requestsChanged(r)
	w.WriteHeader(http.StatusNoContent)
}

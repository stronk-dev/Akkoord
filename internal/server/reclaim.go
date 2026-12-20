package server

import (
	"errors"
	"net/http"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Lid terugkoppelen (DESIGN §6.3, store/reclaim.go).
//
//	GET  /api/reclaims                     lid: the band's reclaims (open, then the audit trail)
//	POST /api/members/{id}/reclaim         lid: start (answers with the code in a one-lid band)
//	POST /api/reclaims/{id}/approve        another lid: approve (the completing approval gets the code)
//	POST /api/reclaims/{id}/code           an approving lid: a new code (the old one stops working)
//	POST /api/reclaims/{id}/cancel         the old account, a lid of the band, or a lid of the old account's other bands
//	POST /api/reclaim/redeem {code}        public (or signed in): the person's new device; answers a ticket
//	POST /api/reclaim/status {ticket}      public: the waiting device
//	POST /api/reclaim/claim  {ticket}      public: after the move, the session (once)

func (s *server) reclaimRoutes(mux *http.ServeMux, limits *attempts) {
	mux.Handle("GET /api/reclaims", s.auth(s.listReclaims))
	mux.Handle("POST /api/members/{id}/reclaim", s.auth(s.startReclaim))
	mux.Handle("POST /api/reclaims/{id}/approve", s.auth(s.approveReclaim))
	mux.Handle("POST /api/reclaims/{id}/code", s.auth(s.reclaimCode))
	mux.Handle("POST /api/reclaims/{id}/cancel", s.auth(s.cancelReclaim))
	mux.HandleFunc("POST /api/reclaim/redeem", limits.limit(s.redeemReclaim))
	mux.HandleFunc("POST /api/reclaim/status", limits.limit(s.reclaimStatus))
	mux.HandleFunc("POST /api/reclaim/claim", limits.limit(s.claimReclaim))
}

// sweepReclaims settles due reclaims now and then, so a move happens even
// when nobody looks (it also happens on every status poll and Leden load).
func (s *server) sweepReclaims() {
	t := time.NewTicker(time.Minute)
	defer t.Stop()
	for {
		select {
		case <-s.streams.closing:
			return
		case <-t.C:
			ns, _ := s.st.SettleReclaims(contextBG())
			s.reclaimPings(ns, true)
			s.settleRecoveries(contextBG())
			s.gigEve(contextBG(), time.Now())
		}
	}
}

func (s *server) settleReclaims(r *http.Request) {
	ns, _ := s.st.SettleReclaims(r.Context())
	s.reclaimPings(ns, true)
}

// reclaimPings tells everyone a reclaim concerns that it changed. ended: a
// finished move also re-authenticates the old account's open pages.
func (s *server) reclaimPings(ns []store.ReclaimNotice, ended bool) {
	for _, n := range ns {
		ev := liveEvent{Type: "changed", Topic: "security"}
		for _, a := range append([]int64{n.Old, n.New}, n.Peers...) {
			if a != 0 {
				s.hub.publishAccount(a, ev)
			}
		}
		s.hub.publish(n.Band, liveEvent{Type: "changed", Topic: "members"})
		if ended {
			if n.Old != 0 {
				s.hub.publishAccount(n.Old, liveEvent{Type: "changed", Topic: "bands"})
				s.hub.disconnect(n.Member) // the old account's pages of that band
			}
			if n.New != 0 {
				s.hub.publishAccount(n.New, liveEvent{Type: "changed", Topic: "bands"})
			}
		}
	}
}

func reclaimErr(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, store.ErrForbidden):
		writeErr(w, http.StatusForbidden, "not allowed")
	case errors.Is(err, store.ErrPending):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "already open or decided", "pending": true})
	case errors.Is(err, store.ErrAlreadyMember):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "already a member", "member": true})
	case errors.Is(err, store.ErrSelf):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "still signed in as that account", "self": true})
	default:
		linkError(w, err)
	}
}

func (s *server) listReclaims(w http.ResponseWriter, r *http.Request) {
	v, err := s.st.Reclaims(r.Context(), member(r))
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, 200, v)
}

func (s *server) startReclaim(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	info, err := s.st.StartReclaim(r.Context(), member(r), id)
	if err != nil {
		reclaimErr(w, err)
		return
	}
	s.pingBandLids(r, member(r).Workspace.ID)
	s.pingReclaimLids(r, info.ID)
	writeJSON(w, 200, info)
}

// pingReclaimLids: the band's lids' security notices changed.
func (s *server) pingReclaimLids(r *http.Request, id int64) {
	ms, err := s.st.Members(r.Context(), member(r).Workspace.ID)
	if err != nil {
		return
	}
	var ids []int64
	for _, m := range ms {
		if tierMay(m.Tier, ruleBeheer) {
			ids = append(ids, m.ID)
		}
	}
	s.hub.publishMembers(ids, liveEvent{Type: "changed", Topic: "security"})
}

func (s *server) approveReclaim(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	info, err := s.st.ApproveReclaim(r.Context(), member(r), id)
	if err != nil {
		reclaimErr(w, err)
		return
	}
	if info.State == "waiting" { // asked by the person: the wait started with this approval
		s.reclaimPings([]store.ReclaimNotice{s.st.ReclaimNoticeOf(r.Context(), id)}, false)
	}
	s.pingReclaimLids(r, id)
	writeJSON(w, 200, info)
}

func (s *server) reclaimCode(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	info, err := s.st.ReclaimCode(r.Context(), member(r), id)
	if err != nil {
		reclaimErr(w, err)
		return
	}
	writeJSON(w, 200, info)
}

func (s *server) cancelReclaim(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	n, err := s.st.CancelReclaim(r.Context(), member(r).Account, id)
	if err != nil {
		reclaimErr(w, err)
		return
	}
	s.reclaimPings([]store.ReclaimNotice{n}, false)
	w.WriteHeader(204)
}

func (s *server) redeemReclaim(w http.ResponseWriter, r *http.Request) {
	var req struct{ Code string }
	r.Body = http.MaxBytesReader(w, r.Body, 1024)
	if !readJSON(w, r, &req) {
		return
	}
	if s.st.IsRecoverCode(r.Context(), req.Code) { // the same field takes an admin's return code
		s.redeemRecovery(w, r, req.Code)
		return
	}
	ticket, info, n, err := s.st.RedeemReclaim(r.Context(), req.Code, s.signedInAccount(r))
	if err != nil {
		reclaimErr(w, err)
		return
	}
	s.reclaimPings([]store.ReclaimNotice{n}, false)
	writeJSON(w, 200, map[string]any{"ticket": ticket, "reclaim": info})
}

func (s *server) reclaimStatus(w http.ResponseWriter, r *http.Request) {
	var req struct{ Ticket string }
	if !readJSON(w, r, &req) {
		return
	}
	info, n, err := s.st.ReclaimStatus(r.Context(), req.Ticket)
	if err != nil {
		linkError(w, err)
		return
	}
	if n.ID != 0 {
		s.reclaimPings([]store.ReclaimNotice{n}, true)
	}
	writeJSON(w, 200, info)
}

func (s *server) claimReclaim(w http.ResponseWriter, r *http.Request) {
	var req struct{ Ticket string }
	if !readJSON(w, r, &req) {
		return
	}
	old := ""
	if c, err := r.Cookie(sessionCookie); err == nil {
		old = c.Value
	}
	tok, err := s.st.ClaimReclaim(r.Context(), req.Ticket, old)
	if err != nil {
		linkError(w, err)
		return
	}
	s.signedIn(w, r, tok)
}

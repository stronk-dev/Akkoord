package server

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Moment cards (DESIGN §10.13, UX §4z, docs/SOCIAL.md §8.5,
// Decision 4). The rules and what is stored are store/moments.go; this file
// holds the routes and the trust gates (invalMay) the cards' actions need.
// In-app only: nothing here records a notice or sends a push.
//
//	GET  /api/momenten                       {on, card}: the one card for me in this band now (lid and invaller)
//	POST /api/momenten/done {kind, subject, how}   act | dismiss | mute (Niet nu: the kind for 30 days)
//	GET  /api/me/momenten                    {on}: the switch "Tips op het juiste moment"
//	PUT  /api/me/momenten   {on}

func (s *server) momentRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/momenten/checks/{id}", s.auth(s.prepChecks))
	mux.Handle("POST /api/momenten/checks/{id}", s.auth(s.prepChecks))
	mux.Handle("GET /api/catchup", s.auth(s.catchup))
	mux.Handle("POST /api/catchup", s.auth(s.catchup))
	mux.Handle("GET /api/momenten", s.auth(s.getMoment))
	mux.Handle("POST /api/momenten/done", s.auth(s.momentDone))
	mux.Handle("GET /api/me/momenten", s.auth(s.getMomentSwitch))
	mux.Handle("PUT /api/me/momenten", s.auth(s.putMomentSwitch))
}

func (s *server) getMoment(w http.ResponseWriter, r *http.Request) {
	ctx, m := r.Context(), member(r)
	if s.st.MomentsOff(ctx, m.Account) {
		writeJSON(w, http.StatusOK, map[string]any{"on": false, "card": nil})
		return
	}
	// A jam round opens the day after (samen.go): make sure it exists, as
	// counting the notices does.
	s.pushNotices(s.st.MaybeSamen(ctx, m.Account))
	may := store.MomentMay{Ask: s.invalMay(ctx, m, "ask").OK, List: s.invalMay(ctx, m, "list").OK}
	c, err := s.st.MomentFor(ctx, m, may, r.URL.Query().Get("place"))
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "moment")
		return
	}
	if c != nil && c.Region != "" {
		c.Region = regionName(c.Region)
	}
	writeJSON(w, http.StatusOK, map[string]any{"on": true, "card": c})
}

func (s *server) momentDone(w http.ResponseWriter, r *http.Request) {
	var req struct{ Kind, Subject, How string }
	if !readJSON(w, r, &req) {
		return
	}
	err := s.st.MomentDone(r.Context(), member(r).Account, req.Kind, req.Subject, req.How)
	switch {
	case errors.Is(err, store.ErrBadChoice):
		writeErr(w, http.StatusBadRequest, "unknown kind or how")
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "no such card")
	case err != nil:
		writeErr(w, http.StatusInternalServerError, "moment")
	default:
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	}
}

func (s *server) getMomentSwitch(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"on": !s.st.MomentsOff(r.Context(), member(r).Account)})
}

func (s *server) putMomentSwitch(w http.ResponseWriter, r *http.Request) {
	var req struct {
		On *bool `json:"on"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.On == nil {
		writeErr(w, http.StatusBadRequest, "on is required")
		return
	}
	if err := s.st.SetMomentsOff(r.Context(), member(r).Account, !*req.On); err != nil {
		writeErr(w, http.StatusInternalServerError, "switch")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"on": *req.On})
}

func (s *server) prepChecks(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeErr(w, 400, "invalid rehearsal")
		return
	}
	var body struct{ Subject string }
	if r.Method == http.MethodPost {
		if !readJSON(w, r, &body) {
			return
		}
		if len(body.Subject) != 32 {
			writeErr(w, 400, "subject required")
			return
		}
	}
	checks, err := s.st.PrepChecks(r.Context(), member(r), id, body.Subject)
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, 200, checks)
}

func (s *server) catchup(w http.ResponseWriter, r *http.Request) {
	var body struct{ Receipt string }
	if r.Method == http.MethodPost {
		if !readJSON(w, r, &body) {
			return
		}
		if len(body.Receipt) != 64 {
			writeErr(w, 400, "receipt required")
			return
		}
	}
	out, err := s.st.Catchup(r.Context(), member(r), body.Receipt)
	if err != nil {
		storeErr(w, err)
		return
	}
	if r.Method == http.MethodPost {
		writeJSON(w, 200, map[string]bool{"ok": true})
		return
	}
	writeJSON(w, 200, out)
}

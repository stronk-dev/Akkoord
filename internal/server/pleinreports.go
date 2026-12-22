package server

import (
	"errors"
	"net/http"
	"slices"
	"strconv"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Moderation a place can delegate (store/pleinreports.go, DESIGN §10.5):
//
//	GET  /api/pleinen/{id}/reports                 the plein's reports, for its moderators
//	POST /api/pleinen/{id}/reports/{report}        {action: hide|dismiss, reason}
//	PUT  /api/admin/pleinen/{id}/moderators        {members}  an admin sets a roster (the Café: zero to five)
//
// A moderator never sees who reported, and never a report about themselves.

func (s *server) pleinReportRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/pleinen/{id}/reports", s.auth(s.pleinReports))
	mux.Handle("POST /api/pleinen/{id}/reports/{report}", s.auth(s.decidePleinReport))
}

func (s *server) pleinReports(w http.ResponseWriter, r *http.Request) {
	p, ok := s.pleinFor(w, r)
	if !ok {
		return
	}
	if !p.Moderator {
		writeErr(w, http.StatusForbidden, "moderators only")
		return
	}
	v, err := s.st.PleinReports(r.Context(), p.ID, member(r).Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

func (s *server) decidePleinReport(w http.ResponseWriter, r *http.Request) {
	p, ok := s.pleinFor(w, r)
	if !ok {
		return
	}
	id, err := strconv.ParseInt(r.PathValue("report"), 10, 64)
	if err != nil || id <= 0 {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	var req struct {
		Action string `json:"action"`
		Reason string `json:"reason"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if !p.Moderator {
		writeErr(w, http.StatusForbidden, "moderators only")
		return
	}
	reason := cleanName(req.Reason, 200)
	x, err := s.st.DecidePleinReport(r.Context(), s.actor(r), p.ID, id, req.Action, reason)
	switch {
	case errors.Is(err, store.ErrPlein):
		writeErr(w, http.StatusBadRequest, "a reason, for the author")
		return
	case errors.Is(err, store.ErrBadChoice):
		writeErr(w, http.StatusBadRequest, "action must be hide or dismiss")
		return
	case errors.Is(err, store.ErrAdminOnly):
		writeErr(w, http.StatusConflict, "beheer decides this report")
		return
	case err != nil:
		storeErr(w, err)
		return
	}
	if x.Hidden {
		s.pingMessage(r.Context(), x.Message)
	}
	s.pingPleinReports(r, p.ID)
	s.adminChanged()
	writeJSON(w, http.StatusOK, x)
}

// pingPleinReports: the plein's moderators refetch the plein (its open
// count) and their bells (the notice ends with the last open report).
func (s *server) pingPleinReports(r *http.Request, plein int64) {
	p, err := s.st.PleinByID(r.Context(), plein)
	if err != nil {
		return
	}
	var accts []int64
	for _, m := range p.Moderators {
		if a := s.st.ForumAccount(r.Context(), m.ID); a != 0 && !slices.Contains(accts, a) {
			accts = append(accts, a)
		}
	}
	s.pingAccounts(accts, 0)
	s.pingPleinList(r, p)
}

// adminPleinModerators: an admin sets a plein's roster. The Café's
// moderators are chosen here only (zero to five: with none, beheer
// moderates it); any other plein keeps one to five.
func (s *server) adminPleinModerators(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Members []int64 `json:"members"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	p, err := s.st.SetPleinModerators(r.Context(), s.actor(r), id, req.Members)
	if errors.Is(err, store.ErrPlein) {
		writeErr(w, http.StatusBadRequest, "one to five musicians (the Café: up to five)")
		return
	}
	if err != nil {
		adminErr(w, err)
		return
	}
	var told []int64
	for _, m := range p.Moderators {
		if a := s.st.ForumAccount(r.Context(), m.ID); a != 0 {
			told = append(told, a)
		}
	}
	s.pingAccounts(told, 0)
	s.sweepPleinen(clientID(r))
	s.adminChanged()
	s.pingPleinList(r, p)
	writeJSON(w, http.StatusOK, p)
}

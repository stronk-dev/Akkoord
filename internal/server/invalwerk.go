package server

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Invalwerk (E92, UX §4ad): a dep's own ledger of jobs, fee and paid
// (store/invalwerk.go). The account's own routes only, in every tier and in
// no band (personalRoutes, bandlessRoutes): nobody else reads or changes it,
// no band, lid or admin route, no band export, never the Pot.
//
//	GET    /api/me/invalwerk            → {jobs, summary, today}
//	POST   /api/me/invalwerk            {day, band, place, fee, note, paid} → 201 a job typed by the person
//	PUT    /api/me/invalwerk/{id}       {fee, note, paid; own: day, band, place} → the job
//	DELETE /api/me/invalwerk/{id}       own: deleted; from a band: hidden for good → 204
//
// No payment link and no payment processing: Betaald is the person's own tick.

func (s *server) invalwerkRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/me/invalwerk", s.auth(s.listInvalwerk))
	mux.Handle("POST /api/me/invalwerk", s.auth(s.addInvalwerk))
	mux.Handle("PUT /api/me/invalwerk/{id}", s.auth(s.updateInvalwerk))
	mux.Handle("DELETE /api/me/invalwerk/{id}", s.auth(s.deleteInvalwerk))
}

type invalwerkOut struct {
	Jobs    []store.DepJob   `json:"jobs"`
	Summary store.DepSummary `json:"summary"`
	Today   string           `json:"today"`
}

func (s *server) listInvalwerk(w http.ResponseWriter, r *http.Request) {
	me := member(r)
	if me.Account == 0 {
		writeJSON(w, http.StatusOK, invalwerkOut{Jobs: []store.DepJob{}, Summary: store.DepSummary{OpenBands: []string{}}})
		return
	}
	js, err := s.st.DepJobs(r.Context(), me.Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	out := invalwerkOut{Jobs: js, Summary: store.DepSummary{OpenBands: []string{}}, Today: s.st.Today()}
	store.SumDepJobs(js, out.Today, &out.Summary)
	writeJSON(w, http.StatusOK, out)
}

func depErr(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, store.ErrDepInput):
		writeErr(w, http.StatusBadRequest, "invalid job")
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not found")
	default:
		serverErr(w, err)
	}
}

func (s *server) addInvalwerk(w http.ResponseWriter, r *http.Request) {
	me := member(r)
	var in store.DepJobInput
	if !readJSON(w, r, &in) {
		return
	}
	if me.Account == 0 {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	j, err := s.st.AddDepJob(r.Context(), me.Account, in)
	if err != nil {
		depErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, j)
}

func (s *server) updateInvalwerk(w http.ResponseWriter, r *http.Request) {
	me := member(r)
	id, _ := strconv.ParseInt(r.PathValue("id"), 10, 64)
	var in store.DepJobInput
	if !readJSON(w, r, &in) {
		return
	}
	j, err := s.st.UpdateDepJob(r.Context(), me.Account, id, in)
	if err != nil {
		depErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, j)
}

func (s *server) deleteInvalwerk(w http.ResponseWriter, r *http.Request) {
	me := member(r)
	id, _ := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err := s.st.RemoveDepJob(r.Context(), me.Account, id); err != nil {
		depErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

package server

import (
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/stronk-dev/akkoord/internal/store"
)

// In memoriam and deletion at the request of next of kin (store/memoriam.go,
// docs/DESIGN.md §10.2d):
//
//	GET    /api/memoriam                    lid: the band's open asks and marks
//	POST   /api/memoriam {member}           lid: ask, or confirm another lid's ask (200 {set})
//	DELETE /api/memoriam/{id}               lid: withdraw an ask that waits (id: the member)
//	POST   /api/account/memoriam/{id}/undo  the person themselves, within 30 days (any tier: a personal route)
//	POST   /api/admin/accounts/{id}/delete {confirm, note}  admin: delete an account for next of kin (admin.go)

func (s *server) memoriamRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/memoriam", s.auth(s.listMemoriam))
	mux.Handle("POST /api/memoriam", s.auth(s.askMemoriam))
	mux.Handle("DELETE /api/memoriam/{id}", s.auth(s.cancelMemoriam))
	mux.Handle("POST /api/account/memoriam/{id}/undo", s.auth(s.undoMemoriam))
}

func (s *server) listMemoriam(w http.ResponseWriter, r *http.Request) {
	v, err := s.st.Memoriams(r.Context(), member(r).Workspace.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

func (s *server) askMemoriam(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Member int64 `json:"member"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	m := member(r)
	set, err := s.st.AskMemoriam(r.Context(), m, req.Member)
	switch {
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not found")
		return
	case errors.Is(err, store.ErrMemoriamSet):
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "set": true})
		return
	case errors.Is(err, store.ErrForbidden):
		writeErr(w, http.StatusForbidden, "a lid")
		return
	case err != nil:
		serverErr(w, err)
		return
	}
	if set {
		if acct, err := s.st.AccountOf(r.Context(), req.Member); err == nil {
			s.hub.publishAccount(acct, liveEvent{Type: "changed", Topic: "security"}) // the alert on their own devices
		}
	}
	s.lineupChanged(r, req.Member)
	writeJSON(w, http.StatusOK, map[string]any{"set": set})
}

func (s *server) cancelMemoriam(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	if err := s.st.CancelMemoriam(r.Context(), member(r).Workspace.ID, id); errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not found")
		return
	} else if err != nil {
		serverErr(w, err)
		return
	}
	s.lineupChanged(r)
	w.WriteHeader(http.StatusNoContent)
}

// undoMemoriam: only the person (the session's account) undoes it.
func (s *server) undoMemoriam(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	acct := member(r).Account
	mem, ws, err := s.st.UndoMemoriam(r.Context(), acct, id)
	switch {
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not found")
		return
	case errors.Is(err, store.ErrMemoriamLate):
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "late": true})
		return
	case err != nil:
		serverErr(w, err)
		return
	}
	s.retier(r, mem, false)
	for _, t := range []string{"members", "band"} {
		s.hub.publish(ws, liveEvent{Type: "changed", Topic: t})
	}
	s.hub.publishAccount(acct, liveEvent{Type: "changed", Topic: "security"})
	writeJSON(w, http.StatusOK, map[string]any{"undone": true})
}

// adminDeleteKin: an admin deletes an account at the request of next of kin.
// The farewell keeps everything (name, ink, recordings) and a band where the
// person was the last lid becomes read-only. A fresh admin session, the
// typed word and a note (who asked and how it was checked; no contact
// details) are required; the audit log keeps the note.
func (s *server) adminDeleteKin(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Confirm string `json:"confirm"`
		Note    string `json:"note"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	note := strings.TrimSpace(req.Note)
	if strings.ToLower(strings.TrimSpace(req.Confirm)) != "verwijderen" || note == "" {
		writeErr(w, http.StatusBadRequest, `type "verwijderen" and write who asked`)
		return
	}
	if id == member(r).Account {
		writeErr(w, http.StatusConflict, "use Account verwijderen for your own account")
		return
	}
	name := s.st.AccountName(r.Context(), id)
	a := s.actor(r)
	d, err := s.st.DeleteAccount(r.Context(), id, name, store.DeleteOpts{OrphanOK: true, Kin: &a, Note: note})
	if !s.deleteErr(w, id, err) {
		return
	}
	s.accountGone(id, d)
	writeJSON(w, http.StatusOK, map[string]any{"deleted": true, "bands": len(d.Members)})
}

// adminDeleteInactive: an admin deletes a long-unused account (Beheer →
// Mensen → Lang niet gebruikt, store/inactive.go). The same deletion with
// the same defaults as adminDeleteKin; the server refuses an account that
// was used within the threshold, and the admin's own.
func (s *server) adminDeleteInactive(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Confirm string `json:"confirm"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if strings.ToLower(strings.TrimSpace(req.Confirm)) != "verwijderen" {
		writeErr(w, http.StatusBadRequest, `type "verwijderen"`)
		return
	}
	if id == member(r).Account {
		writeErr(w, http.StatusConflict, "use Account verwijderen for your own account")
		return
	}
	d, err := s.st.DeleteInactive(r.Context(), s.actor(r), id)
	if errors.Is(err, store.ErrNotInactive) {
		writeErr(w, http.StatusConflict, err.Error())
		return
	}
	if !s.deleteErr(w, id, err) {
		return
	}
	s.accountGone(id, d)
	writeJSON(w, http.StatusOK, map[string]any{"deleted": true, "bands": len(d.Members)})
}

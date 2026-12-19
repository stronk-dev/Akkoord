package server

import (
	"net/http"

	"github.com/stronk-dev/akkoord/internal/store"
)

func (s *server) reminderSettings(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	if !store.Full(m.Tier) {
		writeErr(w, http.StatusForbidden, "only for planner members")
		return
	}
	if r.Method == http.MethodPut {
		var req struct {
			Enabled *bool `json:"enabled"`
			Member  int64 `json:"member"`
		}
		if !readJSON(w, r, &req) {
			return
		}
		if req.Enabled == nil || req.Member != m.ID {
			writeErr(w, http.StatusBadRequest, "expected the current membership and reminder setting")
			return
		}
		if err := s.st.SetRemindersEnabled(r.Context(), m, *req.Enabled); err != nil {
			storeErr(w, err)
			return
		}
		s.pingNotices(r, []int64{m.ID})
		writeJSON(w, http.StatusOK, map[string]bool{"enabled": *req.Enabled})
		return
	}
	enabled, err := s.st.RemindersEnabled(r.Context(), m)
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"enabled": enabled})
}

func (s *server) remind(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	if m.Tier != store.TierLid {
		writeErr(w, http.StatusForbidden, "only for lids")
		return
	}
	var q store.Reminder
	if !readJSON(w, r, &q) || !s.allowPost(w, m) {
		return
	}
	ids, already, err := s.st.Remind(r.Context(), m, q)
	if err != nil {
		storeErr(w, err)
		return
	}
	s.pingNotices(r, ids)
	writeJSON(w, http.StatusOK, map[string]bool{"already": already})
}

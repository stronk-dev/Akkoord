package server

import (
	"net/http"

	"github.com/stronk-dev/akkoord/internal/store"
)

func (s *server) getJudge(w http.ResponseWriter, r *http.Request) {
	v, err := s.st.Judge(r.Context(), member(r))
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

func (s *server) rateTake(w http.ResponseWriter, r *http.Request) {
	var q struct {
		Key     string `json:"key"`
		Rating  int    `json:"rating"`
		Note    string `json:"note"`
		Propose bool   `json:"propose"`
		Rev     int64  `json:"rev"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	v := store.JudgeVote{Rating: q.Rating, Note: q.Note, Propose: q.Propose, Rev: q.Rev}
	if err := s.st.RateTake(r.Context(), member(r), q.Key, v); err != nil {
		storeErr(w, err)
		return
	}
	liveAudience(w, nil) // band takes only, further restricted to full tiers by liveFor
	s.getJudge(w, r)
}

func (s *server) judgeProgress(w http.ResponseWriter, r *http.Request) {
	var q struct {
		Night string `json:"night"`
		Key   string `json:"key"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	m := member(r)
	read, err := s.st.SetJudgeProgress(r.Context(), m, q.Night, q.Key)
	if err != nil {
		storeErr(w, err)
		return
	}
	if read {
		s.hub.publishMembers([]int64{m.ID}, liveEvent{Type: "changed", Topic: "notices", Client: clientID(r)})
	}
	w.WriteHeader(http.StatusNoContent)
}

package server

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Plans a band can see and grow out of (DESIGN §6.4).
//
//	GET    /api/band/plan                       plan, use against its limits, features, offers (lid)
//	POST   /api/band/plan/request {plan, note}  ask the operator for another plan (lid)
//	DELETE /api/band/plan/request               withdraw the open request (lid)
//	GET    /api/admin/plan-requests             the operator's queue
//	POST   /api/admin/plan-requests/{id} {approve, note, until}
//	PUT    /api/admin/plan-defaults {default_plan, grace_days}
//
// Akkoord shows no price: an operator who charges writes terms in the plan
// description and bills outside Akkoord.

func (s *server) planRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/band/plan", s.auth(s.getBandPlan))
	mux.Handle("POST /api/band/plan/request", s.auth(s.postPlanRequest))
	mux.Handle("DELETE /api/band/plan/request", s.auth(s.deletePlanRequest))
	go s.expirePlans()
}

// liveReady reports the connector ceiling. Plans still gate every use.
func (s *server) liveReady() bool {
	c, err := s.st.Frameworks(context.Background())
	return err == nil && c.Ready()
}

// available is what this server can run at all, whatever the plan says:
// on its own tools or on a machine holding the duty (derives).
func (s *server) available(ws int64) map[string]bool {
	return map[string]bool{
		"parts":     s.parts != nil,
		"video":     s.videoRuns(),
		"alignment": s.alignRuns(),
		"live":      s.liveReady(),
	}
}

func (s *server) getBandPlan(w http.ResponseWriter, r *http.Request) {
	ws := member(r).Workspace.ID
	v, err := s.st.BandPlanOf(r.Context(), ws, s.mediaQuota)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, struct {
		store.BandPlan
		Available map[string]bool `json:"available"`
	}{v, s.available(ws)})
}

func (s *server) postPlanRequest(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Plan string `json:"plan"`
		Note string `json:"note"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if len([]rune(req.Note)) > 500 {
		writeErr(w, http.StatusBadRequest, "note too long")
		return
	}
	note, _ := cleanText(req.Note, 500)
	_, err := s.st.RequestPlan(r.Context(), member(r), req.Plan, note)
	switch {
	case errors.Is(err, store.ErrPlan):
		writeErr(w, http.StatusBadRequest, "plan not offered")
		return
	case errors.Is(err, store.ErrPlanRequestOpen):
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "open": true})
		return
	case err != nil:
		serverErr(w, err)
		return
	}
	s.adminChanged()
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) deletePlanRequest(w http.ResponseWriter, r *http.Request) {
	err := s.st.WithdrawPlanRequest(r.Context(), member(r).Workspace.ID)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "no open request")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	s.adminChanged()
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) adminPlanRequests(w http.ResponseWriter, r *http.Request) {
	v, err := s.st.PlanRequests(r.Context())
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

// untilField reads an optional period end: absent leaves it, null or 0
// clears it, a number (unix seconds) sets it.
type untilField struct {
	set   bool
	value *int64
}

func (u *untilField) UnmarshalJSON(b []byte) error {
	u.set = true
	var n *int64
	if err := json.Unmarshal(b, &n); err != nil {
		return err
	}
	if n != nil && *n > 0 {
		u.value = n
	}
	return nil
}

func (s *server) adminDecidePlanRequest(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Approve bool       `json:"approve"`
		Note    string     `json:"note"`
		Until   untilField `json:"until"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	note, _ := cleanText(req.Note, 300)
	ws, err := s.st.DecidePlanRequest(r.Context(), s.actor(r), id, req.Approve, note, req.Until.value)
	if err == nil {
		s.runExpiry(r.Context()) // an end date in the past takes effect now
		s.planChanged(ws)
		s.hub.publish(ws, liveEvent{Type: "changed", Topic: "notices"}) // the decision's notice
	}
	s.done(w, err)
}

func (s *server) adminPlanDefaults(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Plan  *string `json:"default_plan"`
		Grace *int    `json:"grace_days"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	err := s.st.SetPlanDefaults(r.Context(), s.actor(r), req.Plan, req.Grace)
	if err == nil && req.Grace != nil {
		s.runExpiry(r.Context())
	}
	s.done(w, err)
}

// planChanged: the band's open pages refresh their plan and state.
func (s *server) planChanged(ws int64) {
	s.featuresChanged()
	s.hub.publish(ws, liveEvent{Type: "changed", Topic: "band"})
}

func (s *server) runExpiry(ctx context.Context) {
	changed, err := s.st.ExpirePlans(ctx)
	if err != nil && ctx.Err() == nil {
		slog.Error("plan periods", "err", err)
	}
	for _, ws := range changed {
		s.planChanged(ws)
	}
	// A week before a period ends its lids hear of it, once per end date.
	if told, err := s.st.RemindPlanEnds(ctx); err != nil && ctx.Err() == nil {
		slog.Error("plan reminders", "err", err)
	} else if len(told) > 0 {
		s.hub.publishMembers(told, liveEvent{Type: "changed", Topic: "notices"})
	}
	if len(changed) > 0 {
		s.adminChanged()
	}
}

// expirePlans moves plan periods along: at start, then every ten minutes.
func (s *server) expirePlans() {
	s.runExpiry(contextBG())
	t := time.NewTicker(10 * time.Minute)
	defer t.Stop()
	for {
		select {
		case <-s.streams.closing:
			return
		case <-t.C:
			s.runExpiry(contextBG())
		}
	}
}

func (s *server) storageFull(ctx context.Context, ws int64) bool {
	full, _ := s.st.StorageFull(ctx, ws)
	return full
}

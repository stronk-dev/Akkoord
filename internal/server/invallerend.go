package server

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Invaller until a date (store/invallerend.go, docs/DESIGN.md §10.2c).
//
//	POST /api/invites {tier: "invaller", until, after}   an invite with an end date
//	PUT  /api/members/{id}/invaller {until, after}        lid: set, move or remove ("") it
//
// A sweep every minute ends the periods that passed and sends the notices
// three days before; a session resolving an ended invaller ends theirs on
// the spot (store.SessionMemberBand).

func (s *server) invallerEndRoutes(mux *http.ServeMux) {
	mux.Handle("PUT /api/members/{id}/invaller", s.auth(s.putInvallerEnd))
	s.st.TierChanged = s.tierChangedBG
	go s.sweepInvallers()
}

func (s *server) putInvallerEnd(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req store.InvallerEnd
	if !readJSON(w, r, &req) {
		return
	}
	err := s.st.SetInvallerEnd(r.Context(), member(r), id, req)
	switch {
	case errors.Is(err, store.ErrBadDate):
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": err.Error(), "date": true})
		return
	case errors.Is(err, store.ErrNotInvaller):
		writeErr(w, http.StatusConflict, err.Error())
		return
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not found")
		return
	case err != nil:
		serverErr(w, err)
		return
	}
	s.runInvallerSweep(r.Context()) // a date within three days: the notices now
	ms, _ := s.st.Members(r.Context(), member(r).Workspace.ID)
	for _, x := range ms {
		if x.ID == id {
			writeJSON(w, http.StatusOK, store.InvallerEnd{Until: x.InvallerUntil, After: x.InvallerAfter})
			return
		}
	}
	writeJSON(w, http.StatusOK, store.InvallerEnd{})
}

// tierChangedBG is the store's TierChanged hook: the member's open streams
// filter by their new tier, their pages refresh their bands, and the band's
// member lists refresh.
func (s *server) tierChangedBG(id, ws int64) {
	ctx := context.Background()
	if t, err := s.st.TierOf(ctx, id); err == nil {
		s.hub.retier(id, t)
	}
	if acct := s.st.MemberAccount(ctx, id); acct != 0 {
		s.hub.publishAccount(acct, liveEvent{Type: "changed", Topic: "bands"})
	}
	for _, t := range []string{"members", "band", "notices"} { // notices: the lids' "is nu aanhang"
		s.hub.publish(ws, liveEvent{Type: "changed", Topic: t})
	}
}

func (s *server) runInvallerSweep(ctx context.Context) {
	if err := s.st.PurgeLiveChat(ctx); err != nil && ctx.Err() == nil {
		slog.Error("live chat purge", "err", err)
	}
	s.st.PurgePublicNotices(ctx) // the notifier's contact, 6 months after the decision (publicnotice.go)
	s.st.PurgeInkErased(ctx)     // gummed band strokes of others, after 30 days (inkerased.go)
	s.st.PurgeBandQuestions(ctx) // a visitor's question from the public band page, after 90 days (bandquestions.go)
	// a personal brief link's name and fee, once the link stopped working (store/brief.go)
	if err := s.st.SweepBriefLinks(ctx, time.Now().Format("2006-01-02")); err != nil && ctx.Err() == nil {
		slog.Error("brief link sweep", "err", err)
	}
	// a camera link's helper name and device, the day after the night (camera.go)
	if err := s.st.SweepCameras(ctx, time.Now().Format("2006-01-02")); err != nil && ctx.Err() == nil {
		slog.Error("camera link sweep", "err", err)
	}
	s.st.PurgeWalkIns(ctx) // a night's walk-ins, WalkInKeepDays after it (walkins.go)
	// an evening request's organiser details, EveningKeepDays after the evening (mediation.go)
	if bands, err := s.st.PurgeEveningRequests(ctx); err != nil && ctx.Err() == nil {
		slog.Error("evening request purge", "err", err)
	} else if len(bands) > 0 {
		s.mediatorsChanged()
		for _, b := range bands {
			s.hub.publish(b, liveEvent{Type: "changed", Topic: "bemiddeling"})
		}
	}
	if _, err := s.st.ExpireInvallers(ctx); err != nil && ctx.Err() == nil {
		slog.Error("invaller end dates", "err", err)
	}
	// A join request that has waited a day: one reminder to the lids (invites.go).
	if told, err := s.st.RemindJoinWaits(ctx); err != nil && ctx.Err() == nil {
		slog.Error("join request reminders", "err", err)
	} else if len(told) > 0 {
		s.hub.publishMembers(told, liveEvent{Type: "changed", Topic: "notices"})
	}
	// Own notes of a membership that ended by a path that did not hand them over itself.
	if _, err := s.st.SweepOwnNotes(ctx); err != nil && ctx.Err() == nil {
		slog.Error("own notes sweep", "err", err)
	}
	if told, err := s.st.RemindInvallerEnds(ctx); err != nil && ctx.Err() == nil {
		slog.Error("invaller reminders", "err", err)
	} else if len(told) > 0 {
		s.hub.publishMembers(told, liveEvent{Type: "changed", Topic: "notices"})
	}
	// A bandmate quiet for six weeks: one quiet notice to the other lids (store/drift.go).
	if told, err := s.st.RemindQuiet(ctx); err != nil && ctx.Err() == nil {
		slog.Error("quiet members", "err", err)
	} else if len(told) > 0 {
		s.hub.publishMembers(told, liveEvent{Type: "changed", Topic: "notices"})
	}
	// A shared evening not settled a week before: one reminder to both bands (doublebill.go).
	if told := s.st.BillReminders(ctx, time.Now()); len(told) > 0 {
		s.hub.publishMembers(told, liveEvent{Type: "changed", Topic: "notices"})
	}
}

// sweepInvallers: at start, then every minute.
func (s *server) sweepInvallers() {
	s.runInvallerSweep(contextBG())
	t := time.NewTicker(time.Minute)
	defer t.Stop()
	for {
		select {
		case <-s.streams.closing:
			return
		case <-t.C:
			s.runInvallerSweep(contextBG())
		}
	}
}

package server

import (
	"context"
	"errors"
	"net/http"
	"time"

	fw "github.com/stronk-dev/akkoord/internal/frameworks"
	"github.com/stronk-dev/akkoord/internal/store"
)

type publicVideoStatus struct {
	On         bool   `json:"on"`
	Ready      bool   `json:"ready"`
	CanPublish bool   `json:"can_publish"`
	Reason     string `json:"reason,omitempty"`
	Path       string `json:"path,omitempty"`
	Replay     bool   `json:"replay"`
	ReplayPath string `json:"replay_path,omitempty"`
	Rev        int64  `json:"rev"`
}

func (s *server) videoStatus(ctx context.Context, m store.Member, it store.Media) (publicVideoStatus, error) {
	var v publicVideoStatus
	p, err := s.st.VideoPublication(ctx, it.ID)
	if err != nil {
		return v, store.ErrNotFound
	}
	v.Rev, v.On = p.Rev, p.Key != ""
	if v.On {
		if _, ok := s.publicLiveItem(ctx, p.Key); ok {
			v.Ready = true
			v.Path = "/kijken/" + p.Key
		}
	}
	if p.Replay {
		b, err := s.st.LiveStream(ctx, it.SourceStream)
		if err == nil && (m.Account == b.Streamer || b.Workspace != 0 && m.Workspace.ID == b.Workspace && m.Tier == store.TierLid) {
			v.Replay = true
			if _, ok := s.publicLiveItem(ctx, p.ReplayKey); ok {
				v.ReplayPath = "/kijken/" + p.ReplayKey
			}
		}
	}
	if it.CardVideo {
		if !v.Replay {
			return v, store.ErrNotFound
		}
		return v, nil
	}
	if it.SharedAt == 0 {
		v.Reason = "Deel de video eerst met je band."
		return v, nil
	}
	c, err := s.st.Frameworks(ctx)
	if err != nil || !c.Ready() {
		v.Reason = "Openbaar afspelen is nu niet beschikbaar."
		return v, nil
	}
	page, err := s.st.BandPageOf(ctx, it.Workspace)
	if err != nil {
		return v, err
	}
	if _, _, ok := s.visiblePublicBand(ctx, page.Public.Slug); !ok {
		v.Reason = "De openbare bandpagina staat uit."
		return v, nil
	}
	if s.st.ProbationUntil(ctx, m.Account) != 0 || s.st.FrozenUntil(ctx, m.Account) != 0 {
		v.Reason = "Je kunt nu geen video openbaar maken."
		return v, nil
	}
	b, err := s.st.LiveBudget(ctx, it.Workspace, 0)
	if err != nil || !b.Video || !b.Public {
		v.Reason = "Openbare video is niet beschikbaar voor deze band."
		return v, nil
	}
	v.CanPublish = true
	return v, nil
}

func (s *server) publicVideo(w http.ResponseWriter, r *http.Request) {
	it, v, ok := s.item(w, r)
	if !ok {
		return
	}
	if !s.mview(v, it).CanPublic {
		storeErr(w, store.ErrNotFound)
		return
	}
	m, ctx := member(r), r.Context()
	status, err := s.videoStatus(ctx, m, it)
	if err != nil {
		storeErr(w, err)
		return
	}
	switch r.Method {
	case http.MethodPut:
		var q struct {
			On     *bool
			Rights bool
			Rev    int64
		}
		if !readJSON(w, r, &q) {
			return
		}
		if q.On == nil {
			writeErr(w, 400, "missing choice")
			return
		}
		if it.CardVideo || m.Tier != store.TierLid || *q.On && (!q.Rights || !status.CanPublish) {
			storeErr(w, store.ErrForbidden)
			return
		}
		if err = s.st.SetPublicVideo(ctx, m, it, q.Rev, *q.On); err != nil {
			if errors.Is(err, store.ErrStale) {
				writeErr(w, 409, "changed")
			} else {
				storeErr(w, err)
			}
			return
		}
		if !*q.On {
			s.flushRevocations(ctx)
		}
		s.announce(r, it)
		status, err = s.videoStatus(ctx, m, it)
		if err != nil {
			storeErr(w, err)
			return
		}
	case http.MethodDelete:
		if !status.Replay {
			storeErr(w, store.ErrNotFound)
			return
		}
		s.revokeReplay(w, r, it.SourceStream)
		return
	}
	writeJSON(w, 200, status)
}

func (s *server) stopPublicReplay(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if ok {
		s.revokeReplay(w, r, id)
	}
}

func (s *server) revokeReplay(w http.ResponseWriter, r *http.Request, id int64) {
	if err := s.st.StopReplay(r.Context(), id, member(r).Account); err != nil {
		storeErr(w, err)
		return
	}
	s.flushRevocations(r.Context())
	w.WriteHeader(http.StatusNoContent)
}

// Local authorization is revoked in the write transaction. Update the
// edge's required audience immediately when possible. A pause, timeout or
// network error leaves durable work for the connector instead of delaying
// withdrawal. Old grants expire independently after five minutes.
func (s *server) flushRevocations(parent context.Context) {
	if !s.fw.mu.TryLock() {
		return
	}
	defer s.fw.mu.Unlock()
	ctx, cancel := context.WithTimeout(parent, 4*time.Second)
	defer cancel()
	c, err := s.st.Frameworks(ctx)
	if err != nil || !c.Ready() {
		return
	}
	for i := 0; i < 8 && ctx.Err() == nil; i++ {
		if !s.revokeAudience(ctx, c) {
			return
		}
	}
}

func (s *server) revokeAudience(ctx context.Context, c store.FWConfig) bool {
	o, ok := s.st.NextAudience(ctx)
	if !ok {
		return false
	}
	api, k, err := s.videoClient(ctx, c)
	if err == nil {
		err = s.streamPolicy(ctx, api, k, o)
	}
	s.st.ChangedAudience(ctx, o, err == nil || errors.Is(err, fw.Missing))
	return true
}

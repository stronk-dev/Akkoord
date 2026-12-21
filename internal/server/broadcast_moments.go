package server

import (
	"context"
	"github.com/stronk-dev/akkoord/internal/store"
	"net/http"
)

// Call only AFTER the watch gate. A wider audience never implies a right
// to take a copy, including when a viewer belongs to another band.
func (s *server) canClip(ctx context.Context, b store.LiveStream, acct int64) bool {
	if acct == 0 || b.State != "live" || !b.Record {
		return false
	}
	if b.Streamer == acct {
		return true
	}
	if b.Workspace == 0 {
		return false
	}
	tiers, err := s.st.AccountTiers(ctx, acct)
	return err == nil && store.Full(tiers[b.Workspace])
}

func (s *server) saveBroadcastMoment(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var m store.LiveMoment
	if !readJSON(w, r, &m) {
		return
	}
	c, ok := s.broadcastReady(w, r)
	if !ok {
		return
	}
	ctx, acct := r.Context(), member(r).Account
	b, err := s.st.LiveStream(ctx, id)
	if err != nil || !s.mayWatch(ctx, c, b, acct) || !s.canClip(ctx, b, acct) {
		writeErr(w, 404, "not found")
		return
	}
	if err = s.st.SaveLiveMoment(ctx, id, acct, m); err == store.ErrBadChoice {
		writeErr(w, 409, "moment")
		return
	} else if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, 201, m)
}

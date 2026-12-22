package server

import (
	"context"
	"net/http"
	"strconv"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// A poster is public only while the event is public and the announced
// audience permits it. It cannot grant playback or reveal a private preview.
func (s *server) watchPlans(ctx context.Context, scope store.SceneLiveScope, viewer int64) []publicLiveRow {
	if s.publicOff || s.st.PublicAgendaOff(ctx) {
		return nil
	}
	cfg, err := s.st.Frameworks(ctx)
	if err != nil || !cfg.Ready() {
		return nil
	}
	rows, err := s.st.SceneBroadcasts(ctx, scope)
	if err != nil {
		return nil
	}
	var out []publicLiveRow
	for _, p := range rows {
		if p.State != "upcoming" || !p.Public || p.Band == 0 || !s.upcomingLive(ctx, cfg, p, viewer) {
			continue
		}
		row := publicLiveRow{Upcoming: true, Event: p.Event, Key: "agenda/" + strconv.FormatInt(p.Event, 10), Band: p.Band, Title: p.Title, Date: p.Day, Start: p.Start, Part: p.Part, ServerNow: s.now().UnixMilli()}
		if p.Start != "" {
			if at, err := time.ParseInLocation("2006-01-02 15:04", p.Day+" "+p.Start, time.Local); err == nil {
				row.Scheduled = at.UnixMilli()
			}
		}
		out = append(out, row)
	}
	return out
}

func (s *server) watchPlan(r *http.Request) (publicLiveRow, bool) {
	id, err := strconv.ParseInt(r.PathValue("event"), 10, 64)
	viewer, ok := s.publicViewer(r)
	if err != nil || id <= 0 || !ok {
		return publicLiveRow{}, false
	}
	ctx := r.Context()
	for _, row := range s.publicLiveRows(ctx, 0, id) {
		if row.Event == id && row.Conversation {
			if live, ok := s.publicLiveFor(r, row.Key); ok {
				return live, true
			}
		}
	}
	plans := s.watchPlans(ctx, store.SceneLiveScope{Event: id}, viewer)
	if len(plans) != 1 {
		return publicLiveRow{}, false
	}
	return plans[0], true
}

func (s *server) planStatus(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	row, ok := s.watchPlan(r)
	if !ok {
		writeErr(w, 404, "not found")
		return
	}
	writeJSON(w, 200, map[string]any{"path": "/kijken/" + row.Key})
}

type viewerFollow struct {
	Kind      string `json:"kind"`
	ID        int64  `json:"id"`
	Following bool   `json:"following"`
}

// Only the signed-in viewer gets a follow target. A band performance never
// links to the performer's personal profile.
func (s *server) watchFollow(ctx context.Context, viewer, band, host int64) *viewerFollow {
	if viewer <= 0 {
		return nil
	}
	if band != 0 {
		tiers, err := s.st.AccountTiers(ctx, viewer)
		if err != nil || store.Full(tiers[band]) {
			return nil
		}
		follows, err := s.st.Follows(ctx, viewer)
		if err != nil {
			return nil
		}
		return &viewerFollow{"band", band, follows[band]}
	}
	if host <= 0 || host == viewer || !s.st.CardChannelVisible(ctx, viewer, host) {
		return nil
	}
	card, err := s.st.Card(ctx, host)
	if err != nil || !card.On {
		return nil
	}
	follows, err := s.st.CardFollows(ctx, viewer)
	if err != nil {
		return nil
	}
	return &viewerFollow{"card", card.ID, follows[host]}
}

func (s *server) viewerStatus(ctx context.Context, b store.LiveStream, viewer int64, v map[string]any) {
	if b.Trial {
		return
	}
	if b.Event > 0 && b.Workspace == 0 {
		return
	}
	if target := s.watchFollow(ctx, viewer, b.Workspace, b.Streamer); target != nil {
		v["follow"] = target
	}
	if b.State != "ended" && b.State != "stopping" {
		return
	}
	v["stopped"] = b.Stopped
	if b.Audience != "public" || !b.Record || b.Replay == "none" {
		return
	}
	var key string
	if err := s.st.DB.QueryRowContext(ctx, "SELECT public_key FROM live_streams WHERE id=?", b.ID).Scan(&key); err != nil {
		return
	}
	if source, _, ok := s.publicSource(ctx, key, viewer); ok && source.Stream == b.ID && source.Replay {
		v["watch"] = "/kijken/" + key
		v["until"] = source.Until
	}
}

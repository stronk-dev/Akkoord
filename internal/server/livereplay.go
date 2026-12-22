package server

import (
	"context"
	"errors"
	"net/http"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Watching a band stream back at once (P0-34). When a band night's stream
// was recorded, its archived video lands in the streamer's private tray
// (livearchive.go) and stays there. Whoever could watch the stream within
// the band plays it back from the night and the ended player, as soon as
// the video is ready, until the streamer withdraws it. Nothing else of the
// tray opens: not the item, its id, its clips, or a download of the original.
func (s *server) liveReplayRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/live/events/{id}/replays", s.auth(s.eventReplays))
	mux.Handle("GET /api/live/streams/{id}/archive", s.auth(s.streamArchive))
	mux.Handle("GET /api/live/streams/{id}/archive/file", s.auth(s.streamArchiveFile))
	mux.Handle("PUT /api/live/streams/{id}/archive", s.auth(s.setStreamArchive))
}

// replayAudience: the stream's own audience inside the band. Lids and
// invallers for every audience, aanhang when the audience was aanhang or
// wider; the hub and public audiences outside the band get only a public
// replay. It repeats the stream's audience check (blocks, removal from the
// night, a former member) on every request.
func (s *server) replayAudience(ctx context.Context, b store.LiveStream, viewer int64) bool {
	if viewer == 0 || b.Workspace == 0 || b.Event == 0 || b.Trial || !b.Record {
		return false
	}
	if viewer == b.Streamer {
		return true
	}
	if !s.broadcastAudience(ctx, b, viewer) {
		return false
	}
	tiers, err := s.st.AccountTiers(ctx, viewer)
	if err != nil {
		return false
	}
	t := tiers[b.Workspace]
	return store.Full(t) || t == store.TierAanhang && b.Audience != "band"
}

// mayReplayArchive is the one exception to mayViewMedia for an unshared
// tray item: the stream's audience inside the band, while the streamer
// leaves it on and the band has video.
func (s *server) mayReplayArchive(ctx context.Context, b store.LiveStream, viewer int64) bool {
	if !s.replayAudience(ctx, b, viewer) {
		return false
	}
	if viewer == b.Streamer {
		return true
	}
	if !s.st.MembersReplay(ctx, b.ID) {
		return false
	}
	f, err := s.st.LiveBudget(ctx, b.Workspace, 0)
	return err == nil && f.Video
}

// archiveView: state ready (playable now), pending (the video is still on
// its way), off (the streamer withdrew it) or none. Derived on every
// request; nobody keeps it up to date by hand.
func (s *server) archiveView(ctx context.Context, b store.LiveStream, viewer int64) map[string]any {
	if b.Started == 0 || b.State != "ended" && b.State != "stopping" || !s.replayAudience(ctx, b, viewer) {
		return nil
	}
	v := map[string]any{"stream": b.ID, "started": b.Started, "stopped": b.Stopped}
	owner := viewer == b.Streamer
	on := s.st.MembersReplay(ctx, b.ID)
	if owner {
		v["members"], v["audience"] = on, b.Audience
	}
	if !on && !owner {
		v["state"] = "off"
		return v
	}
	if !owner && !s.mayReplayArchive(ctx, b, viewer) {
		v["state"] = "none"
		return v
	}
	it, err := s.st.StreamArchive(ctx, b)
	switch {
	case err == nil && it.State == "ready":
		v["state"], v["duration"], v["poster"], v["low"] = "ready", it.Duration, it.Poster, it.LowCopy
	case err == nil && it.State == "processing", b.State == "stopping":
		v["state"] = "pending"
	case errors.Is(err, store.ErrNotFound):
		// Still on its way, or removed or moved by the streamer.
		if st := s.st.ArchiveState(ctx, b.ID); st == "fetch" || st == "placing" {
			v["state"] = "pending"
		} else {
			v["state"] = "none"
		}
	default:
		v["state"] = "none"
	}
	return v
}

// tellReplayReady: "Terugkijken klaar" for whoever may watch the stream
// back, once per person, as soon as the whole video is ready (the archive
// queue's placing pass, livearchive.go) or when the streamer turns it back
// on. Never the streamer; never while it is withdrawn.
func (s *server) tellReplayReady(ctx context.Context, b store.LiveStream) {
	if b.Workspace == 0 || b.Event == 0 || b.Trial || !b.Record || b.State != "ended" || !s.st.MembersReplay(ctx, b.ID) {
		return
	}
	if it, err := s.st.StreamArchive(ctx, b); err != nil || it.State != "ready" {
		return
	}
	var to []int64
	for _, acct := range s.st.ReplayCandidates(ctx, b.Workspace, b.Streamer) {
		if s.mayReplayArchive(ctx, b, acct) {
			to = append(to, acct)
		}
	}
	s.st.TellReplay(ctx, b, to)
}

// visibleReplayNotice rechecks a Terugkijken klaar notice for the bell, its
// count and every delivery: the person may still watch it back, the video
// is still ready and the band is not hidden.
func (s *server) visibleReplayNotice(ctx context.Context, id, acct int64) bool {
	b, err := s.st.LiveStream(ctx, id)
	if err != nil || b.State != "ended" || acct == b.Streamer || !s.mayReplayArchive(ctx, b, acct) || s.st.ModHidden(ctx, "band", b.Workspace) {
		return false
	}
	it, err := s.st.StreamArchive(ctx, b)
	return err == nil && it.State == "ready"
}

func (s *server) replayStream(w http.ResponseWriter, r *http.Request) (store.LiveStream, bool) {
	id, ok := pathID(w, r)
	if !ok {
		return store.LiveStream{}, false
	}
	b, err := s.st.LiveStream(r.Context(), id)
	if err != nil {
		writeErr(w, 404, "not found")
		return b, false
	}
	return b, true
}

func (s *server) streamArchive(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	b, ok := s.replayStream(w, r)
	if !ok {
		return
	}
	v := s.archiveView(r.Context(), b, member(r).Account)
	if v == nil {
		writeErr(w, 404, "not found")
		return
	}
	writeJSON(w, 200, v)
}

// streamArchiveFile plays the listening sizes and the poster; the original
// download stays with the streamer's tray.
func (s *server) streamArchiveFile(w http.ResponseWriter, r *http.Request) {
	b, ok := s.replayStream(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	v := r.URL.Query().Get("v")
	if v != "s" && v != "z" && v != "p" || !s.mayReplayArchive(ctx, b, member(r).Account) || s.media == nil {
		writeErr(w, 404, "not found")
		return
	}
	it, err := s.st.StreamArchive(ctx, b)
	if err != nil || it.State != "ready" {
		writeErr(w, 404, "not found")
		return
	}
	r.URL.RawQuery = "v=" + v // never as a download
	s.serveMediaFile(w, r, it, v)
}

func (s *server) setStreamArchive(w http.ResponseWriter, r *http.Request) {
	b, ok := s.replayStream(w, r)
	if !ok {
		return
	}
	var in struct {
		Members *bool `json:"members"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	acct := member(r).Account
	if in.Members == nil {
		writeErr(w, 400, "members")
		return
	}
	if b.Streamer != acct {
		writeErr(w, 404, "not found")
		return
	}
	if err := s.st.SetMembersReplay(r.Context(), b.ID, acct, *in.Members); err != nil {
		writeErr(w, 404, "not found")
		return
	}
	if *in.Members {
		s.tellReplayReady(r.Context(), b)
	}
	writeJSON(w, 200, s.archiveView(r.Context(), b, acct))
}

// eventReplays: the night's finished, recorded streams the viewer may
// know about, for Terugkijken on the afspraak.
func (s *server) eventReplays(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	ctx, acct := r.Context(), member(r).Account
	ids, err := s.st.EventReplays(ctx, id)
	if err != nil {
		serverErr(w, err)
		return
	}
	list := []map[string]any{}
	for _, sid := range ids {
		b, err := s.st.LiveStream(ctx, sid)
		if err != nil {
			continue
		}
		if v := s.archiveView(ctx, b, acct); v != nil && v["state"] != "none" {
			list = append(list, v)
		}
	}
	writeJSON(w, 200, list)
}

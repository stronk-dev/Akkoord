package server

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

type cardUploadScope struct{}

func (s *server) standaloneRoutes(mux *http.ServeMux) {
	route := func(path string, f http.HandlerFunc) { mux.Handle(path, s.auth(s.mediaOn(f))) }
	route("GET /api/videos", s.videos)
	route("GET /api/media/{id}/public", s.publicVideo)
	route("PUT /api/media/{id}/public", s.publicVideo)
	route("DELETE /api/media/{id}/public/replay", s.publicVideo)
	route("GET /api/media/{id}/clips", s.archiveClips)
	route("GET /api/media/{id}/session", s.archiveSession)
	route("POST /api/media/{id}/session", func(w http.ResponseWriter, r *http.Request) { s.transferVideo(w, r, true) })
	route("POST /api/media/{id}/clips", s.archiveClips)
	route("PUT /api/media/{id}/move", s.moveVideo)
	route("PUT /api/media/{id}/song", s.videoSong)
	route("GET /api/muzikanten/{id}/videos/{video}", s.visibleVideo)
	route("PUT /api/me/videos/{id}/show", s.showVideo)
	// Explicit scope from the route. A band upload cannot opt in via JSON.
	own := func(path string, f http.HandlerFunc) {
		route(path, func(w http.ResponseWriter, r *http.Request) {
			if member(r).Account == 0 {
				writeErr(w, 403, "account required")
				return
			}
			f(w, r.WithContext(context.WithValue(r.Context(), cardUploadScope{}, true)))
		})
	}
	own("GET /api/me/videos/{id}/public", s.publicVideo)
	own("GET /api/me/videos", s.videos)
	own("GET /api/me/videos/{id}/clips", s.archiveClips)
	own("POST /api/me/videos/{id}/clips", s.archiveClips)
	own("GET /api/me/videos/{id}/play", s.videoPlay)
	own("POST /api/me/videos", s.createMedia)
	own("PUT /api/me/videos/{id}/chunk", s.mediaChunk)
	own("PUT /api/me/videos/{id}/poster", s.putPoster)
	own("POST /api/me/videos/{id}/complete", s.completeMedia)
}

func (s *server) createPersonalVideo(w http.ResponseWriter, r *http.Request, q mediaReq, v *viewer) {
	ctx, acct := r.Context(), v.cardOwner
	if q.Night != "" || q.Song != 0 || !validKey(q.ClientKey) {
		writeErr(w, 400, "bad video")
		return
	}
	if q.Size <= 0 || s.mediaMax > 0 && q.Size > s.mediaMax {
		writeJSON(w, 413, map[string]any{"error": "file too large", "max": s.mediaMax})
		return
	}
	if it, ok := s.st.CardVideoDuplicate(ctx, acct, q.ClientKey, "", 0); ok {
		writeJSON(w, 200, s.mview(v, it))
		return
	}
	if len(q.SHA) == 64 {
		if it, ok := s.st.CardVideoDuplicate(ctx, acct, "", q.SHA, 0); ok {
			writeJSON(w, 200, map[string]any{"dup": true, "item": s.mview(v, it)})
			return
		}
	}
	s.purgeAbandonedMedia(ctx)
	if err := s.media.Ensure(); err != nil {
		serverErr(w, err)
		return
	}
	if free, ok := s.media.Free(); ok && free < uint64(q.Size)*2+diskReserve {
		writeErr(w, 507, "disk")
		return
	}
	if !plausibleTime(q.TakenAt) || (q.TakenSrc != "file" && q.TakenSrc != "meta") {
		q.TakenAt, q.TakenSrc = time.Now().UnixMilli(), "upload"
	}
	it, err := s.st.CreateCardVideo(ctx, acct, store.Media{Name: cleanName(q.Name, 200), Size: q.Size, ClientKey: q.ClientKey, TakenAt: q.TakenAt, TakenSrc: q.TakenSrc})
	if errors.Is(err, store.ErrCardQuota) {
		writeErr(w, 507, "quota")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, 201, s.mview(v, it))
}

func (s *server) videos(w http.ResponseWriter, r *http.Request) {
	ctx, v := r.Context(), s.viewerOf(r)
	var all []store.Media
	var err error
	out := map[string]any{}
	enabled := true
	if v.cardOwner != 0 {
		c, e := s.st.Card(ctx, v.cardOwner)
		if e != nil {
			serverErr(w, e)
			return
		}
		out["card"], out["on"] = c.ID, c.On
		out["used"], out["quota"] = s.st.CardRecordingsUsed(ctx, v.cardOwner), s.st.CardQuota(ctx)
		all, err = s.st.CardVideos(ctx, v.cardOwner, 0)
	} else {
		if !store.Full(v.tier) {
			writeErr(w, 403, "not a player")
			return
		}
		query := r.URL.Query()
		song, _ := strconv.ParseInt(query.Get("song"), 10, 64)
		if query.Has("song") && (song <= 0 || !s.st.VideoSong(ctx, v.ws, song)) {
			writeErr(w, 404, "song not found")
			return
		}
		caps, e := s.st.Features(ctx, v.ws)
		if e != nil {
			serverErr(w, e)
			return
		}
		enabled = caps.Video
		all, err = s.st.BandVideos(ctx, v.ws, song, query.Get("all") == "1")
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	items := []mediaView{}
	for _, it := range all {
		if v.cardOwner != 0 || s.sees(ctx, v, it) {
			items = append(items, s.mview(v, it))
		}
	}
	out["items"], out["caps"] = items, map[string]any{"video": enabled, "ffmpeg": s.mediaFF()}
	writeJSON(w, 200, out)
}

func (s *server) showVideo(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var q struct {
		Card int64 `json:"card"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	if err := s.st.ShowCardVideo(r.Context(), member(r).Account, id, q.Card); err != nil {
		storeErr(w, err)
		return
	}
	w.WriteHeader(204)
}

// No account metadata, private file URLs or originals in the card response.
// Check display, blocks, and the precise video against the card on each read.
type shownVideo struct {
	Name string            `json:"name"`
	Src  map[string]string `json:"src"`
}

func (s *server) cardVisibleVideos(ctx context.Context, viewer int64, c store.PublicCard) []store.Media {
	if viewer == 0 || s.st.BlockedBy(ctx, c.Acct, viewer) || s.st.BlockedBy(ctx, viewer, c.Acct) {
		return nil
	}
	items, _ := s.st.CardVideos(ctx, c.Acct, c.ID)
	return items
}
func (s *server) shownCardVideos(ctx context.Context, viewer int64, c store.PublicCard) []shownVideo {
	out := []shownVideo{}
	for _, it := range s.cardVisibleVideos(ctx, viewer, c) {
		base := "/api/muzikanten/" + strconv.FormatInt(c.ID, 10) + "/videos/" + strconv.FormatInt(it.ID, 10) + "?v="
		src := map[string]string{"s": base + "s", "play": base + "play"}
		if it.LowCopy {
			src["z"] = base + "z"
		}
		if it.Poster {
			src["p"] = base + "p"
		}
		out = append(out, shownVideo{Name: it.Name, Src: src})
	}
	return out
}
func (s *server) visibleVideo(w http.ResponseWriter, r *http.Request) {
	card, ok := pathID(w, r)
	if !ok {
		return
	}
	ctx, acct := r.Context(), member(r).Account
	id, _ := strconv.ParseInt(r.PathValue("video"), 10, 64)
	v := r.URL.Query().Get("v")
	read := func() (store.Media, bool) {
		if c, e := s.st.CardOf(ctx, acct, card); e == nil {
			for _, it := range s.cardVisibleVideos(ctx, acct, c) {
				if it.ID == id {
					return it, true
				}
			}
		}
		writeErr(w, 404, "not found")
		return store.Media{}, false
	}
	switch v {
	case "play":
		s.resolveVideo(w, r, read)
	case "s", "p", "z":
		if it, ok := read(); ok {
			s.serveMediaFile(w, r, it, v)
		}
	default:
		writeErr(w, 404, "not found")
	}
}

func (s *server) videoSong(w http.ResponseWriter, r *http.Request) {
	it, v, ok := s.item(w, r)
	if !ok {
		return
	}
	if it.Kind != "video" || !store.Full(v.tier) {
		writeErr(w, 404, "not found")
		return
	}
	var q struct {
		Song     int64 `json:"song"`
		Previous int64 `json:"previous"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	if err := s.st.SetVideoSong(r.Context(), member(r), it.ID, q.Song, q.Previous); err != nil {
		storeErr(w, err)
		return
	}
	s.announce(r, it)
	w.WriteHeader(204)
}

func (s *server) moveVideo(w http.ResponseWriter, r *http.Request) {
	s.transferVideo(w, r, false)
}
func (s *server) transferVideo(w http.ResponseWriter, r *http.Request, session bool) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var q struct {
		To       string `json:"to"`
		Night    string `json:"night"`
		FromCard bool   `json:"from_card"`
		Previous string `json:"previous"`
		Guests   bool   `json:"guests"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	ctx, m := r.Context(), member(r)
	if !store.Full(m.Tier) {
		writeErr(w, 403, "not a player")
		return
	}
	unlock := s.mediaLocks.lock(id)
	defer unlock()
	var it store.Media
	var err error
	if q.FromCard {
		it, err = s.st.OwnMediaOf(ctx, m.Account, id)
		if !it.CardVideo {
			err = store.ErrNotFound
		}
	} else {
		it, err = s.st.MediaByID(ctx, m.Workspace.ID, id)
		if it.Uploader != m.ID {
			err = store.ErrNotFound
		}
	}
	if err != nil || it.Kind != "video" {
		writeErr(w, 404, "not found")
		return
	}
	var n store.Night
	switch q.To {
	case "night":
		n, ok = store.ParseNight(q.Night)
		if !ok || !validDay(n.Day) {
			writeErr(w, 400, "invalid night")
			return
		}
	case "band", "card":
		if q.Night != "" {
			writeErr(w, 400, "unexpected night")
			return
		}
	default:
		writeErr(w, 400, "unknown destination")
		return
	}
	if session {
		if it.SourceStream == 0 || it.State != "ready" || it.Warn != "" || q.To != "night" || s.recDir == "" {
			writeErr(w, 400, "video unavailable")
			return
		}
		previous := ""
		if it.Night.Day != "" {
			previous = it.Night.Key()
		}
		if previous != q.Previous {
			writeErr(w, 409, "video moved")
			return
		}
	}
	move := func() error {
		if session {
			return s.st.AssignArchive(ctx, m, it, n, q.Guests)
		}
		return s.st.MoveVideo(ctx, m, it, n, q.To == "card", q.Guests)
	}
	if it.CardVideo {
		if !s.videoAllowed(w, r) || !s.fileAllowed(w, r, it.Size, s.mediaMax) {
			return
		}
		err = s.reserveUpload(w, r, max(it.Size, it.Bytes), true, move)
	} else {
		err = move()
	}
	switch {
	case errors.Is(err, errPlanLimit):
		return
	case errors.Is(err, store.ErrRecordingBusy):
		writeErr(w, 409, "busy")
		return
	case errors.Is(err, store.ErrCardQuota):
		writeErr(w, 507, "quota")
		return
	case err != nil:
		storeErr(w, err)
		return
	}
	s.announce(r, it)
	if q.To != "card" {
		if updated, e := s.st.MediaByID(ctx, m.Workspace.ID, id); e == nil {
			s.announce(r, updated)
		}
	}
	if it.CardVideo || q.To == "card" {
		s.jobs.placeMedia(id)
		ws := m.Workspace.ID
		if q.To == "card" {
			ws = 0
		}
		if s.derives("mprep") && (!it.Poster || it.Stream == "") {
			s.jobs.addMedia(ws, id, "mprep")
		} else if s.derives("mstream") && !it.LowCopy {
			s.jobs.addMedia(ws, id, "mstream")
		}
	}
	w.WriteHeader(204)
}

package server

import (
	"net/http"

	"github.com/stronk-dev/akkoord/internal/store"
)

// A Mededeling for the band and muting (store/announce.go, DESIGN §10.8).
//
//	POST /api/convs/{id}/messages  {text, announce: true}: 429 {next} within the brake
//	PUT  /api/convs/{id}/muted     {muted}: this channel, for me
//	GET  /api/talk/muted           {muted}: the talk of this band, for me
//	PUT  /api/talk/muted           {muted}

func (s *server) announceRoutes(mux *http.ServeMux) {
	mux.Handle("PUT /api/convs/{id}/muted", s.auth(s.muteConv))
	mux.Handle("GET /api/talk/muted", s.auth(s.talkMuted))
	mux.Handle("PUT /api/talk/muted", s.auth(s.talkMuted))
}

// withAnnounce sets c.Announce for who may post a Mededeling in c.
func (s *server) withAnnounce(r *http.Request, m store.Member, c *store.Conv) {
	if store.CanAnnounce(*c, m) {
		next := s.st.NextAnnounce(r.Context(), m)
		c.Announce = &next
	}
}

func (s *server) muteConv(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Muted *bool `json:"muted"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.Muted == nil {
		writeErr(w, http.StatusBadRequest, "muted required")
		return
	}
	m := member(r)
	if err := s.st.SetConvMuted(r.Context(), m, id, *req.Muted); err != nil {
		storeErr(w, err)
		return
	}
	s.pingNotices(r, []int64{m.ID}) // the dots
	writeJSON(w, http.StatusOK, map[string]bool{"muted": *req.Muted})
}

func (s *server) talkMuted(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	if r.Method == http.MethodPut {
		var req struct {
			Muted *bool `json:"muted"`
		}
		if !readJSON(w, r, &req) {
			return
		}
		if req.Muted == nil {
			writeErr(w, http.StatusBadRequest, "muted required")
			return
		}
		if err := s.st.SetTalkMuted(r.Context(), m, *req.Muted); err != nil {
			storeErr(w, err)
			return
		}
		s.pingNotices(r, []int64{m.ID})
		writeJSON(w, http.StatusOK, map[string]bool{"muted": *req.Muted})
		return
	}
	muted, err := s.st.TalkMuted(r.Context(), m)
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"muted": muted})
}

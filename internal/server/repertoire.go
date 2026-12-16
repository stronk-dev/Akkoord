package server

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Repertoire answers (store/repertoire.go, DESIGN §10.12, UX §4y): the
// band's opt-in and a person's own list. The fractions themselves ride on
// the answers that already exist (invaller results, prikbord reactions,
// samen spelen) as "knows": {known, of}, nothing more. Lid and invaller
// only (not on aanhangRoutes); switching the band setting is a lid's.
//
//	GET    /api/band/repertoire              the setting and the band's own list in numbers
//	PUT    /api/band/repertoire   {on}       lid
//	GET    /api/me/repertoire                my own list (Nummers die ik ken), its state, may I
//	POST   /api/me/repertoire     {songs: [{title, artist}]}   add (pasted or one)
//	DELETE /api/me/repertoire/{id}           remove one
//	DELETE /api/me/repertoire                remove all

func (s *server) repertoireRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/band/repertoire", s.auth(s.getBandRepertoire))
	mux.Handle("PUT /api/band/repertoire", s.auth(s.putBandRepertoire))
	mux.Handle("GET /api/me/repertoire", s.auth(s.getTunebook))
	mux.Handle("POST /api/me/repertoire", s.auth(s.addTunes))
	mux.Handle("DELETE /api/me/repertoire/{id}", s.auth(s.deleteTune))
	mux.Handle("DELETE /api/me/repertoire", s.auth(s.deleteTunes))
}

func (s *server) getBandRepertoire(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	writeJSON(w, http.StatusOK, map[string]any{"info": s.st.RepertoireInfoOf(r.Context(), m.Workspace.ID), "lid": m.Tier == store.TierLid})
}

func (s *server) putBandRepertoire(w http.ResponseWriter, r *http.Request) {
	var req struct {
		On bool `json:"on"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	m := member(r)
	if err := s.st.SetRepertoire(r.Context(), m.Workspace.ID, req.On); err != nil {
		serverErr(w, err)
		return
	}
	s.hub.publish(m.Workspace.ID, liveEvent{Type: "changed", Topic: "band"})
	s.getBandRepertoire(w, r)
}

// tuneMay: may m keep a list? Not for someone marked jonger dan 16: they
// are never compared, so the list would only be data kept for nothing.
func (s *server) tuneMay(r *http.Request) prikCan {
	if s.st.MinorAccount(r.Context(), member(r).Account) {
		return refuse("minor", "Dit kan niet vanuit dit account.")
	}
	return prikCan{OK: true}
}

func (s *server) getTunebook(w http.ResponseWriter, r *http.Request) {
	ctx, m := r.Context(), member(r)
	songs, err := s.st.Tunebook(ctx, m.Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	pending, from := s.st.TunebookState(ctx, m.Account)
	writeJSON(w, http.StatusOK, map[string]any{"songs": songs, "pending": pending, "from": from, "max": store.TunebookMax,
		"can": s.tuneMay(r), "min_list": store.RepertoireMinList, "min_shown": store.RepertoireMinOverlap})
}

func (s *server) addTunes(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Songs []store.TuneIn `json:"songs"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if c := s.tuneMay(r); !c.OK {
		prikRefused(w, c)
		return
	}
	if len(req.Songs) == 0 || len(req.Songs) > store.TunebookMax {
		writeErr(w, http.StatusBadRequest, "1 to "+strconv.Itoa(store.TunebookMax)+" songs")
		return
	}
	added, dupes, bad, err := s.st.AddTunes(r.Context(), member(r).Account, req.Songs)
	if errors.Is(err, store.ErrFull) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "full", "code": "full", "message": "Je lijst is vol (" + strconv.Itoa(store.TunebookMax) + " nummers). Haal er eerst een paar af."})
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]int{"added": added, "dupes": dupes, "bad": bad})
}

func (s *server) deleteTune(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	if err := s.st.DeleteTune(r.Context(), member(r).Account, id); err != nil {
		storeErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) deleteTunes(w http.ResponseWriter, r *http.Request) {
	if err := s.st.DeleteTune(r.Context(), member(r).Account, 0); err != nil {
		serverErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

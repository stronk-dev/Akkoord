package server

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Takes for the band (docs/TAKES.md): publish batches ("sessies") and the
// band's reference take per song. Everything here is filtered by what the
// viewer may see (store: visibleSQL, visibility 'band' for references); a
// batch never names its source.

func (s *server) sessionRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/sessies", s.auth(s.recEnabled(s.listBatches)))
	mux.Handle("GET /api/sessies/{id}", s.auth(s.recEnabled(s.getBatch)))
	mux.Handle("POST /api/sessies/{id}/seen", s.auth(s.recEnabled(s.seenBatch)))
	mux.Handle("GET /api/recordings/judge", s.auth(s.recEnabled(s.getJudge)))
	mux.Handle("PUT /api/recordings/judge", s.auth(s.recEnabled(s.rateTake)))
	mux.Handle("PUT /api/recordings/judge/progress", s.auth(s.recEnabled(s.judgeProgress)))
	mux.Handle("GET /api/recordings/refs", s.auth(s.recEnabled(s.listRefs)))
	mux.Handle("PUT /api/recordings/refs", s.auth(s.recEnabled(s.setRef)))
	mux.Handle("DELETE /api/recordings/refs", s.auth(s.recEnabled(s.clearRef)))
}

func (s *server) listBatches(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	bs, err := s.st.Batches(r.Context(), m.Workspace.ID, m.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, bs)
}

func (s *server) getBatch(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	m := member(r)
	b, err := s.st.BatchOf(r.Context(), m.Workspace.ID, m.ID, id)
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, b)
}

// seenBatch: opening a sessie marks its takes and its notice read.
func (s *server) seenBatch(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	m := member(r)
	if err := s.st.SeenBatch(r.Context(), m, id); err != nil {
		storeErr(w, err)
		return
	}
	s.st.SeenBatchNotices(r.Context(), m, id)
	s.hub.publishMembers([]int64{m.ID}, liveEvent{Type: "changed", Topic: "notices", Client: clientID(r)})
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) listRefs(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	song, _ := strconv.ParseInt(r.URL.Query().Get("song"), 10, 64)
	refs, err := s.st.SongRefs(r.Context(), m.Workspace.ID, m.ID, song)
	if err != nil {
		serverErr(w, err)
		return
	}
	out := make([]store.SongRef, 0, len(refs))
	for _, x := range refs {
		out = append(out, x)
	}
	writeJSON(w, http.StatusOK, out)
}

// setRef: any lid makes a take the band's reference for its song.
func (s *server) setRef(w http.ResponseWriter, r *http.Request) {
	var q struct {
		Song      int64  `json:"song"`
		Recording int64  `json:"recording"`
		Chapter   string `json:"chapter"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	m := member(r)
	err := s.st.SetSongRef(r.Context(), m, q.Song, q.Recording, q.Chapter)
	switch {
	case errors.Is(err, store.ErrForbidden):
		writeErr(w, http.StatusForbidden, "only band members pick the reference")
		return
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusBadRequest, "not a take of that song the band sees")
		return
	case err != nil:
		serverErr(w, err)
		return
	}
	s.refChanged(r)
	s.listRefsFor(w, r, q.Song)
}

func (s *server) clearRef(w http.ResponseWriter, r *http.Request) {
	song, err := strconv.ParseInt(r.URL.Query().Get("song"), 10, 64)
	if err != nil || song <= 0 {
		writeErr(w, http.StatusBadRequest, "song required")
		return
	}
	if err := s.st.ClearSongRef(r.Context(), member(r), song); err != nil {
		storeErr(w, err)
		return
	}
	s.refChanged(r)
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) listRefsFor(w http.ResponseWriter, r *http.Request, song int64) {
	m := member(r)
	refs, err := s.st.SongRefs(r.Context(), m.Workspace.ID, m.ID, song)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, refs[song])
}

// refChanged tells the band (a reference is always a recording the whole band sees).
func (s *server) refChanged(r *http.Request) {
	m := member(r)
	s.hub.publishTo(m.Workspace.ID, liveEvent{Type: "changed", Topic: "recordings", Path: "/api/recordings/refs", Member: m.ID, By: m.DisplayName, Client: clientID(r)}, nil)
}

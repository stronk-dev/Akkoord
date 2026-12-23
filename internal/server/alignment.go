package server

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/stronk-dev/akkoord/internal/store"
)

func (s *server) alignmentRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/songs/{id}/alignments", s.auth(s.alignments))
	mux.Handle("PUT /api/songs/{id}/alignments", s.auth(s.alignments))
	mux.Handle("GET /api/songs/{id}/alignments/history", s.auth(s.alignmentHistory))
}

func alignmentScope(w http.ResponseWriter, r *http.Request) (int64, int64, bool) {
	id, ok := pathID(w, r)
	if !ok {
		return 0, 0, false
	}
	var version int64
	if v := r.URL.Query().Get("version"); v != "" {
		var err error
		if version, err = strconv.ParseInt(v, 10, 64); err != nil || version < 0 {
			writeErr(w, 400, "invalid version")
			return 0, 0, false
		}
	}
	return id, version, true
}

func (s *server) alignments(w http.ResponseWriter, r *http.Request) {
	song, version, ok := alignmentScope(w, r)
	if !ok {
		return
	}
	m := member(r)
	if r.Method == http.MethodGet {
		list, err := s.st.Alignments(r.Context(), m, song, version)
		if err != nil {
			storeErr(w, err)
			return
		}
		if list.Automatic && !s.alignRuns() {
			list.Automatic = false
			list.Reason = "server"
		}
		writeJSON(w, 200, list)
		return
	}
	// Nobody hears of a failed save. A saved one is announced to those who
	// can see that timing (alignmentAudience): even the existence of someone's
	// private recording or draft belongs to that person.
	liveAudience(w, func(int64) bool { return false })
	var req struct {
		Source    string `json:"source"`
		Rev       *int64 `json:"rev"`
		SongRev   int64  `json:"song_rev"`
		Signature string `json:"signature"`
		Blocks    []struct {
			Seq   *int       `json:"seq"`
			Start *float64   `json:"start"`
			Lines []*float64 `json:"lines"`
			Ends  []*float64 `json:"ends"`
		} `json:"blocks"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.Source == "" || req.Rev == nil || *req.Rev < 0 || req.SongRev < 1 || req.Signature == "" || req.Blocks == nil {
		writeErr(w, 400, "source, base, sheet, signature and blocks required")
		return
	}
	edit := store.AlignmentEdit{Source: req.Source, Rev: *req.Rev, SongRev: req.SongRev, Signature: req.Signature, Blocks: []store.AlignmentBlock{}}
	for _, b := range req.Blocks {
		if b.Seq == nil || b.Start == nil {
			writeErr(w, 400, "block sequence and start required")
			return
		}
		v := store.AlignmentBlock{Seq: *b.Seq, Start: *b.Start}
		for _, n := range b.Lines {
			if n == nil {
				writeErr(w, 400, "invalid line")
				return
			}
			v.Lines = append(v.Lines, *n)
		}
		for _, n := range b.Ends {
			if n == nil {
				writeErr(w, 400, "invalid end")
				return
			}
			v.Ends = append(v.Ends, *n)
		}
		edit.Blocks = append(edit.Blocks, v)
	}
	out, err := s.st.SaveAlignment(r.Context(), m, song, version, edit)
	switch {
	case errors.Is(err, store.ErrStale):
		writeJSON(w, 409, map[string]any{"error": "stale", "current": out})
	case err != nil:
		storeErr(w, err)
	default:
		s.alignmentAudience(w, r, out)
		writeJSON(w, 200, out)
	}
}

// alignmentAudience announces a saved timing to the members who can see it,
// so a follower's Meespelen moves to the new clock without a reload: a link
// on the band's sheet to the band, a take's timing to those who may hear the
// take, a private round's own draft only to the author's other pages.
func (s *server) alignmentAudience(w http.ResponseWriter, r *http.Request, a store.Alignment) {
	m := member(r)
	switch {
	case a.Private:
		liveAudience(w, func(id int64) bool { return id == m.ID })
	case a.Recording != 0:
		rec, err := s.st.Recording(r.Context(), m.Workspace.ID, a.Recording)
		if err != nil {
			return // keep the default: nobody
		}
		liveAudience(w, s.audienceOf(r.Context(), m.Workspace.ID, rec))
	default:
		liveAudience(w, nil)
	}
}

func (s *server) alignmentHistory(w http.ResponseWriter, r *http.Request) {
	song, version, ok := alignmentScope(w, r)
	if !ok {
		return
	}
	source := r.URL.Query().Get("source")
	if source == "" {
		writeErr(w, 400, "source required")
		return
	}
	var before int64
	if v := r.URL.Query().Get("before"); v != "" {
		var err error
		if before, err = strconv.ParseInt(v, 10, 64); err != nil || before < 1 {
			writeErr(w, 400, "invalid cursor")
			return
		}
	}
	items, err := s.st.AlignmentHistory(r.Context(), member(r), song, version, source, before)
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"items": items})
}

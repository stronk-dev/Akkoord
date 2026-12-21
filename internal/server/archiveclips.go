package server

import (
	"net/http"

	"github.com/stronk-dev/akkoord/internal/store"
)

func (s *server) archiveClips(w http.ResponseWriter, r *http.Request) {
	it, v, ok := s.item(w, r)
	if !ok {
		return
	}
	if !s.mview(v, it).CanClip {
		storeErr(w, store.ErrNotFound)
		return
	}
	ctx, account := r.Context(), member(r).Account
	if r.Method == http.MethodGet {
		moments, err := s.st.LiveMoments(ctx, it.SourceStream, account)
		if err != nil {
			serverErr(w, err)
			return
		}
		marks := []int64{}
		for _, m := range moments {
			at := m.From - it.TakenAt
			if m.From == m.To && at >= 0 && at < int64(it.Duration*1000) {
				marks = append(marks, at)
			}
		}
		writeJSON(w, 200, map[string]any{"marks": marks})
		return
	}
	var m store.LiveMoment
	if !readJSON(w, r, &m) {
		return
	}
	if err := s.st.SaveArchiveSelection(ctx, it, account, m); err != nil {
		storeErr(w, err)
		return
	}
	w.WriteHeader(http.StatusAccepted)
}

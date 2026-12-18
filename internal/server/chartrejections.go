package server

import (
	"net/http"
	"strings"
)

// chartRejections: the chord charts the band turned down for a song (P28).
// "Klopt niet" holds for the whole band, so every member sees the chart as
// "Eerder afgewezen" and it ranks last in the chord search.
//
//	GET    /api/songs/{id}/chart-rejections            [{chart, by, at}]
//	POST   /api/songs/{id}/chart-rejections {chart}    turn a chart down
//	DELETE /api/songs/{id}/chart-rejections {chart}    take it back (undo)
func (s *server) chartRejections(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	m := member(r)
	ws := m.Workspace.ID
	if r.Method != http.MethodGet {
		var req struct {
			Chart string `json:"chart"`
		}
		if !readJSON(w, r, &req) {
			return
		}
		chart := strings.TrimSpace(req.Chart)
		if !chartID(chart) {
			writeErr(w, http.StatusBadRequest, "chart id")
			return
		}
		var err error
		if r.Method == http.MethodPost {
			err = s.st.RejectChart(r.Context(), ws, id, m.ID, chart)
		} else {
			err = s.st.UnrejectChart(r.Context(), ws, id, chart)
		}
		if err != nil {
			storeErr(w, err)
			return
		}
	}
	list, err := s.st.ChartRejections(r.Context(), ws, id)
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

// chartID: an open-dataset chart id as the chord search returns it (a
// Chordonomicon row number or a ChoCo id), never free text.
func chartID(s string) bool {
	if s == "" || len(s) > 100 {
		return false
	}
	for _, c := range s {
		if !(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || strings.ContainsRune("_-./:", c)) {
			return false
		}
	}
	return true
}

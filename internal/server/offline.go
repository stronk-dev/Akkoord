package server

import "net/http"

// offlineIndex scopes every refresh to a full member's band. Return just
// event references, so distant rehearsals can also get their agenda without
// a multi-year planner query. No song bodies or conversations travel here.
func (s *server) offlineIndex(w http.ResponseWriter, r *http.Request) {
	from := r.URL.Query().Get("from")
	if !validDay(from) {
		writeErr(w, 400, "invalid day")
		return
	}
	ws := member(r).Workspace.ID
	heads, err := s.st.OfflineHeads(r.Context(), ws, member(r).ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	upcoming, err := s.st.AllEvents(r.Context(), ws, from)
	if err != nil {
		serverErr(w, err)
		return
	}
	events := []map[string]any{}
	for _, e := range upcoming {
		if e.State != "geschrapt" {
			events = append(events, map[string]any{"id": e.ID, "kind": e.Kind, "day": e.Day, "setlist": e.Setlist})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"songs": heads, "events": events})
}

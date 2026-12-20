package server

import (
	"net/http"

	"github.com/stronk-dev/akkoord/internal/store"
)

func (s *server) gear(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	ctx := r.Context()
	if r.Method == http.MethodPost {
		var q store.GearChange
		if !readJSON(w, r, &q) {
			return
		}
		if err := s.st.ChangeGear(ctx, m, q); err != nil {
			storeErr(w, err)
			return
		}
		// Invalidate only the owning band's full members. No equipment details
		// are sent through presence, spaces, room calendars or push.
		if people, err := s.st.Members(ctx, m.Workspace.ID); err == nil {
			var ids []int64
			for _, p := range people {
				if tierMay(p.Tier, ruleBeheer) {
					ids = append(ids, p.ID)
				}
			}
			s.hub.publishMembers(ids, liveEvent{Type: "changed", Topic: "gear", Client: clientID(r)})
		}
		writeJSON(w, 200, map[string]bool{"ok": true})
		return
	}
	b, err := s.st.Gear(ctx, m)
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, 200, b)
}

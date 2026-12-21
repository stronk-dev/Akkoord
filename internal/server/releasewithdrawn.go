package server

import (
	"net/http"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The release and all media remain unavailable after withdrawal.
// Only people reached by the original publication can see this short
// explanation. Cancelled schedules have no sent-at timestamp.
func (s *server) withdrawnRelease(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	m, ctx := member(r), r.Context()
	c, err := s.loadRelease(ctx, m, id)
	x := c.x
	if err != nil || x.State != "withdrawn" || x.ModHidden || x.ToldAt == 0 && c.tier != store.TierLid {
		writeErr(w, 404, "not found")
		return
	}
	// Check the remaining source and current blocks and audience without
	// issuing the audio capability that a live release would carry.
	x.State = "live"
	if !s.st.ReleaseShownTo(ctx, m.Account, c.tier, x) || x.Band != 0 && s.st.ModHidden(ctx, "band", x.Band) {
		writeErr(w, 404, "not found")
		return
	}
	name := c.card.Name
	if x.Band != 0 {
		band, e := s.st.Band(ctx, x.Band)
		if e != nil {
			writeErr(w, 404, "not found")
			return
		}
		name = band.Name
	}
	if c.tier != store.TierLid {
		writeJSON(w, 200, map[string]any{"band": x.Band, "card": c.card.ID, "band_name": name, "state": "withdrawn"})
		return
	}
	v := s.releaseOut(ctx, c, name)
	v.CoverURL = ""
	v.Gone = false
	v.Credits = s.st.Credits(ctx, id, m.Account, true)
	v.Links = s.st.ReleaseLinks(ctx, id)
	writeJSON(w, 200, v)
}

package server

import "net/http"

// A band that waits for the admin (A2 M36, band leader's decision 25 Dec
// 2026, "Alvast klaarzetten, privé"): whoever asked for it sets it up while
// the request waits, songs, a set and the first date, and it stays private.
// Every way out of the band is closed until the approval: invites and the
// group links of a date or a vote, share links and personal links, the band
// page, releases and public media, live, the Scene profile, connections and
// spaces. The store closes the same doors behind the routes (Invite,
// GrowthRefused, MayPublic). A refusal answers 403 {draft: true}.
var draftGate = gateMux([]string{
	// Invites, seats and the group links for the band's chat.
	"POST /api/invites", "POST /api/crew/seats", "POST /api/members/{id}/seat-claim",
	"GET /api/planner/events/{id}/link", "GET /api/threads/{id}/link",
	// Share links and personal links.
	"POST /api/songs/{id}/share", "POST /api/sheets/{id}/share", "POST /api/stageplot/links",
	"POST /api/planner/events/{id}/briefs", "POST /api/planner/rounds/{id}/personal",
	"POST /api/setlists/{id}/lesbrief", "POST /api/band/releases/secret-links/{id}",
	"POST /api/spotify/playlist/share",
	// Public: the band page, releases, published takes and media.
	"PUT /api/band/page", "PUT /api/band/page/name", "PUT /api/band/page/gigs/{id}", "PUT /api/band/page/takes/{id}",
	"POST /api/band/releases", "POST /api/recordings/{id}/publish", "PUT /api/media/{id}/public",
	// Live: a stream, a camera link, a kijklink.
	"POST /api/live/streams", "POST /api/live/sessions", "POST /api/live/events/{id}/cameras", "POST /api/live/events/{id}/kijklinks",
	// The Scene: the band's profile, connections to other bands, spaces.
	"PUT /api/directory/profile", "PUT /api/rust/directory", "POST /api/connections", "POST /api/spaces", "POST /api/spaces/{id}/invites",
})

// draftRefused: the band of m waits as a draft and r is a way out (draftGate).
func (s *server) draftRefused(w http.ResponseWriter, r *http.Request, ws int64) bool {
	if !gateHas(draftGate, r) || !s.st.Draft(r.Context(), ws) {
		return false
	}
	writeJSON(w, http.StatusForbidden, map[string]any{"error": "this band waits for the server admin's approval", "draft": true})
	return true
}

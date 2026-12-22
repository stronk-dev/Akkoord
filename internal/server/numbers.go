package server

import (
	"net/http"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The owner's own numbers (DESIGN §7.0.5, U29, E17): the follower total,
// for the band's lids (and a musician for their own channel), never who.
//
//	GET /api/band/numbers → {followers}
//	GET /api/me/numbers   → {followers}
//
// Plays are not counted and not shown (E17). The earlier counter took a
// file request from its first byte as a play: an automatic podcast or
// offline download, a page that preloads the file and a listener who came
// back an hour later all counted, so its total claimed listening it could
// not prove. Counts return only under the rule in DESIGN §7.0.5 (one real
// listen once per person); release_plays stays in the schema, unread.

func (s *server) numbersRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/band/numbers", s.auth(s.bandNumbers))
}

type ownerNumbers struct {
	Followers int `json:"followers"`
}

func (s *server) bandNumbers(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	if !tierMay(m.Tier, ruleBeheer) { // invallers and aanhang never see counts
		writeErr(w, http.StatusForbidden, "forbidden")
		return
	}
	writeJSON(w, http.StatusOK, ownerNumbers{Followers: s.st.FollowerTotal(r.Context(), m.Workspace.ID)})
}
func (s *server) cardNumbers(w http.ResponseWriter, r *http.Request) {
	ctx, acct := r.Context(), member(r).Account
	writeJSON(w, http.StatusOK, ownerNumbers{Followers: len(s.st.Followers(ctx, store.FollowOwner{Card: acct}))})
}

// servePlay serves release c's audio. acct: the signed-in listener's
// account (0 on the public routes). Nothing is counted (see above).
func (s *server) servePlay(w http.ResponseWriter, r *http.Request, c releaseCtx, acct int64) {
	if c.video.ID != 0 {
		s.serveReleaseSound(w, r, c, false)
		return
	}
	if acct != 0 && r.URL.Query().Get("v") == "rlow" && s.releaseCopy(w, r, c, true) {
		return
	}
	if c.x.Account != 0 {
		s.serveCardRec(w, r, personalSample{CardRecording: c.take}, false)
		return
	}
	s.serveTakeFile(w, r, c.rec)
}

package server

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/stronk-dev/akkoord/internal/store"
)

// "Nog eens samen spelen?" (store/samen.go, DESIGN §7.0.3). Everything acts
// for the signed-in person (the account), whichever band is in the URL.
//
//	PUT  /api/scene/events/{id}/samen/{member}          {tick?, hidden?}  my private tick; my own hint
//	POST /api/scene/events/{id}/samen/{member}/contact  {text}            a mutual pair gets in touch
//
// The event page (GET /api/scene/events/{id}) carries "samen" for a player:
// {open, closes, people}. A one-sided tick is never visible to the other
// person, nor countable: every answer about someone else is the same
// whether or not they ticked, until both did.

func (s *server) samenRoutes(mux *http.ServeMux) {
	mux.Handle("PUT /api/scene/events/{id}/samen/{member}", s.auth(s.putSamen))
	mux.Handle("POST /api/scene/events/{id}/samen/{member}/contact", s.auth(s.samenContact))
}

// samenView is the card on the event page.
type samenView struct {
	Open   bool                `json:"open"`
	Closes string              `json:"closes,omitempty"` // the last day to tick (YYYY-MM-DD)
	People []store.SamenPerson `json:"people"`
}

// samenCard: the card for a player of e (nil: nothing to show). While the
// round is open, everyone they shared a line-up with; after, only the
// mutual ones (to get in touch or hide the hint).
func (s *server) samenCard(r *http.Request, v sceneView) *samenView {
	if !v.participant() {
		return nil
	}
	ctx := r.Context()
	if told, _ := s.st.PrepareSamen(ctx, v.e); len(told) > 0 {
		s.pushNotices(told)
	}
	ppl, err := s.st.SamenPeople(ctx, v.e, member(r).Account)
	if err != nil || len(ppl) == 0 {
		return nil
	}
	out := &samenView{Open: store.SamenOpen(v.e.Day, s.now()), People: ppl}
	if _, c, ok := store.SamenWindow(v.e.Day); ok {
		out.Closes = c.AddDate(0, 0, -1).Format("2006-01-02")
	}
	if !out.Open {
		kept := []store.SamenPerson{}
		for _, p := range ppl {
			if p.Mutual {
				kept = append(kept, p)
			}
		}
		if len(kept) == 0 {
			return nil
		}
		out.People = kept
	}
	return out
}

// pushNotices: the bell of these accounts changed.
func (s *server) pushNotices(accts []int64) {
	for _, a := range accts {
		s.hub.publishAccount(a, liveEvent{Type: "changed", Topic: "notices"})
	}
}

// samenTarget: the event (seen as a player) and the member in the path.
func (s *server) samenTarget(w http.ResponseWriter, r *http.Request) (sceneView, int64, bool) {
	v, ok := s.scene(w, r)
	if !ok {
		return v, 0, false
	}
	mem, err := strconv.ParseInt(r.PathValue("member"), 10, 64)
	if err != nil || !v.participant() {
		writeErr(w, http.StatusNotFound, "not found")
		return v, 0, false
	}
	return v, mem, true
}

func samenErr(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, store.ErrForbidden):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "the round is closed", "closed": true})
	case errors.Is(err, store.ErrConflict):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "already mutual", "mutual": true})
	case errors.Is(err, store.ErrBlocked):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "your bands blocked each other", "band_blocked": true})
	default:
		storeErr(w, err)
	}
}

// putSamen {tick?, hidden?}: my tick (only while the round is open; a
// mutual one stays) and, for a mutual pair, whether I see the hint. The
// answer is about me only: {ticked, mutual}; mutual is true only when both
// ticked.
func (s *server) putSamen(w http.ResponseWriter, r *http.Request) {
	v, mem, ok := s.samenTarget(w, r)
	if !ok {
		return
	}
	var req struct {
		Tick   *bool `json:"tick"`
		Hidden *bool `json:"hidden"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.Tick == nil && req.Hidden == nil {
		writeErr(w, http.StatusBadRequest, "tick or hidden")
		return
	}
	ctx := r.Context()
	acct := member(r).Account
	if req.Tick != nil {
		if *req.Tick && s.st.FrozenUntil(ctx, acct) != 0 {
			reachErr(w, errFrozen)
			return
		}
		mu, err := s.st.SamenTick(ctx, v.e, acct, mem, *req.Tick)
		if err != nil {
			samenErr(w, err)
			return
		}
		if mu != nil {
			s.pushNotices([]int64{mu.A, mu.B})
			ev := liveEvent{Type: "changed", Topic: "scene", Path: "/api/scene/events/" + strconv.FormatInt(v.e.ID, 10)}
			s.hub.publishAccount(mu.B, ev)
		}
	}
	if req.Hidden != nil {
		if err := s.st.SamenHide(ctx, v.e, acct, mem, *req.Hidden); err != nil {
			samenErr(w, err)
			return
		}
	}
	ppl, _ := s.st.SamenPeople(ctx, v.e, acct)
	for _, p := range ppl {
		if p.Member == mem {
			writeJSON(w, http.StatusOK, p)
			return
		}
	}
	writeErr(w, http.StatusNotFound, "not found")
}

// samenContact {text}: a mutual pair gets in touch. No request step: both
// already said yes. A space between their bands opens (or one they share is
// used) with text as the first message. Answers {space, conv, band}: the
// space, its Algemeen and the slug of my band at the event, to open it there.
func (s *server) samenContact(w http.ResponseWriter, r *http.Request) {
	v, mem, ok := s.samenTarget(w, r)
	if !ok {
		return
	}
	var req struct {
		Text string `json:"text"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	text, ok := cleanText(req.Text, store.ContactMax)
	if !ok {
		writeErr(w, http.StatusBadRequest, "text required")
		return
	}
	ctx := r.Context()
	acct := member(r).Account
	if s.st.FrozenUntil(ctx, acct) != 0 {
		reachErr(w, errFrozen)
		return
	}
	if hasLink(text) && !s.allowReach(w, r, 0, "link") {
		return
	}
	space, err := s.st.SamenContact(ctx, v.e, acct, mem, text)
	if err != nil {
		samenErr(w, err)
		return
	}
	mine, _, _, _, _ := s.st.SamenTarget(ctx, v.e, acct, mem)
	var slug string
	s.st.DB.QueryRowContext(ctx, `SELECT coalesce(w.slug, '') FROM members m JOIN workspaces w ON w.id = m.workspace_id WHERE m.id = ?`, mine).Scan(&slug)
	bands, _ := s.st.SpaceBands(ctx, space)
	ev := liveEvent{Type: "changed", Topic: "spaces", Path: "/api/spaces/" + strconv.FormatInt(space, 10)}
	for _, b := range bands {
		s.hub.publish(b, ev)
		s.hub.publish(b, liveEvent{Type: "changed", Topic: "notices"})
	}
	var conv int64 // its Algemeen, where the message is
	s.st.DB.QueryRowContext(ctx, `SELECT id FROM conversations WHERE space_id = ? AND kind = 'channel' AND archived_at IS NULL ORDER BY id LIMIT 1`, space).Scan(&conv)
	writeJSON(w, http.StatusOK, map[string]any{"space": space, "conv": conv, "band": slug})
}

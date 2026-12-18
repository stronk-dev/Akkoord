package server

import (
	"errors"
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Aanhang worden (DESIGN §10.2, docs/PERSONAS.md §2.4): the public band
// page (/p/{slug}) links to the app's /aanhang/{slug}, where a visitor asks
// to join that band as aanhang. They become a member waiting for approval
// (tier wacht, store.RequestAanhang) and every lid gets the approval notice;
// one lid approves or rejects in Band → Leden, as for an invite that waits.
// The waiting person may withdraw (POST /api/band/leave). Signed in, the
// request joins the account; signed out, it makes a new account and signs
// this browser in (it can do nothing of the band until a lid approves).
//
// The same guards as Band aanvragen (bandrequests.go): a proof of work,
// a minimum time, a honeypot, perClient requests per client a day (its own
// guard), at most store.FanOpenMax waiting per band, length caps (name 40,
// note 300), and the server's pause on joining and the band's growth limit.
// No enumeration: any band without a public page answers 404 like an
// unknown one, after the proof of work.
//
//	GET  /api/fan-requests/form?band=slug  {open, band, bits, challenge, min_seconds, name?, member?}
//	POST /api/fan-requests {band, challenge, nonce, name, note, website, age16}
//	                                       200 the person as /api/me (waiting); 409 {member}; 429 {busy|rate}

func (s *server) fanRoutes(mux *http.ServeMux, lim *rateLimit) {
	mux.HandleFunc("GET /api/fan-requests/form", lim.wrap(s.fanForm))
	mux.HandleFunc("POST /api/fan-requests", s.postFanRequest)
}

// fanBand: the band behind slug when its public page is shown (0 otherwise).
func (s *server) fanBand(r *http.Request, slug string) (int64, string) {
	if s.publicOff || !validSlug(slug) {
		return 0, ""
	}
	ws, err := s.st.PublicBand(r.Context(), slug)
	if err != nil || !s.st.MayPublic(r.Context(), ws) {
		return 0, ""
	}
	if p, err := s.st.BandPageOf(r.Context(), ws); err != nil || !p.Public.On {
		return 0, ""
	}
	b, err := s.st.Band(r.Context(), ws)
	if err != nil {
		return 0, ""
	}
	return ws, b.Name
}

// fanClosed: why band ws takes no requests now ("" = open).
func (s *server) fanClosed(r *http.Request, ws int64) string {
	if on, msg := s.st.Paused(r.Context(), store.PauseJoin); on {
		if msg != "" {
			return msg
		}
		return "Aanmelden is op deze server even gesloten."
	}
	if reason, err := s.st.GrowthRefused(r.Context(), ws); err == nil && reason != "" {
		return "Deze band neemt nu geen nieuwe mensen aan."
	}
	if s.st.InviteReview(r.Context(), ws) {
		return "Deze band neemt nu geen nieuwe mensen aan."
	}
	return ""
}

func (s *server) fanForm(w http.ResponseWriter, r *http.Request) {
	slug := r.URL.Query().Get("band")
	ws, name := s.fanBand(r, slug)
	if ws == 0 {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	closed := s.fanClosed(r, ws)
	n := s.st.PowBits(r.Context())
	out := map[string]any{"open": closed == "", "message": closed, "band": name, "slug": slug, "bits": n, "challenge": s.challenge(n),
		"min_seconds": int(powMinAge.Seconds())}
	if acct := s.signedInAccount(r); acct != 0 {
		if ms, err := s.st.AccountMembers(r.Context(), acct); err == nil {
			for _, m := range ms {
				if out["name"] == nil {
					out["name"] = m.DisplayName
				}
				if m.Workspace.ID == ws {
					out["member"] = m.Tier // already in: the app opens the band
				}
			}
		}
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *server) postFanRequest(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Band      string `json:"band"`
		Challenge string `json:"challenge"`
		Nonce     string `json:"nonce"`
		Name      string `json:"name"`
		Note      string `json:"note"`
		Website   string `json:"website"` // the honeypot
		Age16     bool   `json:"age16"`   // "Ik ben 16 of ouder", needed for a new account
	}
	r.Body = http.MaxBytesReader(w, r.Body, 8<<10)
	if !readJSON(w, r, &req) {
		return
	}
	if !req.Age16 && s.signedInAccount(r) == 0 { // checked before the proof of work, as for Band aanvragen
		age16Err(w)
		return
	}
	if err := s.checkWork(req.Challenge, req.Nonce); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": err.Error(), "too_fast": errors.Is(err, errTooFast), "pow": true})
		return
	}
	if _, ok := s.admitRequest(w, r, &s.fanGuard, req.Challenge); !ok {
		return
	}
	if req.Website != "" { // a bot: looks fine, stores nothing
		writeJSON(w, http.StatusOK, map[string]any{"waiting": true})
		return
	}
	ws, _ := s.fanBand(r, req.Band)
	if ws == 0 {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	if msg := s.fanClosed(r, ws); msg != "" {
		writeJSON(w, http.StatusLocked, map[string]any{"error": "closed", "message": msg})
		return
	}
	name := cleanName(req.Name, 1000)
	note, _ := cleanText(strings.TrimSpace(req.Note), 10000)
	if name == "" {
		writeErr(w, http.StatusBadRequest, "name required")
		return
	}
	if utf8.RuneCountInString(name) > store.FanNameMax || utf8.RuneCountInString(note) > store.FanNoteMax {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "too long", "too_long": true})
		return
	}
	acct := s.signedInAccount(r)
	tok, id, err := s.st.RequestAanhang(r.Context(), ws, name, note, acct, req.Age16)
	switch {
	case errors.Is(err, store.ErrAlreadyMember):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "already a member", "member": true})
		return
	case errors.Is(err, store.ErrAge16):
		age16Err(w)
		return
	case errors.Is(err, store.ErrFanQueueFull):
		w.Header().Set("Retry-After", "3600")
		writeJSON(w, http.StatusTooManyRequests, map[string]any{"error": "too many waiting", "busy": true})
		return
	case err != nil:
		serverErr(w, err)
		return
	}
	if tok == "" {
		s.joinedBand(w, r, acct, id)
		return
	}
	s.signedIn(w, r, tok)
}

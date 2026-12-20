package server

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/stronk-dev/akkoord/internal/invite"
	"github.com/stronk-dev/akkoord/internal/store"
)

// Only authenticated handlers call this helper.
func sessionToken(r *http.Request) string {
	c, _ := r.Cookie(sessionCookie)
	return c.Value
}

// Store coarse labels only, never raw user agents or IP addresses.
func deviceLabel(ua string) string {
	browser := "Browser"
	switch {
	case strings.Contains(ua, "Edg/"):
		browser = "Edge"
	case strings.Contains(ua, "Firefox/"), strings.Contains(ua, "FxiOS/"):
		browser = "Firefox"
	case strings.Contains(ua, "Chrome/"), strings.Contains(ua, "CriOS/"):
		browser = "Chrome"
	case strings.Contains(ua, "Safari/"):
		browser = "Safari"
	}
	for _, system := range []string{"iPhone", "iPad", "Android", "Windows", "Macintosh", "Linux"} {
		if strings.Contains(ua, system) {
			return browser + " · " + system
		}
	}
	return browser
}

func (s *server) account(w http.ResponseWriter, r *http.Request) {
	a, err := s.st.Account(r.Context(), member(r).Account, sessionToken(r))
	if err != nil {
		serverErr(w, err)
		return
	}
	// How the person gets in without this device (store.SecondWay), and an
	// open return code (no new credential meanwhile).
	a.SecondWay = s.st.SecondWay(r.Context(), member(r).Account, sessionToken(r), s.mail.use(r.Context(), "recovery"))
	a.Recovering = s.st.Recovering(r.Context(), member(r).Account)
	writeJSON(w, 200, a)
}

func (s *server) revokeDevice(w http.ResponseWriter, r *http.Request) {
	acct := member(r).Account
	if err := s.st.RevokeDevice(r.Context(), acct, sessionToken(r), r.PathValue("ref")); err != nil {
		linkError(w, err)
		return
	}
	s.hub.disconnectAccount(acct)
	w.WriteHeader(204)
}

// previewRecovery drafts a phrase from the word list of the page's language
// (body {"lang"}), else of the browser's (Accept-Language), else English.
func (s *server) previewRecovery(w http.ResponseWriter, r *http.Request) {
	var req struct{ Lang string }
	if r.ContentLength != 0 {
		_ = json.NewDecoder(http.MaxBytesReader(w, r.Body, 256)).Decode(&req) // optional
	}
	lang := invite.Negotiate(req.Lang, r.Header.Get("Accept-Language"))
	phrase, err := s.st.DraftRecovery(r.Context(), member(r).Account, sessionToken(r), lang)
	if err != nil {
		linkError(w, err)
		return
	}
	writeJSON(w, 200, map[string]string{"phrase": phrase})
}

func readPhrase(w http.ResponseWriter, r *http.Request) string {
	var req struct{ Phrase string }
	r.Body = http.MaxBytesReader(w, r.Body, 1024)
	if !readJSON(w, r, &req) {
		return ""
	}
	if req.Phrase == "" {
		writeErr(w, 400, "missing phrase")
	}
	return req.Phrase
}

func (s *server) activateRecovery(w http.ResponseWriter, r *http.Request) {
	if s.recovering(w, r) {
		return
	}
	phrase := readPhrase(w, r)
	if phrase == "" {
		return
	}
	if err := s.st.ActivateRecovery(r.Context(), member(r).Account, sessionToken(r), phrase); err != nil {
		linkError(w, err)
		return
	}
	w.WriteHeader(204)
}

func (s *server) recoverAccount(w http.ResponseWriter, r *http.Request) {
	phrase := readPhrase(w, r)
	if phrase == "" {
		return
	}
	token, id, err := s.st.Recover(r.Context(), phrase)
	if errors.Is(err, store.ErrNotFound) {
		// Say which words are in no word list (a typo), never whether the rest matched.
		_, unknown := invite.PhraseLang(phrase)
		writeJSON(w, 404, map[string]any{"error": "link or request unavailable", "unknown": unknown})
		return
	}
	if err != nil {
		linkError(w, err)
		return
	}
	s.hub.disconnectAccount(id)
	s.signedIn(w, r, token)
}

func (s *server) mergeProof(w http.ResponseWriter, r *http.Request) {
	var req struct{ Into int64 }
	if !readJSON(w, r, &req) {
		return
	}
	code, err := s.st.MergeProof(r.Context(), member(r), sessionToken(r), req.Into)
	if err != nil {
		linkError(w, err)
		return
	}
	writeJSON(w, 200, map[string]string{"proof": code})
}

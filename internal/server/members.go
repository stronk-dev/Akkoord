package server

import (
	"errors"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/stronk-dev/akkoord/internal/store"
)

const inviteTTL = 14 * 24 * time.Hour

func cleanName(s string, max int) string {
	s = strings.Map(func(r rune) rune {
		if r < 0x20 || r == 0x7f {
			return -1
		}
		return r
	}, strings.TrimSpace(s))
	for utf8.RuneCountInString(s) > max {
		_, n := utf8.DecodeLastRuneInString(s)
		s = s[:len(s)-n]
	}
	return s
}

func (s *server) getInvite(w http.ResponseWriter, r *http.Request) {
	in, err := s.st.Invite(r.Context(), r.PathValue("token"))
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "invite invalid or expired")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, in)
}

func (s *server) join(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Token string `json:"token"`
		Name  string `json:"name"`
		Force bool   `json:"force"` // join as a new member even if the name exists
	}
	if !readJSON(w, r, &req) {
		return
	}
	name := cleanName(req.Name, 40)
	// Same name as a member: probably them on a new device. Warn first.
	if name != "" && !req.Force {
		taken, err := s.st.NameTaken(r.Context(), req.Token, name)
		if err != nil && !errors.Is(err, store.ErrNotFound) {
			serverErr(w, err)
			return
		}
		if taken {
			writeJSON(w, http.StatusConflict, map[string]any{"error": "name taken", "name_taken": true})
			return
		}
	}
	tok, pending, err := s.st.Join(r.Context(), req.Token, name)
	if errors.Is(err, store.ErrNameRequired) {
		writeErr(w, http.StatusBadRequest, "name required")
		return
	}
	if err != nil {
		linkError(w, err)
		return
	}
	if pending != nil {
		writeJSON(w, http.StatusAccepted, pending)
		return
	}
	s.signedIn(w, r, tok)
}

func (s *server) signedIn(w http.ResponseWriter, r *http.Request, tok string) {
	setSession(w, r, tok)
	m, _, err := s.st.SessionMemberRefresh(r.Context(), tok, deviceLabel(r.UserAgent()))
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, m)
}

func (s *server) getMe(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, member(r))
}

func (s *server) patchMe(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name string `json:"name"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	name := cleanName(req.Name, 40)
	if name == "" {
		writeErr(w, http.StatusBadRequest, "name required")
		return
	}
	m := member(r)
	if err := s.st.RenameMember(r.Context(), m.ID, name); err != nil {
		serverErr(w, err)
		return
	}
	m.DisplayName = name
	writeJSON(w, http.StatusOK, m)
}

func (s *server) logout(w http.ResponseWriter, r *http.Request) {
	if c, err := r.Cookie(sessionCookie); err == nil {
		s.st.DeleteSession(r.Context(), c.Value)
		s.hub.disconnect(member(r).ID)
	}
	clearSession(w, r)
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) listMembers(w http.ResponseWriter, r *http.Request) {
	ms, err := s.st.Members(r.Context(), member(r).Workspace.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, ms)
}

func (s *server) createInvite(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	link, err := s.st.CreateInvite(r.Context(), m.Workspace.ID, m.ID, inviteTTL)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"token": link.Token, "ref": link.Ref, "path": "/i/" + link.Token, "expires_in_days": int(inviteTTL.Hours() / 24)})
}

const deviceLinkTTL = 5 * time.Minute

// createDeviceLink lets a member log in on another device as themselves.
func (s *server) createDeviceLink(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	link, err := s.st.CreateDeviceLink(r.Context(), m.Workspace.ID, m.ID, deviceLinkTTL)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"token": link.Token, "ref": link.Ref, "path": "/d/" + link.Token, "expires_in_minutes": int(deviceLinkTTL.Minutes())})
}

func (s *server) removeMember(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	err := s.st.RemoveMember(r.Context(), member(r).Workspace.ID, id)
	if err == nil {
		s.hub.disconnect(id)
	}
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

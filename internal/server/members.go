package server

import (
	"errors"
	"io"
	"net/http"
	"strconv"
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
	if err == nil {
		m, err = s.st.Profile(r.Context(), m)
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, m)
}

func (s *server) getMe(w http.ResponseWriter, r *http.Request) {
	m, err := s.st.Profile(r.Context(), member(r))
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, m)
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
	if m, err := s.st.Profile(r.Context(), m); err == nil {
		writeJSON(w, http.StatusOK, m)
		return
	}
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

// ---------- avatars ----------
//
// The client downscales a picture to a small square before uploading; the
// server only checks size and type (sniffed, not trusted from the header).
// GET is for band members only. Caching: /api is no-store, except an avatar
// asked for by version (?v=<version>, as listed by /api/members), which never
// changes and is cached privately (never by Cloudflare: it needs the session).
// Without ?v it is revalidated by ETag.

const maxAvatar = 2 << 20

var avatarTypes = map[string]bool{"image/png": true, "image/jpeg": true, "image/webp": true}

// ownMember: the {id} in the path, which must be the caller (own profile only).
func ownMember(w http.ResponseWriter, r *http.Request) (int64, bool) {
	id, ok := pathID(w, r)
	if !ok {
		return 0, false
	}
	if id != member(r).ID {
		writeErr(w, http.StatusForbidden, "only your own profile")
		return 0, false
	}
	return id, true
}

func (s *server) putAvatar(w http.ResponseWriter, r *http.Request) {
	id, ok := ownMember(w, r)
	if !ok {
		return
	}
	b, mime, ok := readImage(w, r)
	if !ok {
		return
	}
	v, err := s.st.SetAvatar(r.Context(), id, mime, b)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]int64{"avatar": v})
}

func (s *server) deleteAvatar(w http.ResponseWriter, r *http.Request) {
	id, ok := ownMember(w, r)
	if !ok {
		return
	}
	if err := s.st.DeleteAvatar(r.Context(), id); err != nil {
		serverErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) getAvatar(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	mime, b, v, err := s.st.Avatar(r.Context(), member(r).Workspace.ID, id)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "no avatar")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	serveImage(w, r, mime, b, v)
}

// readImage reads an uploaded picture (avatar, band logo): at most 2 MB,
// PNG/JPEG/WebP by its bytes. On failure it has answered the request.
func readImage(w http.ResponseWriter, r *http.Request) ([]byte, string, bool) {
	b, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxAvatar))
	if err != nil {
		writeErr(w, http.StatusRequestEntityTooLarge, "image too large (max 2 MB)")
		return nil, "", false
	}
	mime := http.DetectContentType(b)
	if len(b) == 0 || !avatarTypes[mime] {
		writeErr(w, http.StatusUnsupportedMediaType, "PNG, JPEG or WebP only")
		return nil, "", false
	}
	return b, mime, true
}

// serveImage answers with a stored picture: immutable when asked for by its
// version (?v=), else revalidated by ETag. Private: it needs the session.
func serveImage(w http.ResponseWriter, r *http.Request, mime string, b []byte, v int64) {
	ver := strconv.FormatInt(v, 10)
	h := w.Header()
	h.Set("ETag", `"`+ver+`"`)
	if r.URL.Query().Get("v") == ver {
		h.Set("Cache-Control", "private, max-age=31536000, immutable")
	} else {
		h.Set("Cache-Control", "private, no-cache")
	}
	if r.Header.Get("If-None-Match") == `"`+ver+`"` {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	h.Set("Content-Type", mime)
	h.Set("Content-Security-Policy", "default-src 'none'; sandbox")
	h.Set("Content-Length", strconv.Itoa(len(b)))
	w.Write(b)
}

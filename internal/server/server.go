// Package server wires the HTTP handlers.
package server

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io/fs"
	"log/slog"
	"net/http"
	"strings"

	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/web"
)

const sessionCookie = "ak_s"

type server struct {
	st     *store.Store
	index  []byte
	songs  []byte
	assets *assets
}

// New returns the root handler.
func New(db *sql.DB) http.Handler {
	index, err := fs.ReadFile(web.Files, web.Index)
	if err != nil {
		panic("embedded index missing: " + err.Error())
	}
	songs, err := fs.ReadFile(web.Files, web.Songs)
	if err != nil {
		panic("embedded songs page missing: " + err.Error())
	}
	a := loadAssets()
	s := &server{st: &store.Store{DB: db}, index: index, songs: a.rewrite(songs), assets: a}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /songs", s.page(s.songs))
	mux.HandleFunc("GET /songs/{id}", s.page(s.songs))
	mux.HandleFunc("GET /assets/{file}", a.serve)

	// App shell. /i/<token> (invite) and /s/<token> (share) are handled client-side.
	mux.HandleFunc("GET /{$}", s.serveIndex)
	mux.HandleFunc("GET /i/{token}", s.serveIndex)
	mux.HandleFunc("GET /s/{token}", s.serveIndex)

	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		if err := db.PingContext(r.Context()); err != nil {
			http.Error(w, "db unavailable", http.StatusServiceUnavailable)
			return
		}
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.Write([]byte("ok\n"))
	})

	// Public API (no session).
	mux.HandleFunc("GET /api/invites/{token}", s.getInvite)
	mux.HandleFunc("POST /api/join", s.join)
	mux.HandleFunc("GET /api/s/{token}", s.getShared)

	// Member API.
	mux.Handle("GET /api/me", s.auth(s.getMe))
	mux.Handle("PATCH /api/me", s.auth(s.patchMe))
	mux.Handle("POST /api/logout", s.auth(s.logout))
	mux.Handle("GET /api/members", s.auth(s.listMembers))
	mux.Handle("POST /api/invites", s.auth(s.createInvite))
	mux.Handle("POST /api/devices", s.auth(s.createDeviceLink))
	mux.Handle("DELETE /api/members/{id}", s.auth(s.removeMember))
	mux.Handle("GET /api/sheets", s.auth(s.listSheets))
	mux.Handle("POST /api/sheets", s.auth(s.createSheet))
	mux.Handle("GET /api/sheets/{id}", s.auth(s.getSheet))
	mux.Handle("PUT /api/sheets/{id}", s.auth(s.putSheet))
	mux.Handle("DELETE /api/sheets/{id}", s.auth(s.deleteSheet))
	mux.Handle("POST /api/sheets/{id}/share", s.auth(s.shareSheet))
	mux.Handle("GET /api/songs", s.auth(s.listSongs))
	mux.Handle("POST /api/songs", s.auth(s.createSong))
	mux.Handle("GET /api/songs/{id}", s.auth(s.getSong))
	mux.Handle("PUT /api/songs/{id}", s.auth(s.putSong))
	mux.Handle("PATCH /api/songs/{id}", s.auth(s.patchSong))
	mux.Handle("POST /api/songs/{id}/sheet", s.auth(s.createSongSheet))
	mux.Handle("DELETE /api/songs/{id}", s.auth(s.deleteSong))
	mux.Handle("GET /api/songs/{id}/revisions", s.auth(s.listRevisions))
	mux.Handle("GET /api/songs/{id}/revisions/{rid}", s.auth(s.getRevision))

	return securityHeaders(csrf(mux))
}

func (s *server) serveIndex(w http.ResponseWriter, r *http.Request) { s.page(s.index)(w, r) }

func (s *server) page(b []byte) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		// no-transform: keep Cloudflare (Rocket Loader, minify) away from our scripts.
		w.Header().Set("Cache-Control", "no-cache, no-transform")
		w.Write(b)
	}
}

func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "same-origin")
		h.Set("X-Frame-Options", "DENY")
		next.ServeHTTP(w, r)
	})
}

// csrf requires a custom header on state-changing API calls. Browsers cannot
// send it cross-site without a CORS preflight, which we never allow.
func csrf(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") {
			w.Header().Set("Cache-Control", "no-store") // never cached by Cloudflare or browsers
		}
		if strings.HasPrefix(r.URL.Path, "/api/") && r.Method != http.MethodGet && r.Method != http.MethodHead &&
			r.Header.Get("X-Akkoord") != "1" {
			writeErr(w, http.StatusForbidden, "missing X-Akkoord header")
			return
		}
		next.ServeHTTP(w, r)
	})
}

type ctxKey struct{}

func member(r *http.Request) store.Member { return r.Context().Value(ctxKey{}).(store.Member) }

func (s *server) auth(h http.HandlerFunc) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		c, err := r.Cookie(sessionCookie)
		if err != nil || c.Value == "" {
			writeErr(w, http.StatusUnauthorized, "not logged in")
			return
		}
		m, refreshed, err := s.st.SessionMemberRefresh(r.Context(), c.Value)
		if errors.Is(err, store.ErrNotFound) {
			clearSession(w, r)
			writeErr(w, http.StatusUnauthorized, "not logged in")
			return
		}
		if err != nil {
			serverErr(w, err)
			return
		}
		if refreshed {
			setSession(w, r, c.Value) // sliding expiry: active members never get logged out
		}
		h(w, r.WithContext(context.WithValue(r.Context(), ctxKey{}, m)))
	})
}

// secure reports whether the visitor's connection is HTTPS. Behind Cloudflare
// the origin may be reached over plain HTTP, so trust its CF-Visitor header too.
// The service only listens on localhost behind the proxy, so these headers
// can't be forged by visitors directly.
func secure(r *http.Request) bool {
	return r.TLS != nil || r.Header.Get("X-Forwarded-Proto") == "https" ||
		strings.Contains(r.Header.Get("CF-Visitor"), `"https"`)
}

func setSession(w http.ResponseWriter, r *http.Request, token string) {
	http.SetCookie(w, &http.Cookie{
		Name: sessionCookie, Value: token, Path: "/",
		MaxAge: 400 * 24 * 3600, HttpOnly: true, Secure: secure(r), SameSite: http.SameSiteLaxMode,
	})
}

func clearSession(w http.ResponseWriter, r *http.Request) {
	http.SetCookie(w, &http.Cookie{
		Name: sessionCookie, Value: "", Path: "/", MaxAge: -1, HttpOnly: true, Secure: secure(r), SameSite: http.SameSiteLaxMode,
	})
}

// ---------- JSON helpers ----------

const maxBody = 512 << 10

func readJSON(w http.ResponseWriter, r *http.Request, v any) bool {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBody))
	if err := dec.Decode(v); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid JSON: "+err.Error())
		return false
	}
	return true
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, code int, msg string) {
	writeJSON(w, code, map[string]string{"error": msg})
}

func serverErr(w http.ResponseWriter, err error) {
	slog.Error("request failed", "err", err)
	writeErr(w, http.StatusInternalServerError, "internal error")
}

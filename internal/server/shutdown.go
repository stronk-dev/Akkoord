package server

import (
	"context"
	"errors"
	"fmt"
	"html"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Stopping the server and handing it over (DESIGN §6.4; store/shutdown.go).
//
//	GET    /api/admin/lifecycle               the plan, the hand-over checks, the other admins
//	PUT    /api/admin/shutdown {notice, readonly, final}   plan or change (dates YYYY-MM-DD)
//	DELETE /api/admin/shutdown                cancel, until the last day has passed
//	GET    /api/admin/settings-export         the settings without secrets (a download)
//	POST   /api/admin/handover {to}           another account becomes admin, the caller no longer
//
// /api/status carries the plan for everyone (the bar). From the read-only
// date every band is read-only through its band status; after the last day
// closedGate answers every request but the static files, /healthz,
// /api/status and /api/about: the API with 410 {closed}, pages with the
// closing page.

func (s *server) lifecycleRoutes(h map[string]http.HandlerFunc) {
	h["GET /api/admin/lifecycle"] = s.adminLifecycle
	h["PUT /api/admin/shutdown"] = s.adminShutdown
	h["DELETE /api/admin/shutdown"] = s.adminShutdown
	h["GET /api/admin/settings-export"] = s.adminSettingsExport
	h["POST /api/admin/handover"] = s.adminHandover
}

// handoverChecks: the store's checks plus what only the server knows.
func (s *server) handoverChecks(ctx context.Context) []store.HandoverCheck {
	c := s.st.HandoverChecks(ctx)
	backup := s.backupTruth(ctx).need() == "" // the same truth as Beheer → Server (datarights.go)
	// sheet: the current backup.key's recovery sheet is confirmed. A
	// hand-over makes a new key (keyrotate.go), so the successor's list
	// waits here until they keep and confirm the new sheet.
	return append(c, store.HandoverCheck{Key: "backup", OK: backup}, store.HandoverCheck{Key: "sheet", OK: s.recoveryConfirmed(ctx)},
		store.HandoverCheck{Key: "public_url", OK: s.rp != nil})
}

func (s *server) adminLifecycle(w http.ResponseWriter, r *http.Request) {
	me := member(r).Account
	others := []store.AdminRef{}
	for _, id := range s.st.Admins(r.Context()) {
		if id != me {
			others = append(others, store.AdminRef{ID: id, Name: s.st.AccountName(r.Context(), id)})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"shutdown": s.st.ShutdownPlan(r.Context()), "checks": s.handoverChecks(r.Context()),
		"others": others, "promise_days": store.ShutdownPromiseDays, "today": time.Now().Format(time.DateOnly)})
}

func (s *server) adminShutdown(w http.ResponseWriter, r *http.Request) {
	var err error
	if r.Method == http.MethodDelete {
		err = s.st.CancelShutdown(r.Context(), s.actor(r), false)
	} else {
		var req struct {
			Notice   string `json:"notice"`
			Readonly string `json:"readonly"`
			Final    string `json:"final"`
		}
		if !readJSON(w, r, &req) {
			return
		}
		err = s.st.SetShutdown(r.Context(), s.actor(r), req.Notice, req.Readonly, req.Final)
	}
	switch {
	case errors.Is(err, store.ErrShutdownDates), errors.Is(err, store.ErrShutdownNotice):
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	case errors.Is(err, store.ErrShutdownOver):
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "closed": true})
		return
	case errors.Is(err, store.ErrNoShutdown):
		writeErr(w, http.StatusNotFound, err.Error())
		return
	}
	if err == nil {
		s.shutdownChanged(r.Context())
	}
	s.done(w, err)
}

// shutdownChanged: send the reminder that is due, and let every open page
// fetch /api/status (and so /api/me) again.
func (s *server) shutdownChanged(ctx context.Context) {
	s.shutdownSweep(ctx)
	s.noticeChanged()
}

// shutdownSweep sends the notice that is due (announced, read-only, a week
// before the end, cancelled) on every channel: the account notice (store),
// open pages, push to every device with push on, and when e-mail is on a
// mail to every confirmed address. Like a security notice it ignores the
// per-kind choices: everyone must hear that the server stops (band leader's
// decision, 18 Dec 2026).
func (s *server) shutdownSweep(ctx context.Context) {
	stage, text, err := s.st.ShutdownSweep(ctx)
	if err != nil {
		slog.Error("shutdown reminder failed", "err", err)
		return
	}
	if stage == "" {
		return
	}
	s.hub.publishAll(liveEvent{Type: "changed", Topic: "security"}) // the account notices
	accts := s.st.ShutdownAccounts(ctx)
	sd := s.st.ShutdownPlan(ctx)
	s.push.broadcast(ctx, accts, func(l noticeLanguage) *Alert { return l.shutdownPush(sd, stage) })
	s.mail.shutdown(accts, stage, text, sd)
}

// shutdownPush: the short line on a device (the full text is in the app and the mail).
func (l noticeLanguage) shutdownPush(sd *store.Shutdown, stage string) *Alert {
	a := &Alert{Kind: "security", Title: "Akkoord", Path: "/ik/account", Tag: "shutdown"}
	fin := ""
	if sd != nil {
		fin = l.date(sd.Final)
	}
	switch {
	case stage == "cancel" || sd == nil:
		a.Body, a.Path = l.line("cancel"), "/"
	case stage == "readonly":
		a.Body = l.line("readPush", fin)
	case stage == "week":
		a.Body = l.line("weekPush", fin)
	default:
		a.Body = l.line("endPush", fin)
	}
	return a
}

func (s *server) adminSettingsExport(w http.ResponseWriter, r *http.Request) {
	e, err := s.st.ExportSettings(r.Context())
	if err != nil {
		serverErr(w, err)
		return
	}
	w.Header().Set("Content-Disposition", `attachment; filename="akkoord-instellingen-`+time.Now().Format(time.DateOnly)+`.json"`)
	writeJSON(w, http.StatusOK, e)
}

func (s *server) adminHandover(w http.ResponseWriter, r *http.Request) {
	var req struct {
		To int64 `json:"to"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	me := member(r).Account
	err := s.st.HandOver(r.Context(), s.actor(r), req.To, me)
	if err != nil && !errors.Is(err, store.ErrNotFound) && !errors.Is(err, store.ErrLastAdmin) {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	if err == nil {
		// Nieuwe sleutel, nieuw blad (M66): the previous admin's sheet
		// opens nothing sealed from now on.
		if _, kerr := s.rotateBackupKey(r.Context(), s.actor(r)); kerr != nil {
			slog.Error("hand-over: backup.key not replaced", "err", kerr)
			writeJSON(w, http.StatusInternalServerError, map[string]any{"error": "handed over, but backup.key was not replaced", "reason": "key_rotation"})
			return
		}
		for _, id := range []int64{req.To, me} {
			s.hub.publishAccount(id, liveEvent{Type: "changed", Topic: "security"})
		}
		s.adminViewChanged()
	}
	s.done(w, err)
}

// ---------- closed ----------

// openWhenClosed: what still answers after the last day.
func openWhenClosed(p string) bool {
	for _, x := range []string{"/assets/", "/brand/", "/.well-known/"} {
		if strings.HasPrefix(p, x) {
			return true
		}
	}
	switch p {
	case "/favicon.ico", "/manifest.webmanifest", "/sw.js", "/healthz", "/api/status", "/api/about", "/licenties":
		return true
	}
	return false
}

// closedGate: after the last day of a shutdown nobody signs in and nothing
// is served but the closing page.
func (s *server) closedGate(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if openWhenClosed(r.URL.Path) {
			next.ServeHTTP(w, r)
			return
		}
		sd := s.st.ShutdownPlan(r.Context())
		if sd == nil || sd.Phase != store.ShutdownClosed {
			next.ServeHTTP(w, r)
			return
		}
		if strings.HasPrefix(r.URL.Path, "/api/") {
			w.Header().Set("Cache-Control", "no-store")
			writeJSON(w, http.StatusGone, map[string]any{"error": "this server has closed", "closed": true})
			return
		}
		s.closingPage(w, r, sd)
	})
}

func (s *server) closingPage(w http.ResponseWriter, r *http.Request, sd *store.Shutdown) {
	a := s.st.About(r.Context())
	var contact string
	if a.OperatorName != "" || a.OperatorContact != "" {
		contact = "<p>Vragen? " + html.EscapeString(strings.TrimSpace(a.OperatorName+" "+a.OperatorContact)) + "</p>"
	}
	h := w.Header()
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Cache-Control", "no-cache, no-transform")
	h.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'")
	w.WriteHeader(http.StatusGone)
	fmt.Fprintf(w, `<!doctype html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Deze server is gestopt · Akkoord</title><link rel="icon" href="/brand/favicon.svg">
<style>body{margin:0;font:17px/1.5 system-ui,sans-serif;background:#fff7ec;color:#2a1d16;display:grid;place-items:center;min-height:100vh}
main{max-width:34rem;padding:24px;display:grid;gap:12px}img{width:56px;height:56px}h1{font-size:26px;margin:0}p{margin:0}
blockquote{margin:0;padding:12px 16px;border-left:4px solid #c2410c;background:#fff;border-radius:8px;white-space:pre-line}
@media (prefers-color-scheme:dark){body{background:#1b1410;color:#f5ebe0}blockquote{background:#2a1d16}}</style></head>
<body><main id="closed"><img src="/brand/favicon.svg" alt=""><h1>Deze server is gestopt</h1>
<p>De laatste dag was %s. Inloggen kan hier niet meer.</p>
<blockquote>%s</blockquote>%s
<p>Akkoord zelf bestaat nog: het is vrij van rechten. Wie een download van zijn band heeft, kan die op een andere server of op een eigen server verder gebruiken.</p>
</main></body></html>`, html.EscapeString(store.NLDate(sd.Final)), html.EscapeString(sd.Notice), contact)
}

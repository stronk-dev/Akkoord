package server

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// A band that moved to another server (V10, DESIGN §9f "Moving a band").
// The CLI (transfer/move.go) does the move; the server answers for it:
//
//   - while fenced, every change of the band is refused (auth, 403 readonly
//     reason move) and the fence in the database refuses any other writer;
//   - after the release, a signed-in former member gets 410 with where the
//     band went and, for a song, the bundle ids of the song and of the base
//     revision they sent, so a pending edit can be taken along (§6.2);
//     anyone else gets the ordinary 404;
//   - the band's old secret links answer a calm page that grants nothing
//     and names the new server only when the band chose public redirects
//     and its page is public there (never on a lesbrief);
//   - public paths redirect to the new server's resolver while public_until
//     holds and that redirect was chosen, otherwise say the band moved;
//   - on the new server, /verhuisd/{move}/{kind}/{id} resolves an old
//     server's pointer with this server's own rules: what the viewer may
//     see here, else the same 404 as a missing object.

// moveKinds are the kinds the resolver knows, with the band path of each;
// moveAPI the API route its tier rules are read from.
var (
	moveKinds = map[string]string{"song": "/liedjes/", "revision": "/liedjes/", "setlist": "/setlijsten/", "recording": "/opnames/", "page": ""}
	moveAPI   = map[string]string{"song": "/api/songs/", "revision": "/api/songs/", "setlist": "/api/setlists/", "recording": "/api/recordings/"}
)

// movedAnswer is the 410 a former member's device gets.
type movedAnswer struct {
	store.MovedTo
	Song int64 `json:"song,omitempty"`
	Base int64 `json:"base,omitempty"`
	// Own: the person's own private recordings that stay here, until
	// OwnUntil (unix s) when the band's rows are deleted (Mijn gegevens).
	Own      int   `json:"own,omitempty"`
	OwnUntil int64 `json:"own_until,omitempty"`
}

// writeMoved answers a former member's band request with 410 and the move.
// The song and base revision of the request travel as bundle ids.
func (s *server) writeMoved(w http.ResponseWriter, r *http.Request, mv store.MovedTo, path string, account int64) {
	ans := movedAnswer{MovedTo: mv}
	ans.Own, ans.OwnUntil = s.st.MovedOwn(r.Context(), mv.Move, account)
	if rest, ok := strings.CutPrefix(path, "/api/songs/"); ok {
		id, _ := strconv.ParseInt(strings.SplitN(rest, "/", 2)[0], 10, 64)
		if id > 0 {
			ans.Song = s.st.MoveBundleID(r.Context(), mv.Move, "song", id)
		}
		base, _ := strconv.ParseInt(r.URL.Query().Get("base"), 10, 64)
		if base == 0 && r.Body != nil && (r.Method == http.MethodPut || r.Method == http.MethodPost) {
			var b struct {
				Base int64 `json:"base"`
			}
			raw, _ := io.ReadAll(io.LimitReader(r.Body, maxBody))
			json.NewDecoder(bytes.NewReader(raw)).Decode(&b)
			base = b.Base
		}
		if base > 0 && ans.Song != 0 {
			ans.Base = s.st.MoveBundleID(r.Context(), mv.Move, "revision", base)
		}
	}
	w.Header().Set("X-Akkoord-Band", "moved")
	writeJSON(w, http.StatusGone, map[string]any{"error": "this band moved to another server", "moved": ans})
}

// movedGate answers the old secret links and public paths of a band that
// moved away, before any handler would serve them.
func (s *server) movedGate(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead && r.Method != http.MethodPost {
			next.ServeHTTP(w, r)
			return
		}
		p := r.URL.Path
		seg := strings.Split(strings.TrimPrefix(p, "/"), "/")
		var kind, token string
		switch {
		case len(seg) >= 3 && seg[0] == "api" && seg[1] == "s":
			kind, token = store.LinkShare, seg[2]
		case len(seg) >= 3 && seg[0] == "api" && seg[1] == "invites":
			kind, token = store.LinkInvite, strings.Join(seg[2:], "/")
		case len(seg) >= 2 && seg[0] == "lesbrief":
			kind, token = store.LinkLesson, seg[1]
		case len(seg) >= 2 && seg[0] == "optreden":
			kind, token = store.LinkGig, seg[1]
		case len(seg) >= 2 && seg[0] == "podiumplan":
			kind, token = store.LinkPlot, seg[1]
		case len(seg) == 2 && seg[0] == "cal":
			kind, token = store.LinkCalendar, strings.TrimSuffix(seg[1], ".ics")
		case len(seg) == 2 && seg[0] == "kijken":
			kind, token = store.LinkWatch, seg[1]
		case len(seg) >= 3 && seg[0] == "kijken" && seg[1] == "ics":
			kind, token = store.LinkWatch, seg[2]
		case len(seg) >= 2 && seg[0] == "p" && seg[1] != "":
			if mv, ok := s.st.MovedPublic(r.Context(), seg[1]); ok {
				s.movedPublicPath(w, r, mv)
				return
			}
		}
		if kind != "" && token != "" && len(token) <= 128 {
			if mv, ok := s.st.MovedLink(r.Context(), kind, token); ok {
				s.movedLink(w, r, kind, mv)
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

// movedLink answers an old secret link of a band that moved: it grants
// nothing and says what happened. The target is named only when it is
// public, and never on a lesbrief (a pupil may be a minor).
func (s *server) movedLink(w http.ResponseWriter, r *http.Request, kind string, mv store.MovedTo) {
	t := textFor(requestLang(r))
	h := w.Header()
	h.Set("Cache-Control", "no-store")
	h.Set("X-Robots-Tag", "noindex")
	h.Set("Referrer-Policy", "no-referrer")
	line := t.T("pub.mv.linkLine")
	switch kind {
	case store.LinkInvite:
		line = t.T("pub.mv.inviteLine")
	case store.LinkLesson:
		line = t.T("pub.mv.lessonLine")
		mv.Target, mv.Resolver = "", ""
	}
	public := ""
	if mv.Target != "" {
		public = mv.Target + mv.Resolver + "/page/0"
	}
	if kind == store.LinkCalendar {
		// Subscribed calendars get one valid item today, without band events or the target.
		h.Set("Content-Type", "text/calendar; charset=utf-8")
		day := time.Now().Format("20060102")
		io.WriteString(w, "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Akkoord//NL\r\nBEGIN:VEVENT\r\nUID:verhuisd-"+mv.Move+"@akkoord\r\nDTSTAMP:"+day+"T000000Z\r\nDTSTART;VALUE=DATE:"+day+"\r\nSUMMARY:"+icsText(t.T("pub.mv.calendar"))+"\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n")
		return
	}
	if strings.HasPrefix(r.URL.Path, "/api/") {
		writeJSON(w, http.StatusGone, map[string]any{"error": "this link no longer works: the band moved", "moved": map[string]string{"public": public}, "message": line})
		return
	}
	langHeaders(w, r, t.Lang)
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
	w.WriteHeader(http.StatusGone)
	io.WriteString(w, movedHTML(t, t.T("pub.mv.linkHead"), line, public, t.T("pub.mv.publicPage")))
}

// movedHTML is the calm page: a heading, a line and, when public, a link.
func movedHTML(t pubText, head, line, link, linkLabel string) string {
	e := html.EscapeString
	out := `<!doctype html><html lang="` + t.Lang + `"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">` +
		`<meta name="color-scheme" content="light dark"><link rel="icon" href="/brand/favicon.svg" type="image/svg+xml"><title>` + e(head) + ` · Akkoord</title>` +
		`<body style="font:16px system-ui;margin:0;line-height:1.5"><main style="max-width:36em;margin:0 auto;padding:1.5em 1.25em">` +
		`<p style="display:flex;align-items:center;gap:.5em;font-weight:700;margin:0 0 1.5em"><img src="/brand/favicon.svg" alt="" width="32" height="32">Akkoord</p>` +
		`<h1 style="font-size:1.4em;margin:0 0 .5em">` + e(head) + `</h1><p>` + e(line) + `</p>`
	if link != "" {
		out += `<p>` + e(linkLabel) + ` <a href="` + e(link) + `" rel="noreferrer">` + e(link) + `</a></p>`
	}
	return out + `</main></body></html>`
}

// movedPublicPath: a public path of a band that moved away. While the
// public redirect runs it points to the resolver (fixed path, no query);
// otherwise it says the band moved, until public_until.
func (s *server) movedPublicPath(w http.ResponseWriter, r *http.Request, mv store.MovedTo) {
	if mv.Target != "" {
		w.Header().Set("Cache-Control", "max-age=3600")
		http.Redirect(w, r, mv.Target+mv.Resolver+"/page/0", http.StatusFound)
		return
	}
	t := textFor(requestLang(r))
	langHeaders(w, r, t.Lang)
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Robots-Tag", "noindex")
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(http.StatusGone)
	io.WriteString(w, movedHTML(t, t.T("pub.mv.bandHead"), t.T("pub.mv.bandLine"), "", ""))
}

// ---------- the new server's resolver ----------

// resolved is a resolver's answer: the band path of the object, and for a
// song the revision a pending edit was based on.
type resolved struct {
	Path  string `json:"path"`
	Slug  string `json:"slug"`
	Kind  string `json:"kind"`
	ID    int64  `json:"id"`
	Base  int64  `json:"base,omitempty"`
	Head  int64  `json:"head,omitempty"`
	Stale bool   `json:"stale,omitempty"`
}

// resolveMove looks an old server's pointer up and applies this server's
// rules. ok false: the same 404 as a missing object. signedOut: the viewer
// must sign in (or claim a seat) first.
func (s *server) resolveMove(r *http.Request) (out resolved, signedOut, ok bool) {
	ctx := r.Context()
	kind := r.PathValue("kind")
	prefix, known := moveKinds[kind]
	id, _ := strconv.ParseInt(r.PathValue("id"), 10, 64)
	mv, err := s.st.BandMoveByID(ctx, r.PathValue("move"))
	if !known || err != nil || mv.Role != "target" || mv.Workspace == 0 || (kind != "page" && id <= 0) ||
		(mv.State != store.MoveReceived && mv.State != store.MoveAccepted && mv.State != store.MoveHome) {
		return out, false, false
	}
	out.Kind = kind
	if kind == "page" {
		// Public only when it is public here now: nothing becomes wider by moving.
		var slug string
		if s.st.DB.QueryRowContext(ctx, `SELECT public_slug FROM band_pages WHERE workspace_id = ? AND public_on = 1 AND public_slug IS NOT NULL`, mv.Workspace).Scan(&slug) == nil {
			out.Path = "/p/" + slug
			return out, false, true
		}
		return out, false, true // Path "": not (yet) public
	}
	row := s.st.MoveMapped(ctx, mv.Move, kind, id)
	if row == 0 {
		return out, false, false
	}
	c, err := r.Cookie(sessionCookie)
	if err != nil || c.Value == "" {
		return out, true, true
	}
	var slug string
	if s.st.DB.QueryRowContext(ctx, `SELECT coalesce(slug, '') FROM workspaces WHERE id = ?`, mv.Workspace).Scan(&slug) != nil || slug == "" {
		return out, false, false
	}
	m, _, err := s.st.SessionMemberBand(ctx, c.Value, "", slug)
	if errors.Is(err, store.ErrNotFound) {
		return out, true, true
	}
	if err != nil || m.Workspace.ID != mv.Workspace || m.Tier == store.TierWacht {
		return out, false, false
	}
	out.Slug = slug
	switch kind {
	case "revision":
		var song int64
		if s.st.DB.QueryRowContext(ctx, `SELECT r.song_id FROM revisions r JOIN songs g ON g.id = r.song_id WHERE r.id = ? AND g.workspace_id = ? AND g.deleted_at IS NULL`, row, mv.Workspace).Scan(&song) != nil {
			return out, false, false
		}
		out.ID = song
	case "song":
		if _, err := s.st.Song(ctx, mv.Workspace, row); err != nil {
			return out, false, false
		}
		out.ID = row
		// A pending edit's base (a bundle revision id) mapped to this server.
		if b, _ := strconv.ParseInt(r.URL.Query().Get("base"), 10, 64); b > 0 {
			out.Base = s.st.MoveMapped(ctx, mv.Move, "revision", b)
			if d, err := s.st.Song(ctx, mv.Workspace, row); err == nil {
				out.Head = d.Rev
				out.Stale = out.Base != 0 && out.Base != d.Rev
			}
		}
	case "setlist":
		if _, err := s.st.Setlist(ctx, mv.Workspace, row); err != nil {
			return out, false, false
		}
		out.ID = row
	case "recording":
		if v, err := s.st.RecordingVisible(ctx, row, m); err != nil || !v {
			return out, false, false
		}
		out.ID = row
	}
	if rq, err := http.NewRequest(http.MethodGet, moveAPI[kind]+strconv.FormatInt(out.ID, 10), nil); err != nil || !memberAllows(m, rq) {
		return out, false, false
	}
	out.Path = bandPath(slug, prefix+strconv.FormatInt(out.ID, 10))
	return out, false, true
}

// resolveMovedPage: GET /verhuisd/{move}/{kind}/{id}, a page. It accepts no
// query passthrough except concept=1.
func (s *server) resolveMovedPage(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	out, signedOut, ok := s.resolveMove(r)
	switch {
	case !ok:
		http.NotFound(w, r)
	case signedOut:
		http.Redirect(w, r, "/", http.StatusFound)
	case out.Kind == "page" && out.Path == "":
		t := textFor(requestLang(r))
		langHeaders(w, r, t.Lang)
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("X-Robots-Tag", "noindex")
		io.WriteString(w, movedHTML(t, t.T("pub.mv.notPublicHead"), t.T("pub.mv.notPublicLine"), "", ""))
	default:
		to := out.Path
		if r.URL.Query().Get("concept") == "1" && out.Kind == "song" {
			to += "?concept=1"
		}
		http.Redirect(w, r, to, http.StatusFound)
	}
}

// resolveMovedAPI: GET /api/verhuisd/{move}/{kind}/{id}[?base=N], for the
// app taking a draft along: the band path, the song and the base revision
// here (stale when someone saved since).
func (s *server) resolveMovedAPI(w http.ResponseWriter, r *http.Request) {
	out, signedOut, ok := s.resolveMove(r)
	switch {
	case !ok || (out.Kind == "page" && out.Path == ""):
		writeErr(w, http.StatusNotFound, "not found")
	case signedOut:
		writeErr(w, http.StatusUnauthorized, "not logged in")
	default:
		writeJSON(w, http.StatusOK, out)
	}
}

func (s *server) moveRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /verhuisd/{move}/{kind}/{id}", s.resolveMovedPage)
	mux.HandleFunc("GET /api/verhuisd/{move}/{kind}/{id}", s.resolveMovedAPI)
}

// ---------- the sweep ----------

func (s *server) sweepMoves() {
	s.runMoveSweep(contextBG())
	t := time.NewTicker(time.Hour)
	defer t.Stop()
	for {
		select {
		case <-s.streams.closing:
			return
		case <-t.C:
			s.runMoveSweep(contextBG())
		}
	}
}

// runMoveSweep finishes what a move left to time: the source band's rows
// 30 days after the release, a target copy whose release did not come
// before the settle deadline, and tombstones after the members' period.
func (s *server) runMoveSweep(ctx context.Context) {
	s.st.SweepMovedFollows(ctx) // last mails that could not go: the addresses go anyway
	wipe, drop, err := s.st.DueMoves(ctx)
	if err != nil {
		if ctx.Err() == nil {
			slog.Error("band moves", "err", err)
		}
		return
	}
	for _, mv := range wipe {
		w, err := s.st.WipeMovedBand(ctx, mv)
		if err != nil {
			slog.Error("band move wipe", "err", err)
			continue
		}
		s.afterWipe(ctx, w)
	}
	for _, mv := range drop {
		_, w, err := s.st.EndReceivedMove(ctx, mv, store.MoveDropped, "", "")
		if err != nil {
			slog.Error("band move drop", "err", err)
			continue
		}
		s.afterWipe(ctx, w)
	}
	if err := s.st.SweepMoveTombstones(ctx); err != nil && ctx.Err() == nil {
		slog.Error("band move tombstones", "err", err)
	}
}

func (s *server) afterWipe(ctx context.Context, w store.Wiped) {
	s.removeDeletedMedia(ctx, w.Media)
	s.sweepDeletedRecordings(ctx)
	for id := range w.Members {
		s.hub.disconnect(id)
	}
	s.adminChanged()
	slog.Info("band removed after a move", "members", fmt.Sprint(len(w.Members)))
}

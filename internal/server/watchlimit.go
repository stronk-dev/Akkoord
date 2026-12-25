package server

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"html"
	"math/big"
	"net/http"
	"net/netip"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Limits on the public watch page (W92, A2 PUB-4). A stream's poster QR is
// scanned by a whole room on the venue's wifi, which is one address behind
// NAT, and every open page polls its chat every 3 s and its status every
// 10 s. So these routes are counted per viewer and per stream, not per
// address:
//
//   - pages (GET /kijken/{key}, /kijken/agenda/{event}, the poster card and
//     the .ics): watchPagePerIP a minute per address, enough for a room
//     scanning at once, and watchPageGlobal for the server;
//   - polls (the status endpoints and the chat): watchPollPerViewer a minute
//     per viewer, told apart by a signed, random viewer cookie the page sets
//     (ak_kijker: no account, nothing stored, kept in memory for the minute
//     only); a request without a valid one counts against its address
//     (watchPollPerIP); and every poll counts against its stream key
//     (watchPollPerKey) and the server (watchPollGlobal).
//
// Over a budget: 429 with Retry-After, JSON on /api, else a short page in
// the visitor's language (busyPage).

const (
	watchPagePerIP, watchPageGlobal    = 600, 12000
	watchPollPerViewer, watchPollPerIP = 120, 600
	watchPollPerKey, watchPollGlobal   = 60000, 240000
	watchViewerCookie                  = "ak_kijker"
)

type watchLimit struct {
	mu     sync.Mutex
	client *attempts
	now    func() time.Time
	secret func() []byte
	minute int64
	pages  int
	pageIP map[netip.Addr]int
	polls  int
	viewer map[string]int
	pollIP map[netip.Addr]int
	key    map[string]int
}

func newWatchLimit(proxy netip.Addr, secret func() []byte) *watchLimit {
	return &watchLimit{client: &attempts{proxy: proxy}, now: time.Now, secret: secret}
}

// turn starts a new minute's counts; call with mu held.
func (l *watchLimit) turn(now time.Time) {
	if m := now.Unix() / 60; m != l.minute || l.pageIP == nil {
		l.minute, l.pages, l.polls = m, 0, 0
		l.pageIP, l.pollIP = map[netip.Addr]int{}, map[netip.Addr]int{}
		l.viewer, l.key = map[string]int{}, map[string]int{}
	}
}

// viewerMark: the signature half of a viewer cookie for id.
func (l *watchLimit) viewerMark(id string) string {
	m := hmac.New(sha256.New, l.secret())
	m.Write([]byte("kijker\x00" + id))
	return hex.EncodeToString(m.Sum(nil)[:8])
}

// viewerOf: the viewer id of a valid cookie, else "".
func (l *watchLimit) viewerOf(r *http.Request) string {
	c, err := r.Cookie(watchViewerCookie)
	if err != nil {
		return ""
	}
	id, mark, ok := strings.Cut(c.Value, ".")
	if !ok || len(id) != 32 || !hmac.Equal([]byte(mark), []byte(l.viewerMark(id))) {
		return ""
	}
	return id
}

// page limits a watch page and gives a new viewer their cookie.
func (l *watchLimit) page(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		now := l.now()
		ip := l.client.client(r)
		l.mu.Lock()
		l.turn(now)
		over := l.pages >= watchPageGlobal || l.pageIP[ip] >= watchPagePerIP
		if !over {
			l.pages++
			l.pageIP[ip]++
		}
		l.mu.Unlock()
		if over {
			busyPage(w, r, secondsLeft(now))
			return
		}
		if r.Method == http.MethodGet && l.viewerOf(r) == "" {
			b := make([]byte, 16)
			rand.Read(b)
			id := hex.EncodeToString(b)
			http.SetCookie(w, &http.Cookie{Name: watchViewerCookie, Value: id + "." + l.viewerMark(id), Path: "/",
				MaxAge: 86400, HttpOnly: true, Secure: secure(r), SameSite: http.SameSiteLaxMode})
		}
		next(w, r)
	}
}

// poll limits a status or chat request per viewer, stream and server.
func (l *watchLimit) poll(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		now := l.now()
		key := r.PathValue("key")
		if key == "" {
			key = "agenda/" + r.PathValue("event")
		}
		v := l.viewerOf(r)
		var ip netip.Addr
		if v == "" {
			ip = l.client.client(r)
		}
		l.mu.Lock()
		l.turn(now)
		over := l.polls >= watchPollGlobal || l.key[key] >= watchPollPerKey ||
			v != "" && l.viewer[v] >= watchPollPerViewer || v == "" && l.pollIP[ip] >= watchPollPerIP
		if !over {
			l.polls++
			l.key[key]++
			if v != "" {
				l.viewer[v]++
			} else {
				l.pollIP[ip]++
			}
		}
		l.mu.Unlock()
		if over {
			busyPage(w, r, secondsLeft(now))
			return
		}
		next(w, r)
	}
}

// secondsLeft: until the limiters' minute turns, at least one.
func secondsLeft(now time.Time) int {
	return max(1, 60-int(now.Unix()%60))
}

// busyPage answers 429 with Retry-After: JSON on an /api route or for a
// client that asks only for JSON, else a short page in the visitor's
// language that tries again by itself a little after the minute turns
// (spread out, so a waiting room does not return in one burst).
func busyPage(w http.ResponseWriter, r *http.Request, retry int) {
	h := w.Header()
	h.Set("Retry-After", strconv.Itoa(retry))
	h.Set("Cache-Control", "no-store")
	t := textFor(requestLang(r))
	accept := r.Header.Get("Accept")
	if strings.HasPrefix(r.URL.Path, "/api/") || strings.Contains(accept, "application/json") && !strings.Contains(accept, "text/html") {
		writeJSON(w, http.StatusTooManyRequests, map[string]any{"error": t.T("pub.slowDown"), "retry": retry})
		return
	}
	e := html.EscapeString
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("X-Robots-Tag", "noindex")
	h.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'")
	h.Set("Content-Language", t.Lang)
	w.WriteHeader(http.StatusTooManyRequests)
	if r.Method == http.MethodHead {
		return
	}
	var again, refresh string
	if r.Method == http.MethodGet {
		j, _ := rand.Int(rand.Reader, big.NewInt(20))
		refresh = `<meta http-equiv="refresh" content="` + strconv.Itoa(retry+1+int(j.Int64())) + `">`
		again = `<p><a class="btn" href="` + e(r.URL.RequestURI()) + `">` + e(t.T("pub.busy.retry")) + `</a></p>`
	}
	w.Write([]byte(`<!doctype html><html lang="` + t.Lang + `"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">` + refresh +
		`<title>` + e(t.T("pub.busy.title")) + `</title><style>` + busyCSS + `</style></head><body><main><svg viewBox="0 0 24 24" width="40" height="40" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M12 7v5l3 2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg><h1>` +
		e(t.T("pub.busy.head")) + `</h1><p>` + e(t.T("pub.busy.line", "n", retry)) + `</p>` + again + `</main></body></html>`))
}

const busyCSS = `:root{color-scheme:light dark;--ink:#141210;--soft:#6b645c;--bg:#fbfaf8;--line:#d8d2ca}
@media(prefers-color-scheme:dark){:root{--ink:#f2eee9;--soft:#b5ada4;--bg:#141210;--line:#3a3530}}
html{background:var(--bg);color:var(--ink)}body{margin:0;font:16px/1.5 Inter,system-ui,sans-serif;min-height:100vh;display:flex;align-items:center;justify-content:center}
main{box-sizing:border-box;width:100%;max-width:32em;padding:32px 24px;text-align:center;overflow-wrap:anywhere}svg{color:var(--soft)}h1{font:700 24px/1.2 Archivo,Inter,system-ui,sans-serif;margin:12px 0 8px}p{margin:0 0 16px;color:var(--soft)}
.btn{display:inline-flex;align-items:center;min-height:44px;padding:0 18px;border-radius:8px;background:var(--ink);color:var(--bg);font-weight:650;text-decoration:none}`

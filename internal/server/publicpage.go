package server

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"html/template"
	"net/http"
	"net/netip"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The opt-in public band page (DESIGN §6.6, docs/SOCIAL.md §6): the one
// surface of the social layer without an account. Rendered here on the
// server: no app bundle, no script, no external resource. It shows only what
// a lid switched on: bio, links, the logo, confirmed gigs marked public (and
// their .ics), takes marked Openbaar (own work, ticked by a lid). Never song
// text, chords, setlists, notes, or member names without the member's own
// opt-in. Off (404) unless the band turned it on, the server runs with
// -public-pages (default on) and the band's plan allows it.
//
//	GET /p/{slug}                 the page (noindex unless "vindbaar voor zoekmachines")
//	GET /p/{slug}/agenda.ics      the public gigs
//	GET /p/{slug}/logo            the logo, when shown
//	GET /p/{slug}/take/{id}?e=&t= a take marked Openbaar: a signed URL that expires, Range requests
//
// Every path is under its own rate limiter (publicPerIP a minute per client,
// publicGlobal for the server), counting every request.

// WithPublicPages switches the public band pages on or off for the server.
func WithPublicPages(on bool) Option { return func(s *server) { s.publicOff = !on } }

const (
	publicPerIP, publicGlobal = 60, 1200
	takeURLLife               = 6 * time.Hour
)

func (s *server) publicRoutes(mux *http.ServeMux, proxy netip.Addr) {
	lim := &rateLimit{proxy: proxy, perIP: publicPerIP, global: publicGlobal}
	mux.HandleFunc("GET /p/{slug}", lim.wrap(s.publicPage))
	mux.HandleFunc("GET /p/{slug}/agenda.ics", lim.wrap(s.publicICS))
	mux.HandleFunc("GET /p/{slug}/logo", lim.wrap(s.publicLogo))
	mux.HandleFunc("GET /p/{slug}/take/{id}", lim.wrap(s.publicTake))
	s.publicAgendaRoutes(mux, lim) // the public agenda (publicagenda.go)
}

// rateLimit counts every request per client address and for the server, per minute.
type rateLimit struct {
	mu            sync.Mutex
	proxy         netip.Addr
	perIP, global int
	minute        int64
	total         int
	byIP          map[netip.Addr]int
}

func (l *rateLimit) wrap(next http.HandlerFunc) http.HandlerFunc {
	a := &attempts{proxy: l.proxy}
	return func(w http.ResponseWriter, r *http.Request) {
		ip := a.client(r)
		l.mu.Lock()
		if m := time.Now().Unix() / 60; m != l.minute {
			l.minute, l.total, l.byIP = m, 0, map[netip.Addr]int{}
		}
		over := l.total >= l.global || l.byIP[ip] >= l.perIP
		if !over {
			l.total++
			l.byIP[ip]++
		}
		l.mu.Unlock()
		if over {
			w.Header().Set("Retry-After", "60")
			http.Error(w, "Even rustig aan: probeer het over een minuut opnieuw.", http.StatusTooManyRequests)
			return
		}
		next(w, r)
	}
}

// publicBand: the band behind slug when its public page may be shown.
func (s *server) publicBand(w http.ResponseWriter, r *http.Request) (int64, store.BandPage, bool) {
	slug := r.PathValue("slug")
	if s.publicOff || !validSlug(slug) {
		notFoundPage(w)
		return 0, store.BandPage{}, false
	}
	ws, err := s.st.PublicBand(r.Context(), slug)
	if err != nil || !s.st.MayPublic(r.Context(), ws) {
		notFoundPage(w)
		return 0, store.BandPage{}, false
	}
	p, err := s.st.BandPageOf(r.Context(), ws)
	if err != nil || !p.Public.On {
		notFoundPage(w)
		return 0, store.BandPage{}, false
	}
	return ws, p, true
}

func notFoundPage(w http.ResponseWriter) {
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Robots-Tag", "noindex")
	w.WriteHeader(http.StatusNotFound)
	w.Write([]byte("Deze bandpagina bestaat niet (meer).\n"))
}

func (s *server) takeToken(ws, id, exp int64) string {
	m := hmac.New(sha256.New, s.st.RequestSecret(contextBG()))
	fmt.Fprintf(m, "pubtake.%d.%d.%d", ws, id, exp)
	return base64.RawURLEncoding.EncodeToString(m.Sum(nil)[:18])
}

// takeURL: a signed URL for a public take, stable for an hour.
func (s *server) takeURL(slug string, ws, id int64) string {
	exp := time.Now().Add(takeURLLife).Truncate(time.Hour).Unix()
	return fmt.Sprintf("/p/%s/take/%d?e=%d&t=%s", slug, id, exp, s.takeToken(ws, id, exp))
}

// publicView is everything the template gets: built from the filtered
// lists only, so nothing else of the band can reach the page.
type publicView struct {
	Name, Slug, Bio, Initials, Region, Desc, URL, Image string
	Genres                                              []string
	Links                                               [][2]string
	Logo, Indexable                                     bool
	Gigs                                                []publicGig
	Takes                                               []publicTake
	Names                                               []store.PublicName
}

type publicGig struct{ Date, Time, Place string }
type publicTake struct{ Name, Date, Src string }

var nlDays = [...]string{"zo", "ma", "di", "wo", "do", "vr", "za"}
var nlMonths = [...]string{"januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"}

func nlDate(day string) string {
	d, err := time.Parse("2006-01-02", day)
	if err != nil {
		return day
	}
	return fmt.Sprintf("%s %d %s %d", nlDays[d.Weekday()], d.Day(), nlMonths[d.Month()-1], d.Year())
}

func (s *server) publicPage(w http.ResponseWriter, r *http.Request) {
	ws, p, ok := s.publicBand(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	b, err := s.st.Band(ctx, ws)
	if err != nil {
		serverErr(w, err)
		return
	}
	v := publicView{Name: b.Name, Slug: p.Public.Slug, Initials: bandInitials(b.Name), Region: regionName(p.Region), Genres: p.Genres, Indexable: p.Public.Indexable}
	if p.Public.Bio {
		v.Bio = b.Bio
	}
	if p.Public.Logo && b.Logo != 0 {
		v.Logo = true
	}
	if p.Public.Links {
		for _, l := range [][2]string{{"Spotify", p.Links.Spotify}, {"Bandcamp", p.Links.Bandcamp}, {"YouTube", p.Links.YouTube}, {"Instagram", p.Links.Instagram}, {"Website", p.Links.Website}} {
			if l[1] != "" {
				v.Links = append(v.Links, l)
			}
		}
	}
	if p.Public.Gigs {
		gigs, _ := s.st.PageGigs(ctx, ws, true, true)
		for _, g := range gigs {
			t := g.Start
			if t == "" {
				t = g.Part
			}
			v.Gigs = append(v.Gigs, publicGig{Date: nlDate(g.Day), Time: t, Place: g.Place})
		}
	}
	if p.Public.Takes && s.recDir != "" {
		takes, _ := s.st.PageTakes(ctx, ws, false)
		for _, t := range takes {
			if t.Public {
				v.Takes = append(v.Takes, publicTake{Name: t.Name, Date: nlDate(t.Day), Src: s.takeURL(p.Public.Slug, ws, t.ID)})
			}
		}
	}
	v.Names, _ = s.st.PublicNames(ctx, ws)
	// OpenGraph: an absolute URL when the server knows its address.
	base := ""
	if s.rp != nil {
		base = s.rp.Origin
	} else {
		scheme := "http"
		if secure(r) {
			scheme = "https"
		}
		base = scheme + "://" + r.Host
	}
	v.URL = base + "/p/" + p.Public.Slug
	if v.Logo {
		v.Image = v.URL + "/logo?v=" + strconv.FormatInt(b.Logo, 10)
	}
	v.Desc = v.Bio
	if v.Desc == "" {
		v.Desc = strings.TrimSpace(strings.Join(append([]string{v.Region}, v.Genres...), " · "))
	}
	if rs := []rune(strings.ReplaceAll(v.Desc, "\n", " ")); len(rs) > 200 {
		v.Desc = string(rs[:199]) + "…"
	}
	h := w.Header()
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Cache-Control", "no-cache, no-transform")
	h.Set("Content-Security-Policy", "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
	if !v.Indexable {
		h.Set("X-Robots-Tag", "noindex, nofollow")
	}
	if err := publicTmpl.Execute(w, v); err != nil {
		serverErr(w, err)
	}
}

func bandInitials(name string) string {
	var out []rune
	for _, f := range strings.Fields(name) {
		rs := []rune(f)
		if len(rs) > 0 && len(out) < 2 {
			out = append(out, []rune(strings.ToUpper(string(rs[0])))...)
		}
	}
	return string(out)
}

func (s *server) publicICS(w http.ResponseWriter, r *http.Request) {
	ws, p, ok := s.publicBand(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	b, _ := s.st.Band(ctx, ws)
	var evs []store.Event
	if p.Public.Gigs {
		gigs, _ := s.st.PageGigs(ctx, ws, true, true)
		for _, g := range gigs {
			e, err := s.st.Event(ctx, ws, g.Event)
			if err != nil {
				continue
			}
			e.Note, e.SetlistName, e.Setlist, e.CreatedBy = "", "", 0, "" // never notes or setlists
			evs = append(evs, e)
		}
	}
	w.Header().Set("Content-Type", "text/calendar; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Robots-Tag", "noindex")
	w.Header().Set("Content-Disposition", `inline; filename="`+p.Public.Slug+`.ics"`)
	w.Write([]byte(ics(b.Name, r.Host, evs, time.Now())))
}

func (s *server) publicLogo(w http.ResponseWriter, r *http.Request) {
	ws, p, ok := s.publicBand(w, r)
	if !ok {
		return
	}
	if !p.Public.Logo {
		notFoundPage(w)
		return
	}
	mime, b, v, err := s.st.BandLogo(r.Context(), ws)
	if err != nil {
		notFoundPage(w)
		return
	}
	serveImage(w, r, mime, b, v)
}

func (s *server) publicTake(w http.ResponseWriter, r *http.Request) {
	ws, p, ok := s.publicBand(w, r)
	if !ok {
		return
	}
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	exp, err2 := strconv.ParseInt(r.URL.Query().Get("e"), 10, 64)
	tok := r.URL.Query().Get("t")
	if err != nil || err2 != nil || exp < time.Now().Unix() || !p.Public.Takes || s.recDir == "" ||
		!hmac.Equal([]byte(tok), []byte(s.takeToken(ws, id, exp))) {
		notFoundPage(w)
		return
	}
	t, rec, err := s.st.PageTake(r.Context(), ws, id)
	if err != nil || !t.Public { // revoked, unpublished or not own work: gone at once
		notFoundPage(w)
		return
	}
	w.Header().Set("X-Robots-Tag", "noindex")
	s.serveTakeFile(w, r, rec)
}

var publicTmpl = template.Must(template.New("p").Parse(`<!DOCTYPE html>
<html lang="nl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{{.Name}} · Akkoord</title>
{{if not .Indexable}}<meta name="robots" content="noindex, nofollow">
{{end}}<meta name="description" content="{{.Desc}}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Akkoord">
<meta property="og:locale" content="nl_NL">
<meta property="og:title" content="{{.Name}}">
<meta property="og:description" content="{{.Desc}}">
<meta property="og:url" content="{{.URL}}">
{{if .Image}}<meta property="og:image" content="{{.Image}}">
{{end}}<link rel="icon" href="/brand/favicon.svg" type="image/svg+xml">
{{if .Gigs}}<link rel="alternate" type="text/calendar" title="Optredens" href="/p/{{.Slug}}/agenda.ics">
{{end}}<style>
:root{color-scheme:light dark;--bg:light-dark(#fff7ec,#121110);--ink:light-dark(#141210,#f1ede8);--mut:light-dark(#6b645c,#a29a90);--line:light-dark(#e4dfd8,#2e2b28);--card:light-dark(#ffffff,#1c1a18);--acc:#e2462c;--wood:#2a1d16}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:720px;margin:0 auto;padding:24px 18px 40px;display:grid;gap:22px}
.top{background:var(--wood);color:#f4ece4}
.top div{max-width:720px;margin:0 auto;padding:28px 18px;display:flex;gap:18px;align-items:center}
.logo{width:96px;height:96px;border-radius:22px;object-fit:cover;flex:none;background:var(--acc);color:#fff;display:grid;place-items:center;font:800 36px/1 system-ui,sans-serif}
h1{margin:0;font-size:30px;line-height:1.1;font-weight:800}
h2{margin:0 0 8px;font-size:18px}
.meta{color:#cbbdb0;font-size:14px;margin-top:6px}
.bio{white-space:pre-line;margin:0}
section{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px 18px}
ul{list-style:none;margin:0;padding:0;display:grid;gap:10px}
.links{display:flex;flex-wrap:wrap;gap:8px}
.links a{display:inline-block;padding:8px 14px;border-radius:999px;border:1px solid var(--line);color:var(--ink);text-decoration:none;font-weight:600}
.links a:hover{border-color:var(--acc)}
.small{color:var(--mut);font-size:14px}
audio{width:100%;margin-top:4px}
footer{max-width:720px;margin:0 auto;padding:0 18px 32px;display:flex;align-items:center;gap:12px;color:var(--mut);font-size:14px}
footer img{width:44px;height:44px}
footer a{color:var(--acc);font-weight:700}
</style></head>
<body>
<header class="top"><div>{{if .Logo}}<img class="logo" src="/p/{{.Slug}}/logo" alt="">{{else}}<span class="logo" aria-hidden="true">{{.Initials}}</span>{{end}}
<div><h1>{{.Name}}</h1>{{if or .Region .Genres}}<p class="meta">{{.Region}}{{if and .Region .Genres}} · {{end}}{{range $i, $g := .Genres}}{{if $i}}, {{end}}{{$g}}{{end}}</p>{{end}}</div></div></header>
<main>
{{if .Bio}}<p class="bio" id="bio">{{.Bio}}</p>{{end}}
{{if .Links}}<nav class="links" aria-label="Links">{{range .Links}}<a href="{{index . 1}}" rel="noopener nofollow" target="_blank">{{index . 0}}</a>{{end}}</nav>{{end}}
{{if .Gigs}}<section id="gigs"><h2>Optredens</h2><ul>{{range .Gigs}}<li><b>{{.Date}}</b> · {{.Time}}{{if .Place}}<br><span class="small">{{.Place}}</span>{{end}}</li>{{end}}</ul>
<p class="small"><a href="/p/{{.Slug}}/agenda.ics">In je agenda zetten (.ics)</a></p></section>{{end}}
{{if .Takes}}<section id="takes"><h2>Opnames</h2><ul>{{range .Takes}}<li><b>{{.Name}}</b> <span class="small">{{.Date}}</span>
<audio controls preload="none" src="{{.Src}}"></audio></li>{{end}}</ul></section>{{end}}
{{if .Names}}<section id="names"><h2>Wie spelen er</h2><ul>{{range .Names}}<li>{{.Name}}{{if .Roles}} <span class="small">{{range $i, $r := .Roles}}{{if $i}}, {{end}}{{$r}}{{end}}</span>{{end}}</li>{{end}}</ul></section>{{end}}
</main>
<footer><img src="/brand/akkoord-logo.svg" alt=""><span>Een bandpagina op Akkoord. <a href="/" id="login">Muzikant? Log in</a></span></footer>
</body></html>
`))

package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"html/template"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/stronk-dev/akkoord/internal/instruments"
	"github.com/stronk-dev/akkoord/internal/invite"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/web"
)

// One public page per night (band leader's decision of 22 Dec 2026, P0-40;
// DESIGN §7.0.3): a link a host shares in a group chat or a story, with a
// preview card, and *Ik wil meespelen* for someone without an account.
//
//	GET /uitagenda/{id}          the night: kind, host, day and time, town or region, the
//	                             text, the instruments the host asks for, live and replay
//	                             links (the watch page is publicwatch.go), Ik wil meespelen
//	GET /uitagenda/{id}/og.jpg   the preview card (1200×630): the band's logo, else the
//	                             release card's own artwork (releasepreview.go)
//	GET /api/uitagenda/{id}      the same fields as JSON, for Erbij vragen (aanvraag.ts)
//
// The same rule as the agenda (store.PublicNight): only while the night is
// Openbaar, checked on every read; a night that stops being Openbaar is a
// 404 that points to the agenda; a cancelled or past one says so and offers
// no sign-up. Never the venue, the address, the planner place or note,
// participants or counts. Without an account *Ik wil meespelen* opens Erbij
// vragen (/aanvragen?muzikant=1&avond={id}) with the night attached: once
// the admin approves and the account is made, it signs up to play, waiting
// for the host like every new account, and the host is told (bandrequests.go).
// Signed in, it opens the night in the app (/scene/{id}).
// The page speaks the visitor's language (Accept-Language, the "night." keys).

func (s *server) publicNightRoutes(mux *http.ServeMux, lim *rateLimit) {
	mux.HandleFunc("GET /uitagenda/{id}", lim.wrap(s.nightPage))
	mux.HandleFunc("GET /uitagenda/{id}/og.jpg", lim.wrap(s.nightCard))
	mux.HandleFunc("GET /api/uitagenda/{id}", lim.wrap(s.nightJSON))
}

// nightLabels: the page's words per language, from the "night." keys, and
// instrument names from the "instrument." keys of the same catalogues.
var nightLabels = sync.OnceValue(func() map[string]map[string]string {
	out := make(map[string]map[string]string)
	for _, lang := range invite.Langs {
		data, err := web.Files.ReadFile("i18n/" + lang + ".json")
		var catalog map[string]string
		if err != nil || json.Unmarshal(data, &catalog) != nil {
			panic("missing night translations")
		}
		out[lang] = make(map[string]string)
		for key, text := range catalog {
			if strings.HasPrefix(key, "night.") || strings.HasPrefix(key, "instrument.") {
				out[lang][key] = text
			}
		}
	}
	return out
})

var nightLocales = map[string]string{"nl": "nl_NL", "en": "en_GB", "de": "de_DE", "fr": "fr_FR"}

func langIndex(lang string) noticeLanguage {
	for i, c := range noticeCodes {
		if c == lang {
			return noticeLanguage(i)
		}
	}
	return noticeNL
}

type nightText struct {
	lang   string
	labels map[string]string
}

func (t nightText) get(key string, args ...string) string {
	v := t.labels["night."+key]
	if v == "" {
		v = nightLabels()["nl"]["night."+key]
	}
	for i := 0; i+1 < len(args); i += 2 {
		v = strings.ReplaceAll(v, "{"+args[i]+"}", args[i+1])
	}
	return v
}

// instrument: a stored instrument word in the visitor's language (as typed when the list does not know it).
func (t nightText) instrument(word string) string {
	if i, ok := instruments.Exact(word); ok {
		if v := t.labels["instrument."+i.ID]; v != "" {
			return v
		}
	}
	return word
}

func (t nightText) list(words []string) string {
	out := make([]string, len(words))
	for i, w := range words {
		out[i] = t.instrument(w)
	}
	return strings.Join(out, ", ")
}

// when: "za 20 december · 20:30" in the visitor's language (the year only when it is not this year).
func (t nightText) when(e store.PublicEvent) string {
	l := langIndex(t.lang)
	d, err := time.Parse(time.DateOnly, e.Day)
	if err != nil {
		return e.Day
	}
	out := noticeWeekdays[l][d.Weekday()] + " " + l.day(e.Day)
	if d.Year() != time.Now().Year() {
		out += " " + strconv.Itoa(d.Year())
	}
	switch {
	case e.Start != "":
		out += " · " + e.Start
	case e.Part == "middag" || e.Part == "avond":
		out += " · " + t.get("part."+e.Part)
	}
	return out
}

func (s *server) nightLanguage(r *http.Request) nightText {
	acct, _ := s.publicViewer(r)
	lang := s.watchLanguage(r, acct)
	return nightText{lang: lang, labels: nightLabels()[lang]}
}

// publicNight: the night of the path while it is Openbaar and the agenda is on.
func (s *server) publicNight(r *http.Request) (store.PublicNight, bool) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 || !s.publicAgendaOn(r) {
		return store.PublicNight{}, false
	}
	n, err := s.st.PublicNight(r.Context(), id, s.now().Format(time.DateOnly))
	return n, err == nil
}

type nightStream struct{ Href, Label string }

type publicNightView struct {
	Lang, Locale, Title, Desc, URL, Image        string
	Fonts                                        template.CSS // the self-hosted fonts, content-hashed (as the app)
	Kind, KindKey, Host, Slug, When, Place, Text string
	Weekday, DayNum, Month                       string
	Cancelled, Past, Play, SignedIn              bool
	Wanted, PlayLine, PlayHref, SignupHref       string
	Streams                                      []nightStream
	T                                            map[string]string
	ID                                           int64
	Door                                         publicDoor // the place's name and Luisteren (publichouse.go)
}

func (s *server) nightPage(w http.ResponseWriter, r *http.Request) {
	t := s.nightLanguage(r)
	h := w.Header()
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Cache-Control", "no-cache, no-transform")
	h.Set("Vary", "Accept-Language, Cookie")
	h.Set("Content-Security-Policy", "default-src 'none'; img-src 'self'; font-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
	h.Set("X-Robots-Tag", "noindex, nofollow")
	h.Set("Referrer-Policy", "no-referrer")
	n, ok := s.publicNight(r)
	if !ok {
		w.WriteHeader(http.StatusNotFound)
		nightGoneTmpl.Execute(w, map[string]any{"Lang": t.lang, "Fonts": s.fontFaces(), "Line": t.get("gone"), "More": t.get("more"), "Title": t.get("agenda")})
		return
	}
	acct, _ := s.publicViewer(r)
	base := s.baseURL(r)
	id := strconv.FormatInt(n.ID, 10)
	v := publicNightView{Lang: t.lang, Locale: nightLocales[t.lang], Fonts: s.fontFaces(), ID: n.ID,
		Kind: t.get("kind." + n.Kind), KindKey: n.Kind, Host: n.BandName, Slug: n.Slug, When: t.when(n.PublicEvent),
		Text: n.Blurb, Cancelled: n.Cancelled, Past: n.Past && !n.Cancelled, Play: n.Play(), SignedIn: acct > 0}
	v.T = map[string]string{}
	for _, k := range []string{"agenda", "login", "cancelled", "past", "cancelledLine", "pastLine", "playH", "play", "haveAccount", "newAccount",
		"signup", "ics", "more", "address", "privacy", "hostDecides", "rulesLine"} {
		v.T[k] = t.get(k)
	}
	v.Door = s.publicDoor(r, "agenda") // the header links the agenda already
	v.Door.AgendaLabel, v.Door.ListenLabel = t.get("agenda"), t.get("listen")
	_, region := shownRegion(n.Region)
	switch {
	case n.City != "" && region != "":
		v.Place = n.City + " · " + t.get("region", "region", region)
	case n.City != "":
		v.Place = n.City
	case region != "":
		v.Place = t.get("region", "region", region)
	}
	if d, err := time.Parse(time.DateOnly, n.Day); err == nil {
		l := langIndex(t.lang)
		v.Weekday, v.DayNum = noticeWeekdays[l][d.Weekday()], strconv.Itoa(d.Day())
		mon := []rune(noticeMonths[l][d.Month()-1])
		if len(mon) > 3 {
			mon = mon[:3]
		}
		v.Month = string(mon)
	}
	if v.Play {
		switch {
		case n.Kind == "jam" && len(n.Open) > 0:
			v.Wanted = t.get("wanted", "list", t.list(n.Open))
		case n.Kind == "jam" && len(n.Instruments) > 0:
			v.PlayLine = t.get("full")
		case n.Kind == "open" && !n.Room:
			v.PlayLine = t.get("full")
		case n.Kind == "open":
			v.PlayLine = t.get("room")
		}
		if v.SignedIn {
			v.PlayHref = "/scene/" + id
		} else {
			v.PlayHref = "/aanvragen?muzikant=1&avond=" + id
		}
	}
	if n.Scene && n.Kind == "gig" && !n.Cancelled && !n.Past {
		v.SignupHref = "/scene/" + id
	}
	if !n.Cancelled && !n.Past {
		for _, row := range append(s.publicLiveRows(r.Context(), 0, n.ID), s.watchPlans(r.Context(), store.SceneLiveScope{}, 0)...) {
			if row.Event != n.ID {
				continue
			}
			label := t.get("streamLive")
			switch {
			case row.Upcoming:
				label = t.get("streamUpcoming")
			case row.Replay:
				label = t.get("streamReplay")
			}
			v.Streams = append(v.Streams, nightStream{Href: "/kijken/" + row.Key, Label: label})
		}
	}
	v.Title = v.Kind + " · " + n.BandName
	desc := []string{v.When}
	if v.Place != "" {
		desc = append(desc, v.Place)
	}
	if v.Wanted != "" {
		desc = append(desc, v.Wanted)
	}
	if n.Cancelled {
		v.Title = t.get("cancelled") + ": " + v.Title
	}
	v.Desc = strings.Join(desc, " · ")
	v.URL = base + "/uitagenda/" + id
	v.Image = base + "/uitagenda/" + id + "/og.jpg" + s.nightCardVersion(r, n)
	if err := nightTmpl.Execute(w, v); err != nil {
		serverErr(w, err)
	}
}

// ---------- the preview card ----------

// One card per band logo version (and one for nights without a logo): the
// artwork depends on nothing else, so the cache holds no night data.
var nightCards struct {
	sync.Mutex
	items map[string][]byte
}

func (s *server) nightCardVersion(r *http.Request, n store.PublicNight) string {
	if n.Band == 0 {
		return ""
	}
	if _, _, version, err := s.st.BandLogo(r.Context(), n.Band); err == nil && version != 0 {
		return "?v=" + strconv.FormatInt(version, 10)
	}
	return ""
}

func (s *server) nightCard(w http.ResponseWriter, r *http.Request) {
	n, ok := s.publicNight(r)
	if !ok {
		http.NotFound(w, r)
		return
	}
	var logo []byte
	key := "none"
	if n.Band != 0 {
		if _, b, version, err := s.st.BandLogo(r.Context(), n.Band); err == nil && len(b) > 0 {
			logo, key = b, fmt.Sprintf("%d/%d", n.Band, version)
		}
	}
	nightCards.Lock()
	data := nightCards.items[key]
	nightCards.Unlock()
	if data == nil {
		data = releaseCardJPEG(logo)
		nightCards.Lock()
		if nightCards.items == nil || len(nightCards.items) >= 24 {
			nightCards.items = make(map[string][]byte)
		}
		nightCards.items[key] = data
		nightCards.Unlock()
	}
	w.Header().Set("Content-Type", "image/jpeg")
	w.Header().Set("Cache-Control", "public, max-age=600, no-transform")
	w.Header().Set("X-Robots-Tag", "noindex")
	w.Write(data)
}

// ---------- JSON for Erbij vragen ----------

type nightInfo struct {
	ID          int64    `json:"id"`
	Kind        string   `json:"kind"`
	Host        string   `json:"host"`
	Day         string   `json:"day"`
	Part        string   `json:"part,omitempty"`
	Start       string   `json:"start,omitempty"`
	Region      string   `json:"region,omitempty"`
	RegionID    string   `json:"region_id,omitempty"`
	City        string   `json:"city,omitempty"`
	Instruments []string `json:"instruments"`
	Open        []string `json:"open"`
	Room        bool     `json:"room"`
	Rules       string   `json:"rules,omitempty"`
	Play        bool     `json:"play"`
	Cancelled   bool     `json:"cancelled,omitempty"`
	Past        bool     `json:"past,omitempty"`
}

func (s *server) nightJSON(w http.ResponseWriter, r *http.Request) {
	n, ok := s.publicNight(r)
	if !ok {
		writeErr(w, http.StatusNotFound, "not on the public agenda")
		return
	}
	_, region := shownRegion(n.Region)
	writeJSON(w, http.StatusOK, nightInfo{ID: n.ID, Kind: n.Kind, Host: n.BandName, Day: n.Day, Part: n.Part, Start: n.Start, Region: region, RegionID: regionKey(n.Region), City: n.City,
		Instruments: append([]string{}, n.Instruments...), Open: append([]string{}, n.Open...), Room: n.Room, Rules: n.Rules, Play: n.Play(), Cancelled: n.Cancelled, Past: n.Past})
}

// ---------- from the request to the night ----------

// nightForRequest checks the night a musician's request carries: Openbaar,
// a jam or open rehearsal, not cancelled or over; the house rules ticked; at
// a jam, an instrument the host asks for. Answers the refusal itself.
func (s *server) nightForRequest(w http.ResponseWriter, r *http.Request, q *store.BandRequest, id int64, inst string, rules bool) bool {
	if id == 0 {
		return true
	}
	var n store.PublicNight
	err := store.ErrNotFound
	if s.publicAgendaOn(r) {
		n, err = s.st.PublicNight(r.Context(), id, s.now().Format(time.DateOnly))
	}
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		serverErr(w, err)
		return false
	}
	if err != nil || !n.Play() {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "this night takes no sign-ups", "night": true})
		return false
	}
	if n.Rules != "" && !rules {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "house rules not ticked", "rules": true})
		return false
	}
	chosen := store.NightInstrument(n, inst, q.Instruments)
	if n.Kind == "jam" && chosen == "" {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "pick an instrument the host asks for", "night_instrument": true})
		return false
	}
	q.Night, q.NightInstrument, q.NightRules = n.ID, chosen, rules
	return true
}

// signUpFromRequest: the account made from a request that came from a
// night's page signs up to play there, waiting for the host (a new account
// is in probation, SOCIAL §4), and the host is told as for any sign-up
// that waits. Nothing when the night stopped being Openbaar, was cancelled
// or is over, or its rules were not ticked: the person then finds the night
// as anyone does.
func (s *server) signUpFromRequest(r *http.Request, ask store.NightAsk, own []string) {
	if ask.Event == 0 || ask.Account == 0 || !s.publicAgendaOn(r) {
		return
	}
	ctx := r.Context()
	n, err := s.st.PublicNight(ctx, ask.Event, s.now().Format(time.DateOnly))
	if err != nil || !n.Play() || n.Rules != "" && !ask.Rules {
		return
	}
	e, err := s.st.SceneEvent(ctx, ask.Event)
	if err != nil {
		return
	}
	if err := s.mayReach(ctx, ask.Account, e.HostAccount, "jam-signup"); err != nil && !errors.Is(err, errProbation) {
		return
	}
	added, err := s.st.SignUpRequested(ctx, e, ask.Account, store.NightInstrument(n, ask.Instrument, own))
	if err != nil || !added {
		return
	}
	hosts := []int64{e.HostAccount}
	if e.Band != 0 {
		hosts = s.st.HostAccounts(ctx, e.Band)
	}
	s.sceneNotify(r, e, "request", hosts, "")
	s.pingScene(r, e)
}

var nightGoneTmpl = template.Must(template.New("g").Parse(`<!DOCTYPE html>
<html lang="{{.Lang}}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>{{.Title}} · Akkoord</title><meta name="robots" content="noindex, nofollow"><link rel="icon" href="/brand/favicon.svg" type="image/svg+xml">
<style>{{.Fonts}}
:root{color-scheme:light dark;--bg:light-dark(#fff7ec,#121110);--ink:light-dark(#141210,#f1ede8);--line:light-dark(#eadfd2,#2e2b28);--card:light-dark(#fff,#1c1a18);--acct:light-dark(#c2361e,#ff7a5c)}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 Inter,system-ui,sans-serif}
main{max-width:560px;margin:48px auto;padding:20px;background:var(--card);border:1px solid var(--line);border-radius:14px;display:flex;gap:16px;align-items:center}
img{width:48px;height:48px;flex:none}a{color:var(--acct);font-weight:600}p{margin:0 0 6px}
</style></head><body><main id="gone"><img src="/brand/akkoord-logo.svg" alt=""><div><p>{{.Line}}</p><a href="/uitagenda" id="more">{{.More}}</a></div></main></body></html>
`))

var nightTmpl = template.Must(template.New("n").Parse(`<!DOCTYPE html>
<html lang="{{.Lang}}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{{.Title}} · Akkoord</title>
<meta name="robots" content="noindex, nofollow">
<meta name="description" content="{{.Desc}}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Akkoord">
<meta property="og:locale" content="{{.Locale}}">
<meta property="og:title" content="{{.Title}}">
<meta property="og:description" content="{{.Desc}}">
<meta property="og:url" content="{{.URL}}">
<meta property="og:image" content="{{.Image}}">
<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/brand/favicon.svg" type="image/svg+xml">
<link rel="canonical" href="{{.URL}}">
<style>
{{.Fonts}}
:root{color-scheme:light dark;--bg:light-dark(#fff7ec,#121110);--ink:light-dark(#141210,#f1ede8);--mut:light-dark(#6b645c,#a29a90);--line:light-dark(#eadfd2,#2e2b28);--card:light-dark(#ffffff,#1c1a18);--tile:light-dark(#fff1e0,#26221f);--acc:#e2462c;--acct:light-dark(#c2361e,#ff7a5c);--wood:#2a1d16;--gig:light-dark(#c2361e,#ff7a5c);--jam:light-dark(#2b8a3e,#69db7c);--open:light-dark(#1864ab,#74c0fc)}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 Inter,system-ui,-apple-system,"Segoe UI",sans-serif}
h1,h2{font-family:Archivo,Inter,system-ui,sans-serif;margin:0;line-height:1.15}
a{color:var(--acct)}
.wrap{max-width:720px;margin:0 auto;padding:0 20px}
.top{background:var(--wood);color:#f4ece4}
.top .wrap{display:flex;gap:12px;align-items:center;padding-top:14px;padding-bottom:14px}
.top img{width:36px;height:36px}
.top .back{color:#f4ece4;font-weight:700;text-decoration:none;font-family:Archivo,Inter,sans-serif;font-size:18px;flex:1}
.top .login{color:#f4ece4;text-decoration:none;font-weight:600;font-size:14px;border:1px solid #5a4638;border-radius:999px;padding:7px 14px;white-space:nowrap}
main.wrap{display:grid;gap:16px;padding-top:22px;padding-bottom:40px}
.night{display:grid;grid-template-columns:72px minmax(0,1fr);gap:18px;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:20px}
.date{display:grid;justify-items:center;align-content:start;background:var(--tile);border-radius:12px;padding:10px 4px;line-height:1.1;height:max-content}
.date span{font-size:12px;text-transform:uppercase;color:var(--mut);font-weight:600}
.date b{font:800 30px/1.1 Archivo,Inter,sans-serif}
.body{display:grid;gap:8px;min-width:0}
.tags{display:flex;gap:6px;flex-wrap:wrap}
.kind{font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--gig)}
.kind.jam{color:var(--jam)}.kind.open{color:var(--open)}
.off{font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:#fff;background:#c92a2a;border-radius:4px;padding:0 6px}
.off.past{background:var(--mut)}
h1{font-size:30px;font-weight:800;overflow-wrap:anywhere}
h1 a{color:var(--ink);text-decoration:none}
h1 a:hover{text-decoration:underline;text-decoration-color:var(--acc)}
.meta{color:var(--mut);margin:0}
.text{margin:0;white-space:pre-line;overflow-wrap:anywhere}
.note{margin:0;font-weight:600}
.acts{display:flex;flex-wrap:wrap;gap:10px 16px;align-items:center}
.btn{display:inline-flex;align-items:center;min-height:44px;background:var(--acc);color:#fff;text-decoration:none;font-weight:700;font-size:16px;border-radius:10px;padding:8px 18px}
.btn:hover{background:#c2361e}
.btn.ghost{background:none;color:var(--acct);border:1px solid var(--line)}
.play{background:var(--card);border:2px solid var(--acc);border-radius:16px;padding:20px;display:grid;gap:10px;scroll-margin-top:12px}
.play h2{font-size:22px}
.play p{margin:0}
.small{color:var(--mut);font-size:14px}
footer.wrap{display:flex;gap:12px;align-items:center;color:var(--mut);font-size:14px;padding-bottom:36px}
footer img{width:32px;height:32px;flex:none}
footer .door{display:inline-flex;flex-wrap:wrap;gap:4px 14px}
footer .house{font-weight:700;color:var(--ink)}
@media(max-width:600px){
.wrap{padding:0 14px}
.night{grid-template-columns:56px minmax(0,1fr);gap:12px;padding:16px}
.date b{font-size:24px}
h1{font-size:24px}
.btn{width:100%;justify-content:center}
}
</style></head>
<body>
<header class="top"><div class="wrap"><img src="/brand/akkoord-logo.svg" alt="Akkoord"><a class="back" href="/uitagenda" id="agenda">{{.T.agenda}}</a>{{if not .SignedIn}}<a class="login" href="/scene/{{.ID}}" id="login">{{.T.login}}</a>{{end}}</div></header>
<main class="wrap">
<article class="night{{if .Cancelled}} cancelled{{end}}" id="night" data-kind="{{.KindKey}}">
<div class="date" aria-hidden="true"><span>{{.Weekday}}</span><b>{{.DayNum}}</b><span>{{.Month}}</span></div>
<div class="body"><div class="tags"><span class="kind {{.KindKey}}">{{.Kind}}</span>{{if .Cancelled}}<span class="off">{{.T.cancelled}}</span>{{else if .Past}}<span class="off past">{{.T.past}}</span>{{end}}</div>
<h1 id="host">{{if .Slug}}<a href="/p/{{.Slug}}">{{.Host}}</a>{{else}}{{.Host}}{{end}}</h1>
<p class="meta" id="when">{{.When}}</p>
{{if .Place}}<p class="meta" id="place">{{.Place}}</p>{{end}}
{{if .Text}}<p class="text">{{.Text}}</p>{{end}}
{{if .Cancelled}}<p class="note" id="state">{{.T.cancelledLine}}</p>{{else if .Past}}<p class="note" id="state">{{.T.pastLine}}</p>{{end}}
{{if or .Streams .SignupHref (not .Cancelled)}}<div class="acts">{{range .Streams}}<a class="btn" href="{{.Href}}">{{.Label}}</a>{{end}}{{if .SignupHref}}<a class="btn" href="{{.SignupHref}}" id="signup">{{$.T.signup}}</a>{{end}}{{if not (or .Cancelled .Past)}}<a href="/uitagenda.ics?id={{.ID}}" id="ics">{{.T.ics}}</a>{{end}}</div>{{end}}
</div></article>
{{if .Play}}<section class="play" id="meespelen" aria-labelledby="playH"><h2 id="playH">{{.T.playH}}</h2>
{{if .Wanted}}<p id="wanted">{{.Wanted}}</p>{{end}}{{if .PlayLine}}<p id="playLine">{{.PlayLine}}</p>{{end}}
<p class="small">{{.T.hostDecides}}</p>
<div class="acts"><a class="btn" href="{{.PlayHref}}" id="play">{{.T.play}}</a>{{if not .SignedIn}}<a href="/scene/{{.ID}}" id="haveAccount">{{.T.haveAccount}}</a>{{end}}</div>
{{if not .SignedIn}}<p class="small" id="newAccount">{{.T.newAccount}}</p>{{end}}
</section>{{end}}
<p><a href="/uitagenda" id="more">{{.T.more}}</a></p>
</main>
<footer class="wrap"><img src="/brand/akkoord-logo.svg" alt=""><span>{{.T.address}} <span class="door">{{template "door" .Door}}<a href="/privacy">{{.T.privacy}}</a></span></span></footer>
</body></html>
` + doorTmpl))

package server

import (
	"encoding/json"
	"errors"
	"html/template"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"

	"github.com/stronk-dev/akkoord/internal/invite"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/web"
)

func (s *server) publicWatchRoutes(mux *http.ServeMux, limits *attempts) {
	wl := s.watchLim // per viewer and stream, not per address (W92, watchlimit.go)
	mux.HandleFunc("GET /kijken/{key}", wl.page(s.watchPage))
	mux.HandleFunc("GET /kijken/agenda/{event}", wl.page(s.watchPage))
	mux.HandleFunc("GET /api/kijken/agenda/{event}/status", wl.poll(s.planStatus))
	mux.HandleFunc("GET /api/kijken/{key}/status", wl.poll(s.watchLinkStatus))
	mux.HandleFunc("GET /kijken/kaart/{key}", wl.page(s.watchPreview)) // cached per band logo
	mux.HandleFunc("GET /kijken/ics/{key}", wl.page(s.kijkICS))
	mux.HandleFunc("POST /kijken/{key}", s.publicLiveLimit(limits, s.watchPage))
}

// Only an explicit play resolves the edge. Restrict both media and the
// WHEP exchange to that one HTTPS origin, never an API-supplied CSP string.
var watchHost = regexp.MustCompile(`^(?:[a-zA-Z0-9.-]+|\[[0-9a-fA-F:]+\])(?::[0-9]{1,5})?$`)

func watchOrigin(raw string) string {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.User != nil || !watchHost.MatchString(u.Host) || u.Fragment != "" {
		return ""
	}
	return "https://" + u.Host
}

// Render the isolated player with just its own messages. It never needs
// the application bundle or a copy of the account's settings.
var watchLabels = sync.OnceValue(func() map[string]map[string]string {
	out := make(map[string]map[string]string)
	for _, lang := range invite.Langs {
		data, err := web.Files.ReadFile("i18n/" + lang + ".json")
		var catalog map[string]string
		if err != nil || json.Unmarshal(data, &catalog) != nil {
			panic("missing watch translations")
		}
		out[lang] = make(map[string]string)
		for key, text := range catalog {
			if strings.HasPrefix(key, "watch.") {
				out[lang][strings.TrimPrefix(key, "watch.")] = text
			}
		}
	}
	return out
})

type watchView struct {
	Follow                    *viewerFollow
	Photos                    *watchPhotos // photos of the night under a replay (publicphotos.go)
	Login, Player, Releases   string
	State                     string       // the watch link's state (watchlink.go), or "" for an item's own key
	Key, Link                 string       // the stream's key for the player; the watch link's key
	Title, URL, Image, Desc   string       // the preview card (OpenGraph)
	Name                      string       // Afgelopen, not live: the public name, or ""
	Kijk                      bool         // a kijklink (E79): no share, follow or reminder
	KijkVia                   string       // the line under the heading: a band's link, or a person's
	ChatLogin                 string       // a kijklink live, no account: sign in to write
	ChatWrite                 bool         // a kijklink live, signed in: write on the page
	Agenda                    string       // a kijklink before the night: its .ics
	Page, PageLabel, Release  string       // Afgelopen: where to go next
	FollowMail                string       // a kijklink after the night: the band page's mail follow
	FollowForm                *followBlock // a public stream, signed out: Volgen per e-mail before, during and after (M49)
	Viewer                    bool         // signed in: the chat notice says where to talk along
	Lang                      string
	Labels                    map[string]string
	Text                      string
	Row                       publicLiveRow
	Grant                     publicLiveGrant
	Script, Protocol, Message string
	Fonts                     template.CSS
	Langs                     template.HTML // the language row in the footer
}

func (s *server) watchLanguage(r *http.Request, viewer int64) string {
	return s.visitorLanguage(r, viewer)
}

func (s *server) watchPage(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	h.Set("Cache-Control", "no-store, no-transform")
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("X-Robots-Tag", "noindex, nofollow")
	h.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
	h.Set("Content-Security-Policy", publicCSP("'none'"))
	key := r.PathValue("key")
	pageKey := key // the follow form comes back to this page
	ctx := r.Context()
	var row publicLiveRow
	var ok bool
	var res watchResolved
	if r.PathValue("event") != "" {
		// The night's poster moved to its one watch link.
		if id, err := strconv.ParseInt(r.PathValue("event"), 10, 64); err == nil && r.Method == http.MethodGet {
			if link := s.st.NightWatchKey(ctx, id); link != "" {
				http.Redirect(w, r, "/kijken/"+link, http.StatusFound)
				return
			}
		}
		row, ok = s.watchPlan(r)
		if ok && !row.Upcoming {
			http.Redirect(w, r, "/kijken/"+row.Key, http.StatusFound)
			return
		}
	} else if row, ok = s.publicLiveFor(r, key); !ok && validWatchKey(key) {
		if l, err := s.st.WatchLinkByKey(ctx, key); err == nil {
			res, ok = s.resolveWatch(r, l)
			if ok && res.App != "" && r.Method == http.MethodGet {
				http.Redirect(w, r, res.App, http.StatusFound)
				return
			}
			row = res.Row
		} else if kijk, found := s.resolveKijk(r, key); found {
			res, ok, row = kijk, true, kijk.Row
		}
	}
	// A kijklink that plays now: the page says so and its preview card is
	// the kijklink's own line.
	if ok && res.Kijk == nil && r.PathValue("event") == "" {
		if k, err := s.st.KijklinkByToken(ctx, key); err == nil {
			res.Kijk, res.Title = &k, row.Title
		}
	}
	acct, valid := s.publicViewer(r)
	lang := s.watchLanguage(r, acct)
	labels := watchLabels()[lang]
	langHeaders(w, r, lang)
	if !ok || !valid || res.App != "" {
		http.Error(w, labels["denied"], http.StatusNotFound)
		return
	}
	// A kijklink that names nobody (S89): the neutral line stands in.
	anon := res.Kijk != nil && res.State != kijkGone && row.Title == "" && res.Title == ""
	if anon {
		row.Title = labels["kijkAnon"]
	}
	text, _ := json.Marshal(labels)
	v := watchView{Langs: template.HTML(langSwitchHTML(textFor(lang), r)), Lang: lang, Labels: labels, Text: string(text), Row: row, Fonts: s.fontFaces(), Script: s.assets.hashed["watch.js"], State: res.State, Key: key}
	if res.State != "" {
		v.Link = key
		if res.Stream != "" {
			v.Key = res.Stream
		}
	}
	s.watchCard(r, &v, res)
	if res.Kijk != nil {
		v.Kijk = true
		// An event belongs to a band; a home or musician's stream is a person's (W63).
		v.KijkVia = labels["kijkVia"]
		if res.Kijk.Event == 0 {
			v.KijkVia = labels["kijkViaOwn"]
		}
		kijkPreview(&v, res)
		if anon && (res.State == watchEnded || res.State == watchIdle) {
			v.Name = labels["kijkAnon"]
		}
		if row.Upcoming && row.Date != "" {
			v.Agenda = "/kijken/ics/" + key
		}
	}
	if v.Kijk {
		// A kijklink viewer is a viewer without an account: no follow or
		// reminder for a band that is not public; a member of the stream's
		// audience who signed in may still talk along in the app.
		// Writing is signed-in only; whoever came in through the link and
		// is signed in writes along on this page (leader 22 Dec).
		if row.Conversation && !row.Replay {
			if acct == 0 {
				v.ChatLogin = "/live/k-" + key
			} else {
				v.ChatWrite = true
			}
		}
		if acct != 0 && row.Conversation && !row.Replay {
			if b, err := s.st.LiveStream(ctx, row.Stream); err == nil {
				if c, err := s.st.Frameworks(ctx); err == nil && s.mayWatch(ctx, c, b, acct) {
					v.Player = "/live/" + strconv.FormatInt(row.Stream, 10)
				}
			}
		}
	} else if row.Upcoming || row.Conversation {
		if acct == 0 {
			v.Login = "/live/k-" + key
			if row.Upcoming && v.Link == "" {
				v.Login = "/live/agenda-" + strconv.FormatInt(row.Event, 10)
			}
			v.FollowForm = s.watchFollowMail(r, row.Band, row.Host, pageKey, lang)
		} else {
			v.Follow = s.watchFollow(ctx, acct, row.Band, row.Host)
			if row.Conversation && !row.Replay {
				v.Player = "/live/" + strconv.FormatInt(row.Stream, 10)
			}
		}
		if row.Band != 0 {
			if page, e := s.st.BandPageOf(ctx, row.Band); e == nil && page.Public.On && page.Public.Takes {
				v.Releases = "/p/" + page.Public.Slug
			}
		}
		// Before the stream: the night in one's own calendar, no account needed.
		if row.Upcoming && row.Date != "" && v.Link != "" {
			v.Agenda = "/kijken/ics/" + v.Link
		}
	}
	switch {
	case v.Kijk:
		// After the night (or with live off) the family's link points on:
		// the band page, the night's release and following it by mail.
		switch res.State {
		case watchEnded, kijkNone, kijkGone, kijkDark:
			s.watchNext(ctx, &v, res)
			if res.Band != 0 && v.Page != "" && s.bandFollowsByID(ctx, res.Band) {
				v.FollowMail = v.Page + "#volgen"
			}
		}
	case res.State == watchEnded, res.State == watchIdle:
		s.watchNext(ctx, &v, res)
		if acct == 0 {
			v.Login = "/live/k-" + key
			v.FollowForm = s.watchFollowMail(r, res.Band, res.Host, pageKey, lang)
		} else {
			v.Follow = s.watchFollow(ctx, acct, res.Band, res.Host)
		}
	case res.State == watchPrivate:
		v.Login = "/live/k-" + key
	}
	v.Viewer = acct != 0
	key = v.Key
	if row.Replay {
		v.Photos = s.replayPhotos(r.Context(), row)
	}
	policy := "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; font-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; connect-src 'self'"
	status := http.StatusOK
	if res.State == kijkGone || res.State == kijkDark {
		status = http.StatusGone
	}
	if r.Method == http.MethodPost {
		if !sameOrigin(r) {
			http.Error(w, labels["forbidden"], 403)
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 1024)
		if r.ParseForm() != nil {
			http.Error(w, labels["badRequest"], 400)
			return
		}
		v.Protocol = r.PostForm.Get("protocol")
		part, err := strconv.Atoi(r.PostForm.Get("part"))
		if err != nil || part < 0 || part >= max(1, row.Parts) || (v.Protocol != "HLS" && (row.Replay || v.Protocol != "WHEP")) {
			http.Error(w, labels["badChoice"], 400)
			return
		}
		g, err := s.publicLiveGrant(r, key, v.Protocol, part)
		if errors.Is(err, store.ErrNotFound) {
			http.Error(w, labels["denied"], http.StatusNotFound)
			return
		}
		if edge := watchOrigin(g.URL); err == nil && edge != "" && g.Replay == row.Replay {
			policy += " " + edge + "; media-src " + edge
			if v.Protocol == "HLS" {
				policy += " blob:"
			}
			v.Grant = g
		} else {
			status = http.StatusServiceUnavailable
			v.Message = v.Labels["failed"]
		}
	}
	// Include the time spent resolving the edge in the initial offset.
	if v.Row.PremiereStart != 0 {
		v.Row.ServerNow = s.now().UnixMilli()
	}
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Content-Security-Policy", policy)
	w.WriteHeader(status)
	_ = watchTmpl.Execute(w, v)
}

var watchTmpl = template.Must(template.New("watch").Parse(`<!doctype html>
<html lang="{{.Lang}}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{{if .Title}}{{.Title}}{{else}}{{if .Row.Upcoming}}{{.Labels.soon}}{{else if .Row.Replay}}{{.Labels.replay}}{{else}}{{.Labels.live}}{{end}}{{if .Row.Title}} · {{.Row.Title}}{{end}}{{end}} · Akkoord</title>
<meta name="description" content="{{.Desc}}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Akkoord">
<meta property="og:title" content="{{.Title}}">
<meta property="og:description" content="{{.Desc}}">
<meta property="og:url" content="{{.URL}}">
<meta property="og:image" content="{{.Image}}">
<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta property="og:image:alt" content="{{.Title}}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="{{.Title}}">
<meta name="twitter:image" content="{{.Image}}">
<style>{{.Fonts}}
*{box-sizing:border-box}body{margin:0;background:#111b19;color:#fff9ed;font:17px/1.5 Inter,system-ui,sans-serif}
main{width:min(94%,1480px);margin:auto;padding:clamp(14px,3vw,32px) 0}
header,footer,.controls{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
header{margin-bottom:18px}header img{width:44px;height:44px}header .via{flex-basis:100%;margin:0;color:#bad0c8;font-size:15px}
h1{font:740 clamp(22px,3vw,40px)/1.1 Archivo,system-ui,sans-serif;overflow-wrap:anywhere;flex:1;margin:0}
.tag{color:#ffac80;font-weight:700}
.screen{background:#07100f;position:relative;display:grid;place-items:center;min-height:230px;border-radius:16px;overflow:hidden}
video{display:block;width:100%;height:min(68dvh,54vw);min-height:230px;background:#050909;object-fit:contain}
button{font:inherit;font-weight:700;padding:12px 22px;min-height:48px;cursor:pointer;border:none;background:#ff985f;color:#141b19;border-radius:28px}
button:focus-visible,a:focus-visible{outline:3px solid white;outline-offset:4px}
form{position:absolute;inset:0;display:grid;place-items:center;background:radial-gradient(ellipse at bottom,#22413b,#0c1616)}
[hidden]{display:none!important}.controls{margin-top:16px}.controls p{margin:0;flex:1 1 17em}
footer{color:#bad0c8;font-size:14px;margin-top:22px;border-top:1px solid #344843;padding-top:14px}a{color:inherit;padding-block:10px}
@media(max-width:700px){footer{display:flex;flex-wrap:wrap;align-items:center;gap:4px 18px}footer a{display:inline-flex;align-items:center;min-height:44px;padding-block:0}}
@media (pointer:coarse){footer a{display:inline-flex;align-items:center;min-height:44px}} /* COH-12: the same targets for a finger at any width */
.poster{text-align:center;background:radial-gradient(ellipse at bottom,#22413b,#0c1616);padding:clamp(28px,6vw,84px) 18px;border-radius:16px}
.poster strong{font:740 clamp(24px,4vw,48px)/1.15 Archivo,system-ui,sans-serif}
.poster p{color:#bad0c8}
.next{display:flex;flex-wrap:wrap;gap:12px;justify-content:center;margin-top:18px}
.next a,[data-share]{display:inline-flex;align-items:center;min-height:44px;background:#22413b;color:#fff9ed;border:1px solid #55796e;border-radius:28px;padding:8px 18px;text-decoration:none;font-weight:700}
.next a:first-child{background:#ff985f;color:#141b19;border:none}
a[data-replay],.social a,select{display:inline-flex;align-items:center;font:inherit;min-height:44px;background:#22413b;color:#fff9ed;border:1px solid #55796e;border-radius:28px;padding:8px 15px;text-decoration:none}
.screen>[role=status]{display:grid;justify-items:center;gap:18px;text-align:center;padding:24px 16px;margin:0;font-size:clamp(18px,2vw,26px)}
.screen a[data-replay]{background:#ff985f;color:#141b19;font-weight:700;border:none;padding:12px 24px}
.social{display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin-top:12px}
.social p{flex-basis:100%;margin:0;color:#bad0c8}
.social [aria-pressed=true]{color:#fff9ed;background:#22413b}
#details{color:#bad0c8;margin:12px 0}
.viewer{display:grid;gap:18px;grid-template-columns:minmax(0,1fr)}
aside{border-radius:16px;background:#1a2a27;display:flex;flex-direction:column;min-width:0;padding:16px;max-height:42dvh}
aside h2{margin:0 0 6px;font:700 20px/1.3 Archivo,system-ui,sans-serif}
aside p{margin:0}aside>p{color:#bad0c8;font-size:15px;padding-top:10px;border-top:1px solid #405752}
aside>p.next{border:none;justify-content:flex-start;margin-top:10px;padding:0}
aside form{display:flex;gap:8px;align-items:flex-end;margin-top:10px}aside textarea{flex:1;min-width:0;min-height:48px;resize:vertical;font:inherit;color:#fff9ed;background:#07100f;border:1px solid #55796e;border-radius:12px;padding:10px}
[role=log]{flex:1;overflow:auto;min-height:64px;overflow-wrap:anywhere;white-space:pre-wrap;padding:4px 0 10px}
[role=log] p+p{margin-top:10px}[role=log] b{color:#ffb48e;margin-right:8px}
@media(min-width:920px){.viewer:has(aside:not([hidden])){grid-template-columns:minmax(0,1fr) clamp(300px,27vw,380px)}aside{max-height:min(68dvh,54vw)}}
.langs{display:inline-flex;flex-wrap:wrap;gap:0 12px;align-items:center}.langs a,.langs b{display:inline-flex;align-items:center;min-height:44px;padding-block:0}.langs b{font-weight:700}
.social .volg{flex-basis:100%;margin:6px 0 0;max-width:none;text-align:left;background:rgba(255,249,237,.06);border-color:rgba(255,249,237,.16);color:#fff9ed}
.social .volg .volgsub{color:#bad0c8}.social .volg label{text-align:left}.social .volg .volgrow{max-width:560px}.social .volg .volgmsg{color:#172523}
.social .volg form{position:static;display:block;place-items:normal;background:none;inset:auto}
.social .volg button{border-radius:30px}.social .acct{flex-basis:100%;margin:0;color:#bad0c8}.social .acct a{color:#fff9ed;font-weight:700}
.photos{margin-top:22px}.photos h2{font:700 20px/1.3 Archivo,system-ui,sans-serif;margin:0 0 10px}
.photos .strip{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;padding:0}.photos .strip img{width:100%;aspect-ratio:1;object-fit:cover;border-radius:10px;display:block}
@media(max-width:600px){header{gap:8px}header img{width:32px;height:32px}h1{flex-basis:100%}video{height:55vw}.screen{border-radius:8px}}
</style><script defer src="/assets/{{.Script}}"></script></head>
<body><main data-key="{{.Key}}" data-link="{{.Link}}" data-state="{{.State}}" data-url="{{.URL}}" data-text="{{.Text}}" data-protocol="{{.Protocol}}" data-began="{{.Row.Started}}" data-ended="{{.Row.Stopped}}" data-expiry="{{.Row.Until}}" data-now="{{.Row.ServerNow}}" data-record="{{.Row.Recording}}" {{if .Row.PremiereStart}}data-start="{{.Row.PremiereStart}}" data-until="{{.Row.PremiereUntil}}"{{end}} data-replay="{{.Row.Replay}}" data-parts="{{.Row.Parts}}"{{if .Viewer}} data-viewer{{end}}>
{{$still := or (eq .State "ended") (eq .State "idle") (eq .State "private") (eq .State "gone") (eq .State "off") (eq .State "none") (eq .State "dark")}}
<header><img alt="Akkoord" src="/brand/akkoord-logo.svg"><span class="tag">{{if or (eq .State "gone") (eq .State "dark")}}{{.Labels.kijkGone}}{{else if eq .State "off"}}{{.Labels.kijkOff}}{{else if eq .State "none"}}{{.Labels.kijkNone}}{{else if eq .State "ended"}}{{.Labels.ended}}{{else if eq .State "idle"}}{{.Labels.notLive}}{{else if eq .State "private"}}{{.Labels.video}}{{else if .Row.Upcoming}}{{.Labels.soon}}{{else if .Row.PremiereStart}}{{.Labels.premiere}}{{else if .Row.Replay}}{{.Labels.replay}}{{else}}{{.Labels.live}}{{end}}</span><h1>{{if $still}}{{if and (ne .State "private") (ne .State "gone") (ne .State "dark")}}{{.Name}}{{end}}{{else}}{{.Row.Title}}{{end}}</h1>{{if and .Kijk (ne .State "gone") (ne .State "dark")}}<p class="via" data-kijk>{{.KijkVia}}</p>{{end}}</header>
<div class="viewer"><div>
{{if .Row.Upcoming}}
<section class="poster">
<strong data-countdown data-at="{{.Row.Scheduled}}" data-day="{{.Row.Date}}" data-clock="{{.Row.Start}}" data-part="{{.Row.Part}}"></strong>
<p>{{if .Kijk}}{{.Labels.kijkWait}}{{else}}{{.Labels.opens}}{{end}}</p>
{{if .Agenda}}<p class="next"><a href="{{.Agenda}}" data-ics download>{{.Labels.kijkAgenda}}</a></p>{{if .Kijk}}<p>{{.Labels.kijkNoAccount}}</p>{{end}}{{end}}
</section>{{end}}
{{if $still}}<section class="poster" data-still>
<strong>{{if or (eq .State "gone") (eq .State "dark")}}{{.Labels.kijkGone}}{{else if eq .State "off"}}{{.Labels.kijkOff}}{{else if eq .State "none"}}{{.Labels.kijkNone}}{{else if eq .State "ended"}}{{.Labels.ended}}{{else if eq .State "idle"}}{{.Labels.notLive}}{{else}}{{.Labels.video}}{{end}}</strong>
<p>{{if eq .State "gone"}}{{.Labels.kijkGoneText}}{{else if eq .State "dark"}}{{.Labels.kijkDarkText}}{{else if eq .State "off"}}{{.Labels.kijkOffText}}{{else if eq .State "none"}}{{.Labels.kijkNoneText}}{{else if eq .State "ended"}}{{.Labels.endedText}}{{else if eq .State "idle"}}{{.Labels.idle}}{{else}}{{.Labels.private}}{{end}}</p>
{{if or .Release .Page (eq .State "private")}}<p class="next">{{if .Release}}<a href="{{.Release}}" data-release>{{.Labels.release}}</a>{{end}}{{if .Page}}<a href="{{.Page}}" data-page>{{.PageLabel}}</a>{{end}}{{if .FollowMail}}<a href="{{.FollowMail}}" data-follow-mail>{{.Labels.followMail}}</a>{{end}}{{if eq .State "private"}}<a href="{{.Login}}" data-login>{{.Labels.login}}</a>{{end}}</p>{{end}}
</section>{{end}}
<div class="screen" {{if or .Row.Upcoming $still}}hidden{{end}}>
<video playsinline controls crossorigin="anonymous" aria-label="{{.Labels.video}}" data-source="{{.Grant.URL}}" data-exp="{{.Grant.Expires}}" data-part="{{.Grant.Part}}"></video>
<form method="post" {{if .Grant.URL}}hidden{{end}}>
<input type="hidden" name="protocol" value="HLS"><input type="hidden" name="part" value="{{.Grant.Part}}">
<button id="watch" type="submit" {{if .Row.Upcoming}}disabled{{end}}>{{if .Row.PremiereStart}}{{.Labels.join}}{{else if .Row.Replay}}{{.Labels.play}}{{else}}{{.Labels.watch}}{{end}}</button></form></div>
<div class="controls" {{if or .Row.Upcoming $still}}hidden{{end}}><p role="status">{{if .Message}}{{.Message}}{{else if .Grant.URL}}{{.Labels.connecting}}{{else}}{{.Labels.provider}}{{end}}</p>
{{if .Row.PremiereStart}}<button id="catchUp" type="button" hidden>{{.Labels.now}}</button><button id="restart" type="button" hidden>{{.Labels.fromStart}}</button>{{end}}
<button type="button" id="sound" hidden>{{.Labels.sound}}</button>
{{if .Row.Conversation}}<label hidden data-choice>{{.Labels.quality}} <select data-quality><option value="auto">{{.Labels.auto}}</option><option value="audio">{{.Labels.audio}}</option></select></label>{{end}}
{{if gt .Row.Parts 1}}<label>{{.Labels.part}} <select aria-label="{{.Labels.part}}"></select></label>{{end}}</div>
{{if .Row.Conversation}}<p id="details"></p>{{end}}
{{if or .Row.Conversation .Row.Upcoming (eq .State "ended") (eq .State "idle")}}
<div class="social">
{{if .Login}}{{with .FollowForm}}{{template "follow" .}}{{end}}<p class="acct" data-account>{{.Labels.haveAccount}} <a href="{{.Login}}" data-signin>{{.Labels.logIn}}</a></p>
{{else if .Follow}}{{if .Row.Upcoming}}<button type="button" data-live-remind {{if .Follow.Following}}hidden{{end}}>{{.Labels.remind}}</button>{{end}}
<button type="button" data-follow data-kind="{{.Follow.Kind}}" data-id="{{.Follow.ID}}" aria-pressed="{{.Follow.Following}}">{{if .Follow.Following}}{{.Labels.following}}{{else}}{{.Labels.follow}}{{end}}</button>{{end}}
{{if .Player}}<a href="{{.Player}}" data-talk>{{.Labels.talk}}</a>{{end}}
{{if and (or .Row.Upcoming (eq .State "idle")) (not .Login)}}<p data-hint>{{if .Follow}}{{if .Follow.Following}}{{.Labels.subscribed}}{{else}}{{.Labels.explain}}{{end}}{{end}}</p>{{end}}
{{if .Releases}}<a href="{{.Releases}}" data-releases hidden>{{.Labels.releases}}</a>{{end}}
</div>{{end}}
{{if and .Link (ne .State "private") (not .Kijk)}}<p class="social"><button type="button" data-share>{{.Labels.share}}</button><span role="status" data-shared></span></p>{{end}}
</div>{{if .Row.Conversation}}
<aside hidden><h2 id="chatTitle">{{.Labels.chat}}</h2><div role="log" tabindex="0" aria-labelledby="chatTitle" aria-live="polite"></div><p></p>
{{if .ChatLogin}}<p class="next"><a href="{{.ChatLogin}}" data-chat-signin>{{.Labels.login}}</a></p>{{end}}
{{if .ChatWrite}}<form data-chat-form hidden><textarea name="body" rows="2" maxlength="500" aria-label="{{.Labels.write}}" placeholder="{{.Labels.write}}"></textarea><button type="submit">{{.Labels.send}}</button></form>{{end}}</aside>{{end}}
</div>
{{with .Photos}}<section class="photos" id="replayPhotos"><h2>{{$.Labels.photos}}</h2><a class="strip" href="{{.Href}}">{{range .Thumbs}}<img src="{{.}}" alt="" loading="lazy">{{end}}</a><a href="{{.Href}}">{{$.Labels.photosAll}}</a></section>{{end}}
<noscript>{{.Labels.javascript}}</noscript>
<footer><span>Akkoord</span><a href="/uitagenda">{{.Labels.agenda}}</a><a href="/privacy">{{.Labels.privacy}}</a>{{.Langs}}</footer>
</main></body></html>` + followTemplate))

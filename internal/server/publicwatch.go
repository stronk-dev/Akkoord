package server

import (
	"errors"
	"html/template"
	"net/http"
	"net/url"
	"regexp"
	"strconv"

	"github.com/stronk-dev/akkoord/internal/store"
)

func (s *server) publicWatchRoutes(mux *http.ServeMux, limits *attempts) {
	mux.HandleFunc("GET /kijken/{key}", s.watchPage)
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

type watchView struct {
	Row                       publicLiveRow
	Grant                     publicLiveGrant
	Script, Protocol, Message string
	Fonts                     template.CSS
}

func (s *server) watchPage(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	h.Set("Cache-Control", "no-store, no-transform")
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("X-Robots-Tag", "noindex, nofollow")
	h.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
	h.Set("Content-Security-Policy", publicCSP("'none'"))
	key := r.PathValue("key")
	row, ok := s.publicLiveFor(r, key)
	if !ok {
		notFoundPage(w)
		return
	}
	v := watchView{Row: row, Fonts: s.fontFaces(), Script: s.assets.hashed["watch.js"]}
	policy := "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; font-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; connect-src 'self'"
	status := http.StatusOK
	if r.Method == http.MethodPost {
		if !sameOrigin(r) {
			http.Error(w, "Niet toegestaan.", 403)
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 1024)
		if r.ParseForm() != nil {
			http.Error(w, "Ongeldige aanvraag.", 400)
			return
		}
		v.Protocol = r.PostForm.Get("protocol")
		part, err := strconv.Atoi(r.PostForm.Get("part"))
		if err != nil || part < 0 || part >= max(1, row.Parts) || (v.Protocol != "HLS" && (row.Replay || v.Protocol != "WHEP")) {
			http.Error(w, "Ongeldige keuze.", 400)
			return
		}
		g, err := s.publicLiveGrant(r, key, v.Protocol, part)
		if errors.Is(err, store.ErrNotFound) {
			notFoundPage(w)
			return
		}
		if edge := watchOrigin(g.URL); err == nil && edge != "" && g.Replay == row.Replay {
			policy += " " + edge + "; media-src " + edge
			v.Grant = g
		} else {
			status = http.StatusServiceUnavailable
			v.Message = "De verbinding lukt even niet. Probeer het opnieuw."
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
<html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{{if .Row.Replay}}Terugkijken{{else}}Nu live{{end}}{{if .Row.Title}} · {{.Row.Title}}{{end}} · Akkoord</title>
<style>{{.Fonts}}
*{box-sizing:border-box}body{margin:0;background:#111b19;color:#fff9ed;font:17px/1.5 Inter,system-ui,sans-serif}
main{width:min(94%,1480px);margin:auto;padding:clamp(14px,3vw,32px) 0}
header,footer,.controls{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
header{margin-bottom:18px}header img{width:44px;height:44px}
h1{font:740 clamp(22px,3vw,40px)/1.1 Archivo,system-ui,sans-serif;overflow-wrap:anywhere;flex:1;margin:0}
.tag{color:#ffac80;font-weight:700}
.screen{background:#07100f;position:relative;display:grid;place-items:center;min-height:230px;border-radius:16px;overflow:hidden}
video{display:block;width:100%;height:min(68dvh,54vw);min-height:230px;background:#050909;object-fit:contain}
button{font:inherit;font-weight:700;padding:12px 22px;min-height:48px;cursor:pointer;border:none;background:#ff985f;color:#141b19;border-radius:28px}
button:focus-visible,a:focus-visible{outline:3px solid white;outline-offset:4px}
form{position:absolute;inset:0;display:grid;place-items:center;background:radial-gradient(ellipse at bottom,#22413b,#0c1616)}
[hidden]{display:none!important}.controls{margin-top:16px}.controls p{margin:0;flex:1 1 17em}
footer{color:#bad0c8;font-size:14px;margin-top:22px;border-top:1px solid #344843;padding-top:14px}a{color:inherit;padding-block:10px}
@media(max-width:600px){header{gap:8px}header img{width:32px;height:32px}h1{flex-basis:100%}video{height:55vw}.screen{border-radius:8px}}
</style><script defer src="/assets/{{.Script}}"></script></head>
<body><main {{if .Row.PremiereStart}}data-start="{{.Row.PremiereStart}}" data-until="{{.Row.PremiereUntil}}" data-now="{{.Row.ServerNow}}"{{end}} data-replay="{{.Row.Replay}}" data-parts="{{.Row.Parts}}">
<header><img alt="Akkoord" src="/brand/akkoord-logo.svg"><span class="tag">{{if .Row.PremiereStart}}Première{{else if .Row.Replay}}Terugkijken{{else}}Nu live{{end}}</span><h1>{{.Row.Title}}</h1></header>
<div class="screen">
<video playsinline controls crossorigin="anonymous" aria-label="Uitzending" data-source="{{.Grant.URL}}" data-exp="{{.Grant.Expires}}" data-part="{{.Grant.Part}}"></video>
<form method="post" {{if .Grant.URL}}hidden{{end}}>
<input type="hidden" name="protocol" value="HLS"><input type="hidden" name="part" value="{{.Grant.Part}}">
<button id="watch" type="submit">{{if .Row.PremiereStart}}Meekijken{{else if .Row.Replay}}Opname afspelen{{else}}Live kijken{{end}}</button></form></div>
<div class="controls"><p role="status">{{if .Message}}{{.Message}}{{else if .Grant.URL}}Verbinden…{{else}}Als je afspeelt, maakt je browser verbinding met Frameworks.{{end}}</p>
{{if .Row.PremiereStart}}<button id="catchUp" type="button" hidden>Nu meekijken</button><button id="restart" type="button" hidden>Vanaf het begin</button>{{end}}
<button type="button" id="sound" hidden>Geluid aan</button>
{{if gt .Row.Parts 1}}<label>Deel <select aria-label="Deel van de opname"></select></label>{{end}}</div>
<noscript>Schakel JavaScript in om te kijken.</noscript>
<footer><span>Akkoord</span><a href="/uitagenda">Uitagenda</a><a href="/privacy">Privacy</a></footer>
</main></body></html>`))

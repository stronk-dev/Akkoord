package server

import (
	"encoding/json"
	"html/template"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/stronk-dev/akkoord/internal/invite"
	"github.com/stronk-dev/akkoord/web"
)

// The helper's camera page (camera.go): the night's facts the helper needs
// (day, start, place, address, the contact when the maker ticked it) and
// the camera, in the browser's language. No app bundle, only camera.js;
// nothing of the band beyond its name, no set, no members, no chat.

var cameraLabels = sync.OnceValue(func() map[string]map[string]string {
	out := make(map[string]map[string]string)
	for _, lang := range invite.Langs {
		data, err := web.Files.ReadFile("i18n/" + lang + ".json")
		var catalog map[string]string
		if err != nil || json.Unmarshal(data, &catalog) != nil {
			panic("missing camera translations")
		}
		out[lang] = make(map[string]string)
		for key, text := range catalog {
			if strings.HasPrefix(key, "cameralink.") {
				out[lang][strings.TrimPrefix(key, "cameralink.")] = text
			}
		}
	}
	return out
})

type cameraView struct {
	Lang, Text, Script, Token, Phase, Day string
	Band, Person, Maker, Date             string
	Start, Soundcheck, Place, Address     string
	Contact, Phone                        string
	Labels                                map[string]string
	Fonts                                 template.CSS
	Hello, Heading, Title, Preview        string
	ForName, When                         string
	Ask, AskContact                       string // the dead ends: whom to ask, and the contact when ticked
	Langs                                 template.HTML
}

func camFill(s string, kv ...string) string {
	for i := 0; i+1 < len(kv); i += 2 {
		s = strings.ReplaceAll(s, "{"+kv[i]+"}", kv[i+1])
	}
	return s
}

// cameraPage serves /optreden/{token} when the token is a camera link
// (working or not); false when it is not one, for the other gig links.
func (s *server) cameraPage(w http.ResponseWriter, r *http.Request, tok string) bool {
	ctx := r.Context()
	cam, err := s.st.CameraByToken(ctx, tok)
	if err != nil {
		return false
	}
	e, err := s.st.SceneEvent(ctx, cam.Event)
	if err != nil {
		return false
	}
	// Dutch unless the browser names a language we have: a chat app's
	// preview crawler sends none or "*", and the band is Dutch-speaking
	// by default.
	lang := chosenLang(r) // the page's language row, then the browser
	if lang == "" {
		lang = cameraLang(r.Header.Get("Accept-Language"))
	}
	langHeaders(w, r, lang)
	labels := cameraLabels()[lang]
	text, _ := json.Marshal(labels)
	l := noticeNL
	for i, code := range noticeCodes {
		if code == lang {
			l = noticeLanguage(i)
		}
	}
	day := ""
	if d, err := time.Parse(time.DateOnly, e.Day); err == nil {
		day = noticeWeekdays[l][d.Weekday()] + " " + l.day(e.Day)
	}
	v := cameraView{Lang: lang, Text: string(text), Script: s.assets.hashed["camera.js"], Token: tok,
		Phase: s.cameraPhase(ctx, cam, e, time.Now()), Day: e.Day, Band: e.BandName, Person: cam.Person,
		Maker: s.actorName(ctx, cam.Maker, e.Band), Date: day, Start: e.Start, Labels: labels, Fonts: s.fontFaces()}
	v.Place, v.Address = e.Venue, e.Address
	if e.Band != 0 {
		if ev, err := s.st.Event(ctx, e.Band, e.ID); err == nil {
			v.Place, v.Start = ev.Place, ev.Start
			if ev.Details != nil {
				p := ev.Details.Public()
				v.Address, v.Soundcheck = p.Address, p.Soundcheck
				if p.SetStart != "" && v.Start == "" {
					v.Start = p.SetStart
				}
				if cam.Contact {
					v.Contact, v.Phone = ev.Details.Contact, ev.Details.Phone
				}
			}
		}
	}
	v.Langs = template.HTML(langSwitchHTML(textFor(lang), r))
	v.Title = camFill(labels["title"], "band", v.Band)
	v.Heading = camFill(labels["heading"], "band", v.Band)
	v.Hello = camFill(labels["hello"], "name", v.Person, "maker", v.Maker)
	v.ForName = camFill(labels["forName"], "name", v.Person)
	if open, _, ok := cameraWindow(e); ok {
		// Opens on the night's own day, or (an after-midnight start) the day before.
		openDay := day
		if od := open.Format(time.DateOnly); od != e.Day {
			if d, err := time.Parse(time.DateOnly, od); err == nil {
				openDay = noticeWeekdays[l][d.Weekday()] + " " + l.day(od)
			}
		}
		v.When = camFill(labels["before"], "day", openDay, "time", open.Format("15:04"))
	}
	// The dead ends name who to ask: the maker, and the contact when ticked.
	v.Ask = camFill(labels["askMaker"], "maker", v.Maker)
	if v.Maker == "" {
		v.Ask = labels["ask"]
	}
	if v.Contact != "" {
		v.AskContact = camFill(labels["askContact"], "contact", strings.Join(nonEmpty(v.Contact, v.Phone), " · "))
	}
	place := v.Place
	if place == "" {
		place = v.Address
	}
	v.Preview = strings.Join(nonEmpty(day, place, camFill(labels["forName"], "name", v.Person)), " · ")
	h := w.Header()
	h.Set("Cache-Control", "no-store")
	h.Set("X-Robots-Tag", "noindex")
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("Permissions-Policy", "camera=(self), microphone=(self), geolocation=()")
	// The ingest edge is only known once the key is made, so connect-src
	// allows https; camera.js connects to the edge this server resolved.
	h.Set("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; font-src 'self'; img-src 'self'; media-src 'self' blob: mediastream:; connect-src 'self' https:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
	h.Set("Content-Type", "text/html; charset=utf-8")
	status := http.StatusOK
	if v.Phase == "ingetrokken" || v.Phase == "verlopen" || v.Phase == "afgezegd" || v.Phase == "liveuit" {
		status = http.StatusGone
	}
	w.WriteHeader(status)
	_ = cameraTmpl.Execute(w, v)
	return true
}

func nonEmpty(xs ...string) []string {
	var out []string
	for _, x := range xs {
		if strings.TrimSpace(x) != "" {
			out = append(out, x)
		}
	}
	return out
}

var cameraTmpl = template.Must(template.New("camera").Parse(`<!doctype html>
<html lang="{{.Lang}}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex"><meta name="referrer" content="no-referrer">
<meta property="og:type" content="website"><meta property="og:site_name" content="Akkoord"><meta property="og:title" content="{{.Title}}"><meta property="og:description" content="{{.Preview}}"><meta name="description" content="{{.Preview}}">
<title>{{.Title}} · Akkoord</title>
<style>{{.Fonts}}
:root{color-scheme:light dark;--bg:light-dark(#fff,#121110);--ink:light-dark(#141210,#f1ede8);--mut:light-dark(#6b645c,#a29a90);--line:light-dark(#e4dfd8,#2e2b28);--card:light-dark(#f6f3ef,#1c1a18);--acc:#e2462c;--ok:light-dark(#1d6b3a,#7fd69c)}
*{box-sizing:border-box;min-width:0}html,body{height:100%}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 Inter,system-ui,sans-serif;-webkit-font-smoothing:antialiased}
h1,h2,h3{font-family:Archivo,Inter,sans-serif;line-height:1.1;margin:0}
button,select{font:inherit;color:inherit}button{cursor:pointer}
:focus-visible{outline:2px solid #1f45c7;outline-offset:2px}
[hidden]{display:none!important}
svg.i{width:18px;height:18px;stroke:currentColor;fill:none;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;flex:none;vertical-align:-4px}
.hd{display:flex;align-items:center;gap:10px;min-height:56px;padding:8px 16px;border-bottom:1px solid var(--line)}
.hd b{font:700 18px Archivo,Inter,sans-serif}.hd small{color:var(--mut);font-size:14px;margin-left:6px}
main{max-width:1180px;margin:0 auto}
.scr{padding:16px;display:grid;gap:14px}
.sub{color:var(--mut);margin:0}
.blk{background:var(--card);border-radius:12px;padding:14px}
.blk h3{font-size:17px;display:flex;gap:8px;align-items:center;margin-bottom:8px}
dl{display:grid;grid-template-columns:max-content 1fr;gap:4px 14px;margin:0}dt{color:var(--mut)}dd{margin:0;overflow-wrap:anywhere}
.steps{list-style:none;margin:0;padding:0;display:grid;gap:8px}.steps li{display:flex;gap:10px;align-items:flex-start}
.note{color:var(--mut);font-size:14px;margin:10px 0 0}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:48px;padding:0 18px;border:1.5px solid var(--line);border-radius:10px;background:var(--bg);font-weight:650}
.btn.pri,.go{background:var(--acc);border-color:var(--acc);color:#fff}
.go{min-height:64px;width:100%;border-radius:14px;font:700 20px Archivo,Inter,sans-serif;border:0;display:flex;align-items:center;justify-content:center;gap:10px}
.row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.cam{position:relative;background:#050505;color:#fff;min-height:calc(100dvh - 57px);display:grid;grid-template-rows:auto 1fr auto;overflow:hidden}
.cam video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;background:#111}
.ov{position:relative;z-index:1;display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:12px}
.ov.b{grid-row:3;flex-direction:column;align-items:stretch;background:linear-gradient(transparent,#000c 40%);padding:28px 14px calc(14px + env(safe-area-inset-bottom))}
.pill{display:inline-flex;gap:6px;align-items:center;background:#000a;border-radius:999px;padding:4px 10px;font-size:14px}
.livep{background:var(--acc);color:#fff;border-radius:6px;padding:2px 10px;font:800 15px Archivo,Inter,sans-serif;letter-spacing:.06em}
.fixed{display:flex;flex-wrap:wrap;gap:6px}
.cam .btn{background:#fff2;border-color:#fff4;color:#fff}
.cam select{background:#000a;color:#fff;border:1px solid #fff4;border-radius:10px;min-height:44px;padding:0 10px;max-width:100%}
.cam label{display:flex;gap:8px;align-items:center;font-size:14px}
.hint{display:flex;gap:10px;align-items:center;background:#fff;color:#141210;border-radius:12px;padding:10px 12px;font-weight:700;font-size:18px}
.hint small{display:block;font-weight:500;font-size:13px;color:#6b645c}
.hold{min-height:64px;width:100%;border-radius:14px;border:2px solid #fff6;background:#0009;color:#fff;font:700 18px Archivo,Inter,sans-serif;display:flex;align-items:center;justify-content:center;gap:10px;position:relative;overflow:hidden}
.hold i{position:absolute;left:0;top:0;bottom:0;width:0;background:#e2462c66;transition:none}
.hold.on i{width:100%;transition:width 1s linear}
.secret{display:grid;gap:8px;background:#000b;border-radius:12px;padding:12px}
.secret input{font:14px ui-monospace,Menlo,monospace;background:#fff1;color:#fff;border:1px solid #fff4;border-radius:8px;padding:8px;width:100%}
.state{display:grid;justify-items:center;text-align:center;gap:12px;padding:48px 20px}
.state .big{width:72px;height:72px;border-radius:50%;display:grid;place-items:center;background:var(--card)}
.state .big svg{width:34px;height:34px}
.state h2{font-size:24px}.state p{max-width:36ch;margin:0;color:var(--mut)}
.trybox video{width:100%;max-height:50dvh;border-radius:12px;background:#111;object-fit:cover}
[role=status]{min-height:1.5em}
.langfoot{padding:8px 16px 16px;color:var(--mut);font-size:14px}.langfoot a{color:inherit}
` + langCSS + `
.bars{display:inline-flex;gap:2px;align-items:flex-end;height:14px}.bars i{width:3px;background:#fff;border-radius:1px}
@media(min-width:900px){
 .scr{grid-template-columns:minmax(0,1fr) minmax(0,1fr);align-items:start;padding:24px}
 .scr>.wide{grid-column:1/-1}
 .cam{min-height:calc(100dvh - 57px);grid-template-columns:minmax(0,1fr) 360px;grid-template-rows:auto 1fr}
 .cam video{position:relative;grid-column:1;grid-row:1/3;border-radius:12px;margin:20px}
 .cam .ov.t{grid-column:1;grid-row:1;margin:20px}
 .cam .ov.b{grid-column:2;grid-row:1/3;background:none;justify-content:flex-end;padding:20px}
}
</style><script defer src="/assets/{{.Script}}"></script></head>
<body><main data-text="{{.Text}}" data-token="{{.Token}}" data-phase="{{.Phase}}" data-day="{{.Day}}" data-band="{{.Band}}" data-maker="{{.Maker}}" data-person="{{.Person}}" data-ask="{{.Ask}}" data-ask-contact="{{.AskContact}}">
<header class="hd"><b>{{.Band}}</b><small>{{.ForName}}</small></header>
<section id="brief" class="scr">
<div class="wide"><h1 style="font-size:26px">{{.Heading}}</h1><p class="sub">{{.Hello}}</p></div>
<div class="blk"><h3>{{.Date}}</h3><dl>
{{if .Place}}<dt>{{.Labels.where}}</dt><dd>{{.Place}}{{if .Address}}, {{.Address}}{{end}}</dd>{{else if .Address}}<dt>{{.Labels.where}}</dt><dd>{{.Address}}</dd>{{end}}
{{if .Start}}<dt>{{.Labels.start}}</dt><dd>{{.Start}}{{if .Soundcheck}} · {{.Labels.soundcheck}} {{.Soundcheck}}{{end}}</dd>{{end}}
{{if .Contact}}<dt>{{.Labels.contact}}</dt><dd>{{.Contact}}{{if .Phone}} · <a href="tel:{{.Phone}}">{{.Phone}}</a>{{end}}</dd>{{end}}
</dl></div>
<div class="blk"><h3>{{.Labels.todo}}</h3><ul class="steps"><li>{{.Labels.step1}}</li><li>{{.Labels.step2}}</li><li>{{.Labels.step3}}</li><li>{{.Labels.step4}}</li></ul>
<div class="row" style="margin-top:12px"><button type="button" class="btn pri" id="arm" hidden>{{.Labels.arm}}</button><button type="button" class="btn" id="try">{{.Labels.try}}</button></div>
<div class="trybox" id="trybox" hidden><video playsinline muted autoplay></video><p class="note">{{.Labels.tryNote}}</p></div>
<p class="note" id="when">{{.When}}</p>
<p class="note">{{.Labels.privacy}}</p></div>
</section>
<section id="cam" class="cam" hidden></section>
<section id="state" hidden></section>
<p role="status" class="sub" style="padding:0 16px"></p>
<footer class="langfoot">{{.Langs}}</footer>
</main></body></html>`))

// cameraLang picks the page's language from the Accept-Language header.
func cameraLang(header string) string {
	lang := invite.Negotiate("", header)
	if lang == "en" && !acceptsEnglish(header) {
		return "nl"
	}
	return lang
}

// acceptsEnglish reports whether an Accept-Language header names English
// itself, rather than English being Negotiate's fallback.
func acceptsEnglish(header string) bool {
	for _, part := range strings.Split(header, ",") {
		tag, _, _ := strings.Cut(strings.TrimSpace(part), ";")
		if primary, _, _ := strings.Cut(strings.ToLower(tag), "-"); primary == "en" {
			return true
		}
	}
	return false
}

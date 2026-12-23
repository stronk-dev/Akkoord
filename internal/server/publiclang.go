package server

import (
	"encoding/json"
	"fmt"
	"github.com/stronk-dev/akkoord/internal/instruments"
	"html/template"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/stronk-dev/akkoord/internal/invite"
	"github.com/stronk-dev/akkoord/web"
)

// The public pages speak the visitor's language (DESIGN §14, P0-45): band
// pages (/p), release and post pages, /uitagenda and a night's page,
// /muzikant, /luisteren, a gig link (/optreden: a brief, a task, a stage
// plot), a lesson brief (/lesbrief) and /kijken. The language is, in order:
//
//  1. ?lang=nl|en|de|fr, the switch in the page's footer; the choice is kept
//     in the functional cookie ak_lang (this browser only, 400 days), which
//     the app shell reads too while signed out (language.ts);
//  2. that cookie;
//  3. the signed-in visitor's own language (Ik → Instellingen → Taal);
//  4. the browser's Accept-Language (Dutch when it sends none, English
//     when it asks for none of the four).
//
// The words come from the "pub." keys of the app's catalogues (and "night.",
// "instrument."), with Dutch as the fallback for a missing key. Band, song,
// place and person names, bios and posts never translate.

const langCookie = "ak_lang"

// pubCatalog: every public page's words per language.
var pubCatalog = sync.OnceValue(func() map[string]map[string]string {
	out := make(map[string]map[string]string)
	for _, lang := range invite.Langs {
		data, err := web.Files.ReadFile("i18n/" + lang + ".json")
		var catalog map[string]string
		if err != nil || json.Unmarshal(data, &catalog) != nil {
			panic("missing public page translations")
		}
		out[lang] = make(map[string]string)
		for key, text := range catalog {
			if strings.HasPrefix(key, "pub.") || strings.HasPrefix(key, "night.") || strings.HasPrefix(key, "instrument.") {
				out[lang][key] = text
			}
		}
	}
	return out
})

func knownLang(code string) bool {
	for _, l := range invite.Langs {
		if l == code {
			return true
		}
	}
	return false
}

// chosenLang: the switch's choice in the query or the cookie ("" when none).
func chosenLang(r *http.Request) string {
	if q := r.URL.Query().Get("lang"); knownLang(q) {
		return q
	}
	if c, err := r.Cookie(langCookie); err == nil && knownLang(c.Value) {
		return c.Value
	}
	return ""
}

// requestLang: the language without an account (short error pages).
func requestLang(r *http.Request) string {
	if l := chosenLang(r); l != "" {
		return l
	}
	return invite.Negotiate("", acceptLang(r))
}

// acceptLang: the request's Accept-Language, or Dutch when it names no
// language (no header, or only "*" as link-preview fetchers and scripts send).
func acceptLang(r *http.Request) string {
	header := r.Header.Get("Accept-Language")
	for _, part := range strings.Split(header, ",") {
		tag, _, _ := strings.Cut(strings.TrimSpace(part), ";")
		if tag = strings.TrimSpace(tag); tag != "" && tag != "*" {
			return header
		}
	}
	return "nl"
}

// visitorLanguage: the language of a public page for this request (see above).
func (s *server) visitorLanguage(r *http.Request, viewer int64) string {
	if l := chosenLang(r); l != "" {
		return l
	}
	var pref struct{ Lang string }
	if viewer > 0 {
		if doc, err := s.st.MemberSettings(r.Context(), viewer); err == nil {
			_ = json.Unmarshal(doc.Settings, &pref)
		}
	}
	return invite.Negotiate(pref.Lang, acceptLang(r))
}

// langHeaders: the response varies by language; a switch tap is remembered.
func langHeaders(w http.ResponseWriter, r *http.Request, lang string) {
	h := w.Header()
	h.Add("Vary", "Accept-Language, Cookie")
	h.Set("Content-Language", lang)
	if q := r.URL.Query().Get("lang"); knownLang(q) {
		http.SetCookie(w, &http.Cookie{Name: langCookie, Value: q, Path: "/", MaxAge: 400 * 24 * 3600,
			Secure: secure(r), SameSite: http.SameSiteLaxMode})
	}
}

// pubText: one page's words in one language.
type pubText struct {
	Lang  string
	l     noticeLanguage
	words map[string]string
}

func textFor(lang string) pubText {
	if !knownLang(lang) {
		lang = "nl"
	}
	return pubText{Lang: lang, l: langIndex(lang), words: pubCatalog()[lang]}
}

// pageText: the visitor's words for this request, without touching the headers.
func (s *server) pageText(r *http.Request) pubText {
	acct, _ := s.publicViewer(r)
	return textFor(s.visitorLanguage(r, acct))
}

// publicText resolves the visitor's language, sets the headers and returns its words.
func (s *server) publicText(w http.ResponseWriter, r *http.Request) pubText {
	t := s.pageText(r)
	langHeaders(w, r, t.Lang)
	return t
}

// T: the key's text with {name} placeholders filled from name, value pairs.
func (t pubText) T(key string, args ...any) string {
	v := t.words[key]
	if v == "" {
		v = pubCatalog()["nl"][key]
	}
	if v == "" {
		v = key
	}
	for i := 0; i+1 < len(args); i += 2 {
		v = strings.ReplaceAll(v, "{"+fmt.Sprint(args[i])+"}", fmt.Sprint(args[i+1]))
	}
	return v
}

// N: the plural form of key for n (key_one or key_other), {n} filled in.
func (t pubText) N(key string, n int, args ...any) string {
	k := key + "_other"
	if n == 1 {
		k = key + "_one"
	}
	return t.T(k, append([]any{"n", n}, args...)...)
}

// Locale: the og:locale of the language.
func (t pubText) Locale() string { return nightLocales[t.Lang] }

// Date: "20 december 2026" in the language (an ISO day; anything else unchanged).
func (t pubText) Date(day string) string { return t.l.date(day) }

// Day: "20 december" in the language.
func (t pubText) Day(day string) string { return t.l.day(day) }

// Weekday: the short weekday of an ISO day ("za", "Sat", "Sa", "sam.").
func (t pubText) Weekday(day string) string {
	d, err := time.Parse(time.DateOnly, day)
	if err != nil {
		return ""
	}
	return noticeWeekdays[t.l][d.Weekday()]
}

// MonthShort: the first three letters of the month of an ISO day.
func (t pubText) MonthShort(day string) string {
	d, err := time.Parse(time.DateOnly, day)
	if err != nil {
		return ""
	}
	m := []rune(noticeMonths[t.l][d.Month()-1])
	if len(m) > 3 {
		m = m[:3]
	}
	return string(m)
}

// Long: "za 20 december 2026", the weekday and the full date.
func (t pubText) Long(day string) string {
	if w := t.Weekday(day); w != "" {
		return w + " " + t.Date(day)
	}
	return day
}

// When: the weekday and day ("za 20 december"), the year when it is not this year.
func (t pubText) When(day string) string {
	d, err := time.Parse(time.DateOnly, day)
	if err != nil {
		return day
	}
	out := t.Weekday(day) + " " + t.Day(day)
	if d.Year() != time.Now().Year() {
		out += " " + strconv.Itoa(d.Year())
	}
	return out
}

// Langs: the footer switch, each language named in itself; the current one is not a link.
type langLink struct {
	Code, Name, Href string
	Current          bool
}

var langNames = map[string]string{"nl": "Nederlands", "en": "English", "de": "Deutsch", "fr": "Français"}

func (t pubText) Links(r *http.Request) []langLink {
	out := make([]langLink, 0, len(invite.Langs))
	for _, code := range invite.Langs {
		q := r.URL.Query()
		q.Set("lang", code)
		u := url.URL{Path: r.URL.Path, RawQuery: q.Encode()}
		out = append(out, langLink{Code: code, Name: langNames[code], Href: u.String(), Current: code == t.Lang})
	}
	return out
}

// langSwitchHTML: the switch for the pages built as strings (gig and lesson links).
func langSwitchHTML(t pubText, r *http.Request) string {
	e := template.HTMLEscapeString
	var sb strings.Builder
	sb.WriteString(`<nav class="langs" id="pubLangs" aria-label="` + e(t.T("pub.language")) + `">`)
	for _, l := range t.Links(r) {
		if l.Current {
			sb.WriteString(`<b lang="` + l.Code + `" aria-current="true">` + l.Name + `</b>`)
		} else {
			sb.WriteString(`<a href="` + e(l.Href) + `" lang="` + l.Code + `" hreflang="` + l.Code + `" rel="nofollow">` + l.Name + `</a>`)
		}
	}
	sb.WriteString(`</nav>`)
	return sb.String()
}

// langSwitchTmpl is parsed into each public page's template: {{template "langs" .Langs}}.
const langSwitchTmpl = `{{define "langs"}}{{if .}}<nav class="langs" id="pubLangs" aria-label="{{t "pub.language"}}">` +
	`{{range .}}{{if .Current}}<b lang="{{.Code}}" aria-current="true">{{.Name}}</b>` +
	`{{else}}<a href="{{.Href}}" lang="{{.Code}}" hreflang="{{.Code}}" rel="nofollow">{{.Name}}</a>{{end}}{{end}}</nav>{{end}}{{end}}`

// langCSS: the switch inside any footer (plain links, the footer's own colour).
const langCSS = `.langs{display:inline-flex;flex-wrap:wrap;gap:0 12px;align-items:center}.langs a,.langs b{display:inline-flex;align-items:center;min-height:44px}.langs b{font-weight:700}` + tapCSS

// tapCSS: everything you can tap looks tappable on the public pages too (docs/UX.md, S45): a
// link underlines under the mouse (a heavier line when it already is; this rule outweighs a
// page's plain a{text-decoration:none}), a button or a fold tints in its own text colour,
// deeper while pressed (zero specificity, so a page's own hover wins). Every page with langCSS has it.
const tapCSS = `:where(a[href],button:not(:disabled),summary,label:has(>input[type=checkbox],>input[type=radio])){cursor:pointer}` +
	`a[href]:hover{text-decoration-line:underline;text-decoration-thickness:.14em;text-underline-offset:3px}` +
	`:where(button:not(:disabled),summary):where(:hover){box-shadow:inset 0 0 0 100vmax color-mix(in srgb,currentColor 8%,transparent)}` +
	`:where(a[href],button:not(:disabled),summary):where(:active){box-shadow:inset 0 0 0 100vmax color-mix(in srgb,currentColor 14%,transparent)}`

// pubFuncs: the template functions of a public page in one language.
func pubFuncs(t pubText) template.FuncMap {
	return template.FuncMap{
		"t":      t.T,
		"lang":   func() string { return t.Lang },
		"locale": t.Locale,
		"tn":     func(key string, n int, args ...any) string { return t.N(key, n, args...) },
	}
}

// localTmpl: one parsed page template, cloned once per language.
type localTmpl map[string]*template.Template

// newPubTemplate parses a public page template with the switch and the
// translation functions, then clones it for every language.
func newPubTemplate(name, src string) localTmpl {
	base := template.Must(template.New(name).Funcs(pubFuncs(textFor("nl"))).Parse(src + langSwitchTmpl))
	out := localTmpl{}
	for _, lang := range invite.Langs {
		out[lang] = template.Must(base.Clone()).Funcs(pubFuncs(textFor(lang)))
	}
	return out
}

func (lt localTmpl) Execute(w io.Writer, t pubText, data any) error {
	tm := lt[t.Lang]
	if tm == nil {
		tm = lt["nl"]
	}
	return tm.Execute(w, data)
}

// instrumentName: an instrument of the one list in the page's language
// (instrument.<id>), else the name as stored.
func (t pubText) instrumentName(id, name string) string {
	if id == "" {
		return name
	}
	if v := t.T("instrument." + id); v != "instrument."+id {
		return v
	}
	return name
}

// roleNames: parts of a line-up in the page's language when they are an
// instrument of the one list (gitaar → Guitar); anything typed stays as typed.
func (t pubText) roleNames(roles []string) []string {
	out := make([]string, len(roles))
	for i, r := range roles {
		out[i] = r
		if in, ok := instruments.Exact(r); ok && t.Lang != "nl" {
			out[i] = t.instrumentName(in.ID, r)
		}
	}
	return out
}

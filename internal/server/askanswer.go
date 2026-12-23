package server

// Answer from the notice (band leader, 22 Dec 2026: "Kan en Kan niet in de
// melding"). A date ask (an availability reminder for an appointment) carries
// two answers wherever it reaches the member outside the app:
//
//   - Web Push: two notification actions. The service worker (web/sw.js)
//     answers with this device's own session, the same request as Kom je? in
//     the day sheet, and replaces the notification with what it noted. When
//     that fails (signed out, offline, the date moved) it opens the day.
//   - Mail: two links (store/answerlinks.go), bound to that member, that day
//     part and that one answer, single use, expiring at the appointment, never
//     a sign-in. GET only shows the question with one button; the POST from
//     that page answers, so a scanner that fetches every link answers nothing.
//
// Misschien and everything else stay in the day sheet; both ways link there.
// The rule 5 content is unchanged: the band, the day, the day part and fixed
// words; never a note, a place or anything a person typed.

import (
	"context"
	"errors"
	"html/template"
	"net/http"
	"strconv"
	"strings"

	"github.com/stronk-dev/akkoord/internal/mail"
	"github.com/stronk-dev/akkoord/internal/store"
)

// AlertAnswer is what a notification needs to answer a date ask itself.
type AlertAnswer struct {
	API     string            `json:"api"`  // PUT, the band's availability (with the session)
	Day     string            `json:"day"`  // YYYY-MM-DD
	Part    string            `json:"part"` // ochtend | middag | avond
	Actions []AlertAction     `json:"actions"`
	Done    map[string]string `json:"done"`  // the notification's line after kan or niet
	Other   string            `json:"other"` // Toch anders: opens the day
}

// AlertAction is one notification button; Action is the answer it gives.
type AlertAction struct {
	Action string `json:"action"`
	Title  string `json:"title"`
}

func (l noticeLanguage) askAnswer(n store.BandNotice) *AlertAnswer {
	day, part := l.day(n.Day), l.part(n.What)
	return &AlertAnswer{
		API: "/api/b/" + n.HomeSlug + "/planner/availability", Day: n.Day, Part: n.What,
		Actions: []AlertAction{{"kan", l.line("ans.kan")}, {"niet", l.line("ans.niet")}},
		Done:    map[string]string{"kan": l.line("ans.done.kan", day, part), "niet": l.line("ans.done.niet", day, part)},
		Other:   l.line("ans.other"),
	}
}

// ---------- mail: the links and their pages ----------

// askLinks: the Kan and Kan niet links for a date ask in a mail to acct, or
// nil when the ask no longer waits for an answer.
func (m *mailer) askLinks(ctx context.Context, st mailSettings, acct int64, a *Alert, l noticeLanguage) []mail.Link {
	if a.Answer == nil || a.notice == 0 {
		return nil
	}
	kan, niet, err := m.s.st.AskLinks(ctx, acct, a.notice)
	if err != nil {
		return nil
	}
	return []mail.Link{{Label: l.line("ans.kan"), URL: m.origin(st) + "/m/a/" + kan}, {Label: l.line("ans.niet"), URL: m.origin(st) + "/m/a/" + niet}}
}

func (s *server) askRoutes(mux *http.ServeMux, limits *attempts) {
	mux.HandleFunc("GET /m/a/{token}", limits.limit(s.askPage))
	mux.HandleFunc("POST /m/a/{token}", limits.limit(s.askAnswerPost))
	s.prikRoutes(mux, limits) // the same kind of answer from outside: Datum prikken's group link (prik.go)
}

var askTmpl = template.Must(template.New("ask").Parse(`<!DOCTYPE html><html lang="{{.Lang}}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>{{.Title}}</title><style>
body{margin:0;font:16px/1.5 system-ui,sans-serif;background:#fff7ec;color:#2a1d16;display:grid;place-items:center;min-height:100vh}
main{max-width:420px;margin:24px;padding:24px;background:#fff;border:1px solid #e6d8c6;border-radius:18px}
h1{font-size:22px;margin:0 0 8px}p{margin:8px 0}.small{font-size:14px;color:#6b5a4c}.band{font-weight:700;margin:0 0 4px}
form{margin:0}button{font:inherit;font-weight:600;min-height:48px;min-width:140px;padding:0 20px;border-radius:12px;border:1px solid #b4452b;background:#b4452b;color:#fff;cursor:pointer;margin:12px 6px 0 0}
button.alt{background:#fff;color:#2a1d16;border-color:#e6d8c6}a{color:#b4452b}
details{margin:16px 0 0}summary{cursor:pointer;min-height:44px;display:flex;align-items:center;color:#b4452b;font-weight:600}
@media(prefers-color-scheme:dark){body{background:#15100c;color:#f3e7d9}main{background:#221a14;border-color:#3a2e25}.small{color:#bba996}button.alt{background:#221a14;color:#f3e7d9;border-color:#3a2e25}a,summary{color:#f0943d}}
</style></head><body><main id="askPage" data-state="{{.State}}" data-answer="{{.Answer}}">{{if .Band}}<p class="band">{{.Band}}</p>{{end}}<h1>{{.Title}}</h1>{{range .Lines}}<p>{{.}}</p>{{end}}
{{if .Button}}<form method="post"><button id="askGo" name="antwoord" value="{{.Answer}}">{{.Button}}</button></form>{{end}}
{{if .Other}}<details id="askOther"><summary>{{.OtherLabel}}</summary><form method="post" action="/m/a/{{.Other}}"><button class="alt" id="askFlip" name="antwoord" value="{{.OtherAnswer}}">{{.OtherButton}}</button></form><p class="small"><a id="askMore" href="{{.Link}}">{{.More}}</a></p></details>{{end}}
{{if .Small}}<p class="small">{{.Small}}</p>{{end}}{{if not .Other}}<p class="small"><a id="askApp" href="{{.Link}}">{{.LinkText}}</a></p>{{end}}</main></body></html>`))

type askPageData struct {
	Lang, State, Band, Title string
	Lines                    []string
	Answer, Button           string
	Other, OtherAnswer       string
	OtherLabel, OtherButton  string
	More, Small              string
	Link, LinkText           string
}

func renderAsk(w http.ResponseWriter, code int, d askPageData) {
	h := w.Header()
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Cache-Control", "no-store")
	h.Set("X-Robots-Tag", "noindex")
	h.Set("Referrer-Policy", "no-referrer") // the token is in the path
	h.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'")
	w.WriteHeader(code)
	askTmpl.Execute(w, d)
}

// dayPath: the day sheet in the app, on that appointment's Kom je?.
func dayPath(l store.AnswerLink) string {
	return "/b/" + l.BandSlug + "/planner/" + l.Day[:min(7, len(l.Day))] + "?event=" + strconv.FormatInt(l.Event, 10) + "&antwoord=" + l.Part
}

func (s *server) askGone(w http.ResponseWriter, r *http.Request) {
	l := s.pageLanguage(r)
	renderAsk(w, http.StatusNotFound, askPageData{Lang: noticeCodes[l], State: "expired", Title: l.line("ans.gone"),
		Lines: []string{l.line("ans.goneWhy")}, Link: "/planner", LinkText: l.line("ans.toAgenda")})
}

// pageLanguage: an expired link knows nobody; the browser's language then.
func (s *server) pageLanguage(r *http.Request) noticeLanguage {
	for _, part := range strings.Split(r.Header.Get("Accept-Language"), ",") {
		code := strings.ToLower(strings.TrimSpace(part))
		if len(code) >= 2 {
			code = code[:2]
		}
		for i, c := range noticeCodes {
			if c == code {
				return noticeLanguage(i)
			}
		}
	}
	return noticeNL
}

// askWhat: the appointment's kind and start time ("repetitie om 19:30"),
// never its place or note.
func (l noticeLanguage) askWhat(a store.AnswerLink) string {
	what := l.eventKind(a.Kind)
	if a.Start != "" {
		what = l.line("ans.at", what, a.Start)
	}
	return what
}

func capital(s string) string {
	if s == "" {
		return s
	}
	return strings.ToUpper(s[:1]) + s[1:]
}

// askPage: the question and one button for the link's answer. Changes nothing.
func (s *server) askPage(w http.ResponseWriter, r *http.Request) {
	a, err := s.st.AnswerLinkFor(r.Context(), r.PathValue("token"))
	if err != nil {
		s.askGone(w, r)
		return
	}
	l := s.noticeLanguage(r.Context(), a.Account)
	renderAsk(w, http.StatusOK, askPageData{Lang: noticeCodes[l], State: "ask", Band: a.Member.Workspace.Name, Title: l.line("ans.ask", l.day(a.Day), l.part(a.Part)),
		Lines:  []string{capital(l.askWhat(a)), l.line("ans.confirm")},
		Answer: a.Answer, Button: l.line("ans." + a.Answer), Small: l.line("ans.private"), Link: dayPath(a), LinkText: l.line("ans.more")})
}

// askAnswerPost: the button on that page. The member's own answer, as if
// given in the day sheet; then the confirmation with Toch anders (the other
// answer once more, or the day in the app for Misschien and the rest).
func (s *server) askAnswerPost(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	r.Body = http.MaxBytesReader(w, r.Body, 4096)
	r.ParseForm()
	if !sameOrigin(r) {
		s.askGone(w, r)
		return
	}
	a, err := s.st.UseAnswerLink(ctx, r.PathValue("token"))
	if errors.Is(err, store.ErrNotFound) {
		s.askGone(w, r)
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	// Open pages of the band refresh now, as after an answer in the app.
	s.hub.publishTo(a.Member.Workspace.ID, liveEvent{Type: "changed", Topic: "planner", Path: "/api/planner/availability", By: a.Member.DisplayName, Member: a.Member.ID}, nil)
	l := s.noticeLanguage(ctx, a.Account)
	d := askPageData{Lang: noticeCodes[l], State: "saved", Answer: a.Answer, Band: a.Member.Workspace.Name, Title: l.line("ans.saved") + ": " + l.line("ans."+a.Answer),
		Lines: []string{l.day(a.Day) + " (" + l.part(a.Part) + "), " + l.askWhat(a) + ".", l.line("ans.band")}, Link: dayPath(a), LinkText: l.line("ans.toAgenda")}
	if other, err := s.st.ChangeAnswerLink(ctx, a); err == nil {
		flip := map[string]string{"kan": "niet", "niet": "kan"}[a.Answer]
		d.Other, d.OtherAnswer, d.OtherLabel, d.OtherButton, d.More = other, flip, l.line("ans.other"), l.line("ans."+flip), l.line("ans.more")
	}
	renderAsk(w, http.StatusOK, d)
}

// askDate: a new appointment asks the members it waits for, once, Kun je?
// (band leader's decision, 22 Dec 2026: "Datumvragen standaard aan"). The
// same notice as a Herinner (store.Remind): never the creator, never who
// already answered, muted reminders or an invaller nobody asked; it counts
// as today's ask, so a Herinner the same day sends nothing twice. It goes
// by push and mail under the person's "datum" kind, with Kan and Kan niet.
func (s *server) askDate(r *http.Request, e store.Event) {
	if e.ID == 0 {
		return
	}
	ids, _, err := s.st.Remind(r.Context(), member(r), store.Reminder{Event: e.ID, Day: e.Day, Part: e.Part})
	if err == nil {
		s.pingNotices(r, ids)
	}
}

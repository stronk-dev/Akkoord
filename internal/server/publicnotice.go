package server

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"html/template"
	"log/slog"
	"net/http"
	netmail "net/mail"
	"net/netip"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/stronk-dev/akkoord/internal/mail"
	"github.com/stronk-dev/akkoord/internal/store"
)

// Melden without an account (DESIGN §7.0.5, DSA Art. 16): every public
// release and public band page links to /melden?u=<path>. The form works
// without script: a signed, timed form token (at least noticeMinAge old), a
// honeypot, noticePerClient notices per client a day and
// store.PublicNoticeMax for the server. The notice becomes an ordinary
// report in Beheer → Meldingen (same actions, same statement of reasons to
// the owner, never the notifier's name); the notifier gets a reference code
// and /melden/{code}, which shows Ontvangen and later the decision. With
// the mail module on and an e-mail address as contact, the receipt and the
// decision also go by mail.
//
//	GET  /melden?u=<path>   the form, the item prefilled (checked to be public now)
//	GET  /melden?lesbrief=<report id>   the form for a Lesbrief (lesbrief.go's Probleem melden)
//	POST /melden            303 to /melden/{code}; 400 the form again with what is missing
//	GET  /melden/{code}     the notice's state by its reference

func (s *server) noticeRoutes(mux *http.ServeMux, lim *rateLimit) {
	mux.HandleFunc("GET /melden", lim.wrap(s.noticeForm))
	mux.HandleFunc("POST /melden", lim.wrap(s.postNotice))
	mux.HandleFunc("GET /melden/{code}", lim.wrap(s.noticeStatus))
}

const (
	noticeMinAge    = 5 * time.Second
	noticeMaxAge    = 2 * time.Hour
	noticePerClient = 5
	noticeTextMax   = 2000
	noticeFieldMax  = 200
)

// noticeCategories: the form's choices, in order.
var noticeCategories = [][2]string{
	{"auteursrecht", "Auteursrecht: dit is werk van iemand anders"},
	{"onwettig", "Onwettig: in strijd met de wet"},
	{"intimidatie", "Intimidatie of ongewenste toenadering"},
	{"oplichting", "Oplichting"},
	{"spam", "Spam of reclame"},
	{"anders", "Iets anders"},
}

// noticeTopic: a category as the code page names it.
var noticeTopic = map[string]string{"auteursrecht": "auteursrecht", "onwettig": "iets onwettigs", "intimidatie": "intimidatie",
	"oplichting": "oplichting", "spam": "spam of reclame", "anders": "iets anders"}

// noticeGuard: used form tokens and notices per client in the last day (in memory only).
type noticeGuard struct {
	mu   sync.Mutex
	used map[string]int64
	by   map[netip.Addr][]int64
}

// admit: may this client send a form with token tok now (at most per a day)?
func (g *noticeGuard) admit(ip netip.Addr, tok string, now int64, per int) (ok, rate bool) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.used == nil {
		g.used, g.by = map[string]int64{}, map[netip.Addr][]int64{}
	}
	for k, until := range g.used {
		if until < now {
			delete(g.used, k)
		}
	}
	if _, dup := g.used[tok]; dup {
		return false, false
	}
	recent := g.by[ip][:0]
	for _, t := range g.by[ip] {
		if t > now-86400 {
			recent = append(recent, t)
		}
	}
	g.by[ip] = recent
	if len(recent) >= per {
		return false, true
	}
	g.used[tok] = now + int64(noticeMaxAge.Seconds())
	g.by[ip] = append(recent, now)
	return true, false
}

func (s *server) formToken(issued int64) string {
	return noticeFormToken(s.st.RequestSecret(contextBG()), issued)
}

// noticeFormToken: "<issued>.<mac>", the form's signed time.
func noticeFormToken(secret []byte, issued int64) string {
	m := hmac.New(sha256.New, secret)
	fmt.Fprintf(m, "melden.%d", issued)
	return strconv.FormatInt(issued, 10) + "." + base64.RawURLEncoding.EncodeToString(m.Sum(nil)[:18])
}

// checkFormToken: "" when tok is ours and between noticeMinAge and noticeMaxAge old.
func (s *server) checkFormToken(tok string) string {
	ts, _, ok := strings.Cut(tok, ".")
	issued, err := strconv.ParseInt(ts, 10, 64)
	if !ok || err != nil || !hmac.Equal([]byte(tok), []byte(s.formToken(issued))) {
		return "Het formulier is verlopen. Vul het opnieuw in."
	}
	age := time.Since(time.Unix(issued, 0))
	if age < noticeMinAge {
		return "Dat ging erg snel. Lees het formulier na en verstuur het opnieuw."
	}
	if age > noticeMaxAge {
		return "Het formulier is verlopen. Vul het opnieuw in."
	}
	return ""
}

// noticeTarget is what a notice is about, resolved from a public path.
type noticeTarget struct {
	Kind, Path, Label, Band string
	ID, WS, Account         int64
	Snapshot                []store.SnapItem
}

// resolveNoticePath: the public item at path u (/p/{slug},
// /p/{slug}/r/{id}, also its embed, or /p/{slug}/bericht/{id}), if it is
// public now.
func (s *server) resolveNoticePath(ctx context.Context, u string) (noticeTarget, bool) {
	if pu, err := url.Parse(strings.TrimSpace(u)); err == nil {
		u = pu.Path
	}
	parts := strings.Split(strings.Trim(u, "/"), "/")
	if len(parts) == 3 && parts[0] == "geheim" && parts[1] == "melding" {
		return s.secretNotice(ctx, parts[2])
	}
	if len(parts) >= 2 && parts[0] == "muzikant" {
		return s.cardNoticeTarget(ctx, parts)
	}
	if s.publicOff || len(parts) < 2 || parts[0] != "p" || !validSlug(parts[1]) {
		return noticeTarget{}, false
	}
	ws, err := s.st.PublicBand(ctx, parts[1])
	if err != nil || !s.st.MayPublic(ctx, ws) {
		return noticeTarget{}, false
	}
	p, err := s.st.BandPageOf(ctx, ws)
	if err != nil || !p.Public.On {
		return noticeTarget{}, false
	}
	b, err := s.st.Band(ctx, ws)
	if err != nil {
		return noticeTarget{}, false
	}
	slug := p.Public.Slug
	switch {
	case len(parts) == 2:
		text := "Openbare bandpagina: " + b.Name
		if p.Public.Bio && b.Bio != "" {
			text += " · " + b.Bio
		}
		return noticeTarget{Kind: "page", ID: ws, WS: ws, Band: b.Name, Path: "/p/" + slug, Label: "Openbare bandpagina van " + b.Name,
			Snapshot: []store.SnapItem{{ID: ws, Who: b.Name, Text: text, Reported: true}}}, true
	case len(parts) >= 4 && parts[2] == "r" && (len(parts) == 4 || len(parts) == 5 && parts[4] == "embed"):
		id, err := strconv.ParseInt(parts[3], 10, 64)
		if err != nil {
			return noticeTarget{}, false
		}
		c, ok := s.publicRelease(ctx, ws, id)
		if !ok {
			return noticeTarget{}, false
		}
		text := "Openbare release: " + c.x.Title + " · " + b.Name + ", " + c.x.Day
		if c.x.Note != "" {
			text += " · " + c.x.Note
		}
		return noticeTarget{Kind: "release", ID: id, WS: ws, Band: b.Name, Path: "/p/" + slug + "/r/" + parts[3], Label: c.x.Title + " · " + b.Name,
			Snapshot: []store.SnapItem{{ID: id, Who: b.Name, Text: text, Reported: true}}}, true
	case len(parts) == 4 && parts[2] == "bericht":
		// A public post (publicpost.go): the report is about its message,
		// so Verbergen in Beheer hides it everywhere.
		id, err := strconv.ParseInt(parts[3], 10, 64)
		if err != nil {
			return noticeTarget{}, false
		}
		x, ok := s.publicPost(ctx, ws, id)
		if !ok {
			return noticeTarget{}, false
		}
		msg := s.st.PostRoot(ctx, x.ID)
		return noticeTarget{Kind: "post", ID: msg, WS: ws, Band: b.Name, Path: "/p/" + slug + "/bericht/" + parts[3], Label: "Bericht van " + b.Name,
			Snapshot: []store.SnapItem{{ID: msg, Who: b.Name, Text: "Openbaar bericht: " + x.Body, Reported: true}}}, true
	}
	return noticeTarget{}, false
}

// resolveNoticeLesbrief: the Lesbrief whose Probleem melden link carries
// report id rid (lesson_brief_links.report_id), while the link works. The
// report names the band and the setlist, never the link's token.
func (s *server) resolveNoticeLesbrief(ctx context.Context, rid string) (noticeTarget, bool) {
	ws, b, setlist, err := s.st.LessonBriefByReport(ctx, strings.TrimSpace(rid), time.Now())
	if err != nil {
		return noticeTarget{}, false
	}
	label := "Lesbrief van " + ws.Name
	if setlist != "" {
		label += ": " + setlist
	}
	return noticeTarget{Kind: "lesbrief", ID: b.Setlist, WS: ws.ID, Band: ws.Name, Label: label,
		Snapshot: []store.SnapItem{{ID: b.Setlist, Who: ws.Name, Text: label, Reported: true}}}, true
}

// resolveNotice: the item a form is about, a Lesbrief (by its report id) or a public path.
func (s *server) resolveNotice(ctx context.Context, u, lesbrief string) (noticeTarget, bool) {
	if lesbrief != "" {
		return s.resolveNoticeLesbrief(ctx, lesbrief)
	}
	return s.resolveNoticePath(ctx, u)
}

// noticeFormView is what the form template gets.
type noticeFormView struct {
	Token, U, Lesbrief, Label, Error                 string
	Category, Explanation, Work, Role, Name, Contact string
	Good                                             bool
	Categories                                       [][2]string
	Secret                                           bool
	Known                                            bool // u is a public item now
}

func noticeHeaders(w http.ResponseWriter) {
	h := w.Header()
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Cache-Control", "no-store")
	h.Set("Content-Security-Policy", strings.Replace(publicCSP("'none'"), "form-action 'none'", "form-action 'self'", 1))
	h.Set("X-Robots-Tag", "noindex, nofollow")
}

func (s *server) renderNoticeForm(w http.ResponseWriter, r *http.Request, code int, v noticeFormView) {
	v.Secret = strings.HasPrefix(v.U, "/geheim/melding/")
	v.Token, v.Categories = s.formToken(time.Now().Unix()), noticeCategories
	if t, ok := s.resolveNotice(r.Context(), v.U, v.Lesbrief); ok {
		v.Known, v.Label, v.U = true, t.Label, t.Path
	}
	noticeHeaders(w)
	w.WriteHeader(code)
	if err := noticeFormTmpl.Execute(w, v); err != nil {
		slog.Error("melden form", "err", err)
	}
}

func (s *server) noticeForm(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	if s.publicOff && (!strings.HasPrefix(q.Get("u"), "/geheim/melding/") || q.Get("lesbrief") != "") {
		notFoundPage(w, r)
		return
	}
	s.renderNoticeForm(w, r, http.StatusOK, noticeFormView{U: q.Get("u"), Lesbrief: q.Get("lesbrief")})
}

func (s *server) postNotice(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 32<<10)
	if err := r.ParseForm(); err != nil {
		http.Error(w, "Te groot of onleesbaar.", http.StatusBadRequest)
		return
	}
	f := r.PostForm
	if s.publicOff && (!strings.HasPrefix(f.Get("u"), "/geheim/melding/") || f.Get("lesbrief") != "") {
		notFoundPage(w, r)
		return
	}
	trim := func(k string) string { return strings.TrimSpace(f.Get(k)) }
	v := noticeFormView{U: trim("u"), Lesbrief: trim("lesbrief"), Category: trim("category"), Explanation: trim("explanation"), Work: trim("work"), Role: trim("role"),
		Name: trim("name"), Contact: trim("contact"), Good: f.Get("good_faith") == "1"}
	failWith := func(code int, msg string) {
		v.Error = msg
		if code == http.StatusTooManyRequests {
			w.Header().Set("Retry-After", "3600")
		}
		s.renderNoticeForm(w, r, code, v)
	}
	fail := func(msg string) { failWith(http.StatusBadRequest, msg) }
	if msg := s.checkFormToken(f.Get("token")); msg != "" {
		fail(msg)
		return
	}
	ctx := r.Context()
	t, ok := s.resolveNotice(ctx, v.U, v.Lesbrief)
	cat := ""
	for _, c := range noticeCategories {
		if c[0] == v.Category {
			cat = c[0]
		}
	}
	explanation, _ := cleanText(v.Explanation, 100000)
	work, _ := cleanText(v.Work, 100000)
	switch {
	case !ok && strings.HasPrefix(v.U, "/geheim/melding/"):
		fail("Deze geheime link is verlopen of ingetrokken.")
		return
	case !ok && v.Lesbrief != "":
		fail("Deze Lesbrief bestaat niet (meer). Meld het adres van een openbare pagina, of vraag de docent naar de nieuwe link.")
		return
	case !ok:
		fail("Dit adres is geen openbare pagina op deze server (meer). Kopieer het adres van de pagina die je wilt melden.")
		return
	case cat == "":
		fail("Kies waar je melding over gaat.")
		return
	case explanation == "":
		fail("Leg uit wat er mis is.")
		return
	case utf8.RuneCountInString(explanation) > noticeTextMax:
		fail("De uitleg is te lang (hoogstens 2000 tekens).")
		return
	case cat == "auteursrecht" && (work == "" || v.Role != "rechthebbende" && v.Role != "namens"):
		fail("Bij auteursrecht: noem het werk en of je de rechthebbende bent of namens die meldt.")
		return
	case cat == "auteursrecht" && (v.Name == "" || v.Contact == ""):
		// Only a copyright notice needs to say who sends it (DSA Art. 16(2)(c));
		// any other notice may be anonymous, and then gets no answer.
		fail("Bij auteursrecht: vul je naam en een e-mailadres of ander contact in, zodat de beheerder je de beslissing kan laten weten.")
		return
	case utf8.RuneCountInString(v.Name) > noticeFieldMax || utf8.RuneCountInString(v.Contact) > noticeFieldMax || utf8.RuneCountInString(work) > noticeFieldMax*2:
		fail("Een van de velden is te lang.")
		return
	case !v.Good:
		fail("Vink aan dat je dit naar waarheid verklaart.")
		return
	}
	if cat != "auteursrecht" {
		work, v.Role = "", ""
	}
	// Afweer (abuse.go): honest refusals that keep what was typed.
	switch s.writeRefusal(r) {
	case refuseBusy:
		failWith(http.StatusTooManyRequests, noticeNL.line("abuse.busy"))
		return
	case refuseTor:
		failWith(http.StatusForbidden, noticeNL.line("abuse.tor"))
		return
	}
	if addr, err := mail.Address(v.Contact); err == nil && s.disposable(ctx, addr) {
		fail(noticeNL.line("abuse.disposable"))
		return
	}
	if admitted, rate := s.noticeGuard.admit(s.limits.client(r), f.Get("token"), time.Now().Unix(), noticePerClient); !admitted {
		if rate {
			failWith(http.StatusTooManyRequests, "Je hebt vandaag al genoeg meldingen gestuurd. Probeer het morgen opnieuw.")
			return
		}
		fail("Dit formulier is al verstuurd. Vul het opnieuw in voor een nieuwe melding.")
		return
	}
	if !s.admitSend(r, famNotice) {
		failWith(http.StatusTooManyRequests, noticeNL.line("abuse.busy"))
		return
	}
	if f.Get("website") != "" { // the honeypot: a bot gets a page that looks fine, nothing is stored
		http.Redirect(w, r, "/melden/ONTV-ANGN", http.StatusSeeOther)
		return
	}
	if s.st.PublicNoticesToday(ctx) >= store.PublicNoticeMax {
		w.Header().Set("Retry-After", "3600")
		http.Error(w, "Er komen nu te veel meldingen binnen. Probeer het over een uur opnieuw.", http.StatusTooManyRequests)
		return
	}
	note := explanation
	if work != "" {
		role := map[string]string{"rechthebbende": "de rechthebbende", "namens": "namens de rechthebbende"}[v.Role]
		note = "Werk: " + work + " (melder is " + role + ")\n\n" + explanation
	}
	kind := map[string]string{"release": "release", "page": "band", "musician": "card", "lesbrief": "lesbrief", "post": "message", "secret_link": "secret_link"}[t.Kind]
	n, err := s.st.AddPublicNotice(ctx, store.PublicNotice{TargetKind: t.Kind, TargetID: t.ID, Category: cat, Explanation: explanation,
		Work: work, Role: v.Role, Name: v.Name, Contact: v.Contact},
		store.Report{Kind: kind, Target: t.ID, TargetAccount: t.Account, TargetWS: t.WS, TargetLabel: t.Label, Reporter: "Melding zonder account", Note: note, Snapshot: t.Snapshot})
	if err != nil {
		serverErr(w, err)
		return
	}
	s.adminChanged()
	go s.noticeMail(n, false)
	http.Redirect(w, r, "/melden/"+n.Code, http.StatusSeeOther)
}

// noticeDecision: what the notifier reads about the outcome.
var noticeDecision = map[string]string{
	store.ModHide:     "De beheerder heeft het gemelde verborgen. Het is niet meer te zien.",
	store.ModReadonly: "De beheerder heeft de band op alleen-lezen gezet.",
	store.ModFreeze:   "De beheerder heeft maatregelen genomen tegen het account.",
	store.ModDismiss:  "De beheerder heeft de melding bekeken en niets weggehaald.",
}

type noticeStatusView struct {
	Code, Category, Received, State, Decision, Reasons, Decided string
	Open                                                        bool
}

func (s *server) noticeStatus(w http.ResponseWriter, r *http.Request) {
	code := strings.ToUpper(r.PathValue("code"))
	if s.publicOff {
		n, err := s.st.PublicNoticeByCode(r.Context(), code)
		if err != nil || n.TargetKind != "secret_link" {
			notFoundPage(w, r)
			return
		}
	}
	v := noticeStatusView{Code: code, Open: true, Received: nlDate(time.Now().Format("2006-01-02"))}
	if code != "ONTV-ANGN" { // the honeypot's page
		n, err := s.st.PublicNoticeByCode(r.Context(), code)
		if err != nil {
			noticeHeaders(w)
			w.WriteHeader(http.StatusNotFound)
			noticeStatusTmpl.Execute(w, noticeStatusView{})
			return
		}
		v.Category = noticeTopic[n.Category]
		v.Received = nlDate(time.Unix(n.CreatedAt, 0).Format("2006-01-02"))
		if n.State == "decided" {
			v.Open, v.Decision, v.Reasons = false, noticeDecision[n.Decision], n.Reasons
			v.Decided = nlDate(time.Unix(n.DecidedAt, 0).Format("2006-01-02"))
		}
	}
	noticeHeaders(w)
	noticeStatusTmpl.Execute(w, v)
}

// noticeMail: the receipt (decided false) or the decision, to the
// notifier's contact when it is an e-mail address and mail is on.
func (s *server) noticeMail(n store.PublicNotice, decided bool) {
	if s.mail == nil {
		return
	}
	ctx := context.Background()
	st, ok := s.mail.ready(ctx)
	addr, err := netmail.ParseAddress(n.Contact)
	if !ok || err != nil || n.Contact == "" {
		return
	}
	link := s.mail.origin(st) + "/melden/" + n.Code
	heading, paras := "Je melding is ontvangen", []string{"We hebben je melding ontvangen. Je kenmerk is " + n.Code + ".",
		"De beheerder van deze server bekijkt hem. Op de pagina hieronder zie je de beslissing zodra die er is."}
	if decided {
		heading = "Beslissing over je melding"
		paras = []string{"Over je melding met kenmerk " + n.Code + " is beslist.", noticeDecision[n.Decision]}
		if n.Reasons != "" {
			paras = append(paras, "Toelichting: "+n.Reasons)
		}
	}
	p := s.mail.page(st, heading, paras[0])
	p.Paras, p.Reason = paras, "Je krijgt deze mail omdat je op deze Akkoord-server iets meldde en dit adres opgaf."
	p.Action = &mail.Link{Label: "Je melding bekijken", URL: link}
	msg := mail.Message{Subject: heading + " (" + n.Code + ")", Body: strings.Join(paras, "\n\n") + "\n\n" + link + "\n", Page: p}
	s.mail.deliver(ctx, st, 0, "melden", addr.Address, msg)
}

// noticeDecided: the admin acted on report id; a notice from the form
// records the decision and tells the notifier.
func (s *server) noticeDecided(ctx context.Context, report int64, action, reason string) {
	if n, ok := s.st.DecidePublicNotice(ctx, report, action, reason); ok {
		go s.noticeMail(n, true)
	}
}

const noticeStyle = `:root{--ink:#172523;--cream:#fff8e9;--orange:#ff744e;--line:#d6d3c4}
*{box-sizing:border-box}
body{margin:0;background:var(--cream);color:var(--ink);font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;overflow-wrap:anywhere}
.wrap{max-width:680px;margin:auto;padding:clamp(20px,5vw,48px)}
h1{font-size:clamp(28px,5vw,40px);letter-spacing:-.04em;line-height:1.1;margin:0 0 12px}
p{margin:0 0 12px}
a{color:inherit;text-underline-offset:.25em}
:focus-visible{outline:3px solid currentColor;outline-offset:3px}
form{display:grid;gap:18px}
fieldset{border:0;padding:0;margin:0;display:grid;gap:6px}
legend,.f>span:first-child{font-weight:700;margin-bottom:4px}
.f{display:grid;gap:4px}
input[type=text],input[type=email],textarea{font:inherit;width:100%;padding:10px;border:1px solid #9aa79f;border-radius:8px;background:#fff;color:var(--ink)}
textarea{min-height:140px}
.opt{display:flex;gap:10px;align-items:flex-start;min-height:32px}
.opt input{margin-top:5px}
.hint{font-size:14px;color:#4d5e59}
.err{background:#ffe1d6;border-left:4px solid var(--orange);padding:10px 14px;border-radius:6px}
.hp{position:absolute;left:-10000px;width:1px;height:1px;overflow:hidden}
button{font:inherit;font-weight:700;min-height:44px;padding:10px 22px;border-radius:30px;border:0;background:var(--orange);color:#151c19;cursor:pointer;justify-self:start}
.code{font:700 clamp(26px,6vw,36px)/1.2 ui-monospace,monospace;letter-spacing:.08em;background:#fff;border:1px solid var(--line);border-radius:10px;padding:10px 16px;display:inline-block;margin-bottom:14px}
.foot{margin-top:30px;font-size:14px;display:flex;gap:18px;flex-wrap:wrap}
@media(max-width:700px){.opt{align-items:center;min-height:44px;cursor:pointer}.opt input{margin:0;flex:none}.foot{row-gap:4px}.foot a{display:inline-flex;align-items:center;min-height:44px}}
@media (pointer:coarse){.opt{min-height:44px}.foot a{display:inline-flex;align-items:center;min-height:44px}} /* COH-12: the same targets for a finger at any width */`

var noticeFormTmpl = template.Must(template.New("n").Parse(`<!DOCTYPE html>
<html lang="nl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Melden · Akkoord</title>
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<link rel="icon" href="/brand/favicon.svg" type="image/svg+xml">
<style>` + noticeStyle + `</style></head>
<body><main class="wrap">
<h1>Melden</h1>
<p>Klopt er iets niet bij een geheime link of op een openbare pagina van deze server, bijvoorbeeld muziek van iemand anders? Meld het hier, ook zonder account. De beheerder van deze server beslist en laat je dat weten. De band hoort nooit wie meldde.</p>
{{if .Error}}<p class="err" role="alert" id="noticeError">{{.Error}}</p>{{end}}
<form method="post" action="/melden" id="noticeForm">
<input type="hidden" name="token" value="{{.Token}}">
{{if .Secret}}<input type="hidden" name="u" value="{{.U}}"><p id="noticeItem">{{if .Known}}{{.Label}}{{else}}De geheime link is verlopen of ingetrokken.{{end}}</p>
{{else if .Lesbrief}}<input type="hidden" name="lesbrief" value="{{.Lesbrief}}">
<p class="f"><span>Over welke pagina gaat het?</span>
{{if .Known}}<span class="hint" id="noticeItem">{{.Label}}</span>{{else}}<span class="hint" id="noticeItem">Een Lesbrief die niet (meer) bestaat.</span>{{end}}</p>
{{else}}<label class="f"><span>Over welke pagina gaat het?</span>
{{if .Known}}<span class="hint" id="noticeItem">{{.Label}}</span>{{end}}
<input type="text" name="u" value="{{.U}}" required aria-describedby="uHint"><span class="hint" id="uHint">Het adres van de openbare pagina, bijvoorbeeld /p/bandnaam/r/12.</span></label>{{end}}
<fieldset><legend>Waar gaat het om?</legend>
{{$c := .Category}}{{range .Categories}}<label class="opt"><input type="radio" name="category" value="{{index . 0}}"{{if eq $c (index . 0)}} checked{{end}} required> <span>{{index . 1}}</span></label>{{end}}
</fieldset>
<label class="f"><span>Wat is er mis?</span><textarea name="explanation" maxlength="2000" required>{{.Explanation}}</textarea></label>
<fieldset><legend>Alleen bij auteursrecht</legend>
<label class="f"><span>Om welk werk gaat het?</span><input type="text" name="work" maxlength="400" value="{{.Work}}" placeholder="Titel en maker van het origineel"></label>
<label class="opt"><input type="radio" name="role" value="rechthebbende"{{if eq .Role "rechthebbende"}} checked{{end}}> <span>Ik ben de rechthebbende</span></label>
<label class="opt"><input type="radio" name="role" value="namens"{{if eq .Role "namens"}} checked{{end}}> <span>Ik meld namens de rechthebbende</span></label>
</fieldset>
<fieldset id="noticeWho"><legend>Wie meldt</legend>
<p class="hint" id="noticeAnon">Verplicht bij auteursrecht, anders mag je het leeg laten. Meld je zonder naam en contact, dan bekijkt de beheerder je melding wel, maar krijg je geen antwoord. Je kenmerk laat de beslissing later wel zien.</p>
<label class="f"><span>Je naam</span><input type="text" name="name" maxlength="200" value="{{.Name}}" autocomplete="name"></label>
<label class="f"><span>E-mailadres of ander contact</span><input type="text" name="contact" maxlength="200" value="{{.Contact}}" autocomplete="email">
<span class="hint">Alleen de beheerder ziet je naam en contact. Ze gaan 6 maanden na de beslissing weg.</span></label>
</fieldset>
<div class="hp" aria-hidden="true"><label>Website <input type="text" name="website" tabindex="-1" autocomplete="off"></label></div>
<label class="opt"><input type="checkbox" name="good_faith" value="1"{{if .Good}} checked{{end}} required> <span>Ik verklaar dat wat ik hier meld naar waarheid en zo goed als ik weet juist is.</span></label>
<button type="submit" id="noticeSend">Melding versturen</button>
</form>
<p class="foot"><a href="/huisregels">Huisregels</a><a href="/privacy">Privacy</a>{{if and .Known .U}}<a href="{{.U}}">Terug naar de pagina</a>{{end}}</p>
</main></body></html>
`))

var noticeStatusTmpl = template.Must(template.New("s").Parse(`<!DOCTYPE html>
<html lang="nl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Je melding · Akkoord</title>
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<link rel="icon" href="/brand/favicon.svg" type="image/svg+xml">
<style>` + noticeStyle + `</style></head>
<body><main class="wrap">
{{if .Code}}<h1 id="noticeState">{{if .Open}}Ontvangen{{else}}Beslist{{end}}</h1>
<p>Je kenmerk:</p><p class="code" id="noticeCode">{{.Code}}</p>
<p>Bewaar dit kenmerk: met dit adres zie je later de beslissing. Ontvangen op {{.Received}}{{if .Category}}, over: {{.Category}}{{end}}.</p>
{{if .Open}}<p id="noticeOpen">De beheerder van deze server bekijkt je melding. Kom later terug op deze pagina.</p>
{{else}}<p id="noticeDecision"><b>{{.Decision}}</b> ({{.Decided}})</p>{{if .Reasons}}<p id="noticeReasons">Toelichting: {{.Reasons}}</p>{{end}}
<p class="hint">Ben je het er niet mee eens? Neem contact op met de beheerder van deze server en noem je kenmerk.</p>{{end}}
{{else}}<h1>Onbekend kenmerk</h1><p>Dit kenmerk kennen we niet. Controleer het en probeer het opnieuw.</p>{{end}}
<p class="foot"><a href="/huisregels">Huisregels</a><a href="/privacy">Privacy</a></p>
</main></body></html>
`))

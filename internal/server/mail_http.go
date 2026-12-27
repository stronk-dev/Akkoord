package server

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"html/template"
	"io"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/mail"
	"github.com/stronk-dev/akkoord/internal/store"
)

// The e-mail API (mail.go):
//
//	GET    /api/admin/mail                       relay (never the password), uses, counts
//	PUT    /api/admin/mail   {rev, host?, port?, mode?, user?, password?, from?, from_name?, notices?, digest?, recovery?, hourly?, daily?, on?}
//	POST   /api/admin/mail/test {to?}            one test mail; the outcome class
//	GET    /api/admin/mail/preview               a sample HTML mail (fictional data) for a sandboxed iframe
//	GET    /api/mail                             my address and choices, what the server offers
//	PUT    /api/mail/address {address}           add or replace (a link to confirm); replacing needs a fresh sign-in
//	DELETE /api/mail/address                     (fresh when confirmed)
//	POST   /api/mail/resend                      the link again
//	PUT    /api/mail/prefs   {kinds, digest}
//	POST   /api/mail/recover {address}           public: the same answer for every address
//	GET|POST /m/v/{token}                        confirm an address (GET shows a button; POST acts)
//	GET|POST /m/u/{token}?soort=K                switch mail off (RFC 8058 one-click POST)
//	GET|POST /m/h/{token}                        sign in with a recovery link

func (s *server) mailRoutes(mux *http.ServeMux, limits *attempts) {
	mux.Handle("GET /api/mail", s.auth(s.getMail))
	mux.Handle("PUT /api/mail/address", s.auth(s.putMailAddress))
	mux.Handle("DELETE /api/mail/address", s.auth(s.deleteMailAddress))
	mux.Handle("POST /api/mail/resend", s.auth(s.resendMail))
	mux.Handle("PUT /api/mail/prefs", s.auth(s.putMailPrefs))
	mux.HandleFunc("POST /api/mail/recover", limits.limit(s.mailRecover))
	mux.HandleFunc("GET /m/v/{token}", s.mailVerifyPage)
	mux.HandleFunc("POST /m/v/{token}", s.mailVerify)
	mux.HandleFunc("GET /m/u/{token}", s.mailUnsubPage)
	mux.HandleFunc("POST /m/u/{token}", s.mailUnsub)
	mux.HandleFunc("GET /m/h/{token}", s.mailRecoverPage)
	mux.HandleFunc("POST /m/h/{token}", limits.limit(s.mailRecoverSignIn))
	s.askRoutes(mux, limits)
}

// ---------- Beheer ----------

func (s *server) mailStatus(ctx context.Context) map[string]any {
	st := s.mail.settings(ctx)
	t := time.Now().Unix()
	verified, failing := s.st.MailStats(ctx)
	return map[string]any{"rev": st.Rev, "env": st.Env, "host": st.Host, "port": st.Port, "mode": st.Mode, "user": st.User, "password_set": st.Password != "",
		"from": st.From, "from_name": st.FromName, "configured": st.configured(), "on": !s.st.MailOff(ctx), "notices": st.Notices, "organisers": st.Organisers, "digest": st.Digest,
		"recovery": st.Recovery, "fans": st.Fans, "hourly": st.Hourly, "daily": st.Daily, "test_at": st.TestAt, "test_ok": st.TestOK, "test_class": st.TestClass,
		"sent_today": s.st.MailCount(ctx, 0, t-86400, mail.Sent), "failed_today": s.st.MailCount(ctx, 0, t-86400, "") - s.st.MailCount(ctx, 0, t-86400, mail.Sent),
		"addresses": verified, "failing": failing, "links": s.mail.origin(st) != "",
		// The relay refuses since the last good test (OPR-5), and a password
		// that provider.key no longer opens (OPR-6).
		"relay_failing": s.relayFailing(ctx, st), "key_lost": slices.Contains(s.providerKeyLoss(ctx), "mail")}
}

// relayFailing: the class of the relay's refusal since the last good test,
// "" while it works (the same as the mail condition, opsnotices.go).
func (s *server) relayFailing(ctx context.Context, st mailSettings) string {
	if !st.configured() || !st.TestOK || s.st.MailOff(ctx) {
		return ""
	}
	return s.st.MailRelayFailing(ctx, max(s.now().Unix()-int64(mailFailWindow/time.Second), st.TestAt))
}

func (s *server) adminMail(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	if r.Method == http.MethodGet {
		writeJSON(w, 200, s.mailStatus(ctx))
		return
	}
	var p struct {
		Rev        *int64  `json:"rev"`
		Host       *string `json:"host"`
		Port       *int    `json:"port"`
		Mode       *string `json:"mode"`
		User       *string `json:"user"`
		Password   *string `json:"password"`
		From       *string `json:"from"`
		FromName   *string `json:"from_name"`
		Notices    *bool   `json:"notices"`
		Organisers *bool   `json:"organisers"`
		Digest     *bool   `json:"digest"`
		Recovery   *bool   `json:"recovery"`
		Fans       *bool   `json:"fans"`
		Hourly     *int    `json:"hourly"`
		Daily      *int    `json:"daily"`
		On         *bool   `json:"on"`
	}
	if !decodeLookup(w, r, &p) { // strict and small: a decoder error must not echo the password
		return
	}
	raw := s.st.Setting(ctx, keyMailRelay)
	st := s.mail.settings(ctx)
	if p.Rev == nil || *p.Rev != st.Rev {
		writeErr(w, 409, "configuration changed")
		return
	}
	relay := p.Host != nil || p.Port != nil || p.Mode != nil || p.User != nil || p.Password != nil || p.From != nil || p.FromName != nil
	if relay && st.Env {
		writeErr(w, 409, "the relay is set on the server")
		return
	}
	var changed []string
	set := func(dst *string, v *string, n int) {
		if v != nil {
			*dst = cleanName(*v, n)
		}
	}
	if relay {
		set(&st.Host, p.Host, 253)
		set(&st.Mode, p.Mode, 10)
		set(&st.User, p.User, 254)
		set(&st.From, p.From, 254)
		set(&st.FromName, p.FromName, 60)
		if p.Password != nil {
			if len(*p.Password) > 512 || strings.ContainsAny(*p.Password, "\r\n") {
				writeErr(w, 400, "invalid password")
				return
			}
			st.Password, st.PasswordSealed = *p.Password, nil
		}
		if p.Port != nil {
			st.Port = *p.Port
		}
		if st.Host != "" {
			if err := (mail.Config{Host: st.Host, Port: st.Port, Mode: st.Mode, From: st.From}).Check(); err != nil {
				writeJSON(w, 400, map[string]any{"error": "invalid relay", "local": st.Mode == mail.ModeLocal})
				return
			}
		}
		st.TestOK, st.TestAt, st.TestClass = false, 0, "" // a new relay needs a new test
		st.Organisers, st.Fans = st.Organisers && st.Host != "", st.Fans && st.Host != ""
		st.Notices, st.Digest, st.Recovery = st.Notices && st.Host != "", st.Digest && st.Host != "", st.Recovery && st.Host != ""
		changed = append(changed, "mailserver gewijzigd")
	}
	for _, u := range []struct {
		v    *bool
		dst  *bool
		name string
	}{{p.Notices, &st.Notices, "meldingen"}, {p.Organisers, &st.Organisers, "organisatoren"}, {p.Digest, &st.Digest, "weekoverzicht"}, {p.Recovery, &st.Recovery, "herstellen"}, {p.Fans, &st.Fans, "volgen per e-mail"}} {
		if u.v == nil || *u.v == *u.dst {
			continue
		}
		if *u.v && !st.TestOK {
			writeJSON(w, 409, map[string]any{"error": "send a test mail first", "test": true})
			return
		}
		*u.dst = *u.v
		changed = append(changed, u.name+" "+map[bool]string{true: "aan", false: "uit"}[*u.v])
	}
	if p.Hourly != nil && *p.Hourly > 0 && *p.Hourly <= 10000 {
		st.Hourly = *p.Hourly
		changed = append(changed, "limiet per uur")
	}
	if p.Daily != nil && *p.Daily > 0 && *p.Daily <= 1000 {
		st.Daily = *p.Daily
		changed = append(changed, "limiet per persoon")
	}
	if s.rp == nil {
		st.Origin = requestOrigin(r)
	}
	st.Rev++
	if err := s.mail.save(ctx, s.actor(r), raw, st, "mail_relay", strings.Join(changed, ", ")); err != nil {
		if errors.Is(err, store.ErrStale) {
			writeErr(w, 409, "configuration changed")
			return
		}
		serverErr(w, err)
		return
	}
	if p.On != nil {
		if err := s.st.SetMail(ctx, s.actor(r), *p.On); err != nil {
			serverErr(w, err)
			return
		}
	}
	s.adminChanged()
	s.hub.publishAll(liveEvent{Type: "changed", Topic: "mail"})
	writeJSON(w, 200, s.mailStatus(ctx))
}

func requestOrigin(r *http.Request) string {
	scheme := "http"
	if secure(r) {
		scheme = "https"
	}
	return scheme + "://" + r.Host
}

// testMail: what Testmail sturen sends, text and HTML.
func (m *mailer) testMail(st mailSettings, l noticeLanguage) mail.Message {
	paras := []string{l.line("relayBody", m.origin(st)),
		l.line("relayNote")}
	p := m.page(st, l.line("relay"), l.line("relayWorks"))
	p.Lang = noticeCodes[l]
	p.Paras, p.Reason = paras, l.line("relayReason")
	if o := m.origin(st); o != "" {
		p.Action = &mail.Link{Label: l.line("open"), URL: o + "/beheer"}
	}
	return mail.Message{Subject: l.line("relayTitle"), Body: strings.Join(paras, "\n\n") + "\n", Page: p}
}

// adminMailPreview: a sample notice mail as HTML, with fictional notices
// and the logo as a data: URL (Beheer shows it in a sandboxed iframe).
func (s *server) adminMailPreview(w http.ResponseWriter, r *http.Request) {
	st := s.mail.settings(r.Context())
	if s.rp == nil {
		st.Origin = requestOrigin(r)
	}
	o := s.mail.origin(st)
	l := s.noticeLanguage(r.Context(), member(r).Account)
	p := s.mail.page(st, l.line("many", 2), "De Voorbeeldband: "+l.line("exampleChange"))
	p.Lang = noticeCodes[l]
	p.Items = []mail.Item{{Title: "De Voorbeeldband", Line: l.line("exampleTime"), URL: o + "/vandaag"},
		{Title: "De Voorbeeldband", Line: l.line("exampleAsk"), URL: o + "/vandaag"}}
	p.Action = &mail.Link{Label: l.line("open"), URL: o + "/vandaag"}
	p.Reason = l.line("reason")
	p.Links = []mail.Link{{Label: l.line("prefs"), URL: o + "/ik/instellingen#meldingen"}, {Label: l.line("stopAll"), URL: o + "/ik/instellingen#meldingen"}}
	html, err := mail.RenderHTML(p, "data:image/png;base64,"+base64.StdEncoding.EncodeToString(p.Logo))
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"html": html, "subject": "Akkoord: " + p.Heading})
}

// adminMailTest {to?}: one test mail (to the admin's own confirmed address by default).
func (s *server) adminMailTest(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	var p struct {
		To string `json:"to"`
	}
	if !decodeLookup(w, r, &p) {
		return
	}
	st := s.mail.settings(ctx)
	if !st.configured() {
		writeErr(w, 409, "no relay")
		return
	}
	to := strings.TrimSpace(p.To)
	if to == "" {
		if a, ok := s.st.MailAddress(ctx, member(r).Account); ok && a.Verified != 0 {
			to = a.Address
		}
	}
	to, err := mail.Address(to)
	if err != nil {
		writeJSON(w, 400, map[string]any{"error": "not an e-mail address", "invalid": true})
		return
	}
	if s.rp == nil {
		st.Origin = requestOrigin(r)
	}
	// Do not look up another account for an arbitrary test address.
	l := noticeNL
	if a, ok := s.st.MailAddress(ctx, member(r).Account); ok && a.Verified != 0 && strings.EqualFold(a.Address, to) {
		l = s.noticeLanguage(ctx, member(r).Account)
	}
	err = s.mail.deliver(ctx, st, 0, "test", to, s.mail.testMail(st, l))
	class := mail.Class(err)
	// Remember the outcome (and the address links use); a changed setting meanwhile wins.
	raw := s.st.Setting(ctx, keyMailRelay)
	cur := s.mail.settings(ctx)
	cur.TestAt, cur.TestOK, cur.TestClass = time.Now().Unix(), err == nil, class
	if s.rp == nil {
		cur.Origin = st.Origin
	}
	if cur.Rev == st.Rev {
		if e := s.mail.save(ctx, s.actor(r), raw, cur, "mail_test", class); e != nil && !errors.Is(e, store.ErrStale) {
			serverErr(w, e)
			return
		}
	}
	s.adminChanged()
	writeJSON(w, 200, map[string]any{"ok": err == nil, "class": class, "status": s.mailStatus(ctx)})
}

// ---------- the person's address and choices ----------

func (s *server) mailOut(ctx context.Context, acct int64) map[string]any {
	st, ready := s.mail.ready(ctx)
	out := map[string]any{"available": ready, "off": st.configured() && s.st.MailOff(ctx), "notices": ready && st.Notices, "digest": ready && st.Digest,
		"recovery": ready && st.Recovery, "kinds": []string{}, "all_kinds": store.PushKinds}
	if a, ok := s.st.MailAddress(ctx, acct); ok {
		out["address"], out["verified"], out["kinds"], out["digest_on"], out["failing"], out["added"] = a.Address, a.Verified != 0, a.Kinds, a.Digest, a.Failures >= 3, a.Added
	}
	return out
}

func (s *server) getMail(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, 200, s.mailOut(r.Context(), member(r).Account))
}

// mailSends: may acct get another confirmation link now? (5 a day, one a minute)
func (s *server) mailSends(ctx context.Context, acct int64) bool {
	t := time.Now().Unix()
	n, last := s.st.MailTokensSince(ctx, acct, "verify", t-86400)
	return n < 5 && last <= t-60 && s.st.MailCount(ctx, acct, t-60, "") == 0
}

func (s *server) putMailAddress(w http.ResponseWriter, r *http.Request) {
	ctx, acct := r.Context(), member(r).Account
	var p struct{ Address string }
	r.Body = http.MaxBytesReader(w, r.Body, 4096)
	if !readJSON(w, r, &p) {
		return
	}
	if _, ok := s.mail.ready(ctx); !ok {
		writeJSON(w, 409, map[string]any{"error": "mail is off", "off": true})
		return
	}
	addr, err := mail.Address(p.Address)
	if err != nil {
		writeJSON(w, 400, map[string]any{"error": "not an e-mail address", "invalid": true})
		return
	}
	if s.disposable(ctx, addr) { // Afweer (abuse.go): openly, with the line the app shows
		writeJSON(w, 400, map[string]any{"error": "disposable address", "refused": "disposable"})
		return
	}
	old, had := s.st.MailAddress(ctx, acct)
	if had && old.Verified != 0 && !s.fresh(w, r) { // replacing a confirmed address: as a credential change
		return
	}
	if !s.mailSends(ctx, acct) {
		tooMany(w, time.Minute)
		return
	}
	lookup, taken, err := s.st.SetMailAddress(ctx, acct, addr)
	if err != nil {
		serverErr(w, err)
		return
	}
	if had && old.Verified != 0 {
		s.securityNotice(r, "mail_changed", maskAddress(addr))
		s.mail.security(acct, "mail_removed", old.Address)
	}
	s.mail.verifyMail(acct, addr, lookup, taken)
	s.hub.publishAccount(acct, liveEvent{Type: "changed", Topic: "mail", Client: clientID(r)})
	writeJSON(w, 200, s.mailOut(ctx, acct))
}

func (s *server) resendMail(w http.ResponseWriter, r *http.Request) {
	ctx, acct := r.Context(), member(r).Account
	a, ok := s.st.MailAddress(ctx, acct)
	if !ok || a.Verified != 0 {
		writeErr(w, 409, "nothing to confirm")
		return
	}
	if !s.mailSends(ctx, acct) {
		tooMany(w, time.Minute)
		return
	}
	other := s.st.MailAccount(ctx, a.Lookup)
	s.mail.verifyMail(acct, a.Address, a.Lookup, other != 0 && other != acct)
	writeJSON(w, 200, s.mailOut(ctx, acct))
}

func (s *server) deleteMailAddress(w http.ResponseWriter, r *http.Request) {
	ctx, acct := r.Context(), member(r).Account
	a, ok := s.st.MailAddress(ctx, acct)
	if !ok {
		writeJSON(w, 200, s.mailOut(ctx, acct))
		return
	}
	if a.Verified != 0 && !s.fresh(w, r) {
		return
	}
	if err := s.st.RemoveMailAddress(ctx, acct); err != nil {
		serverErr(w, err)
		return
	}
	if a.Verified != 0 {
		s.securityNotice(r, "mail_removed", maskAddress(a.Address))
		s.mail.security(acct, "mail_removed", a.Address)
	}
	s.hub.publishAccount(acct, liveEvent{Type: "changed", Topic: "mail", Client: clientID(r)})
	writeJSON(w, 200, s.mailOut(ctx, acct))
}

func (s *server) putMailPrefs(w http.ResponseWriter, r *http.Request) {
	ctx, acct := r.Context(), member(r).Account
	var p struct {
		Kinds  []string `json:"kinds"`
		Digest *bool    `json:"digest"`
	}
	if !readJSON(w, r, &p) {
		return
	}
	if a, ok := s.st.MailAddress(ctx, acct); !ok || a.Verified == 0 {
		writeErr(w, 409, "no confirmed address")
		return
	}
	var err error
	if p.Digest == nil {
		err = s.st.SetMailKinds(ctx, acct, p.Kinds)
	} else {
		err = s.st.SetMailPrefs(ctx, acct, p.Kinds, *p.Digest)
	}
	if err != nil {
		storeErr(w, err)
		return
	}
	s.hub.publishAccount(acct, liveEvent{Type: "changed", Topic: "mail", Client: clientID(r)})
	writeJSON(w, 200, s.mailOut(ctx, acct))
}

// maskAddress: "s…@example.org", for notices on the person's devices.
func maskAddress(a string) string {
	at := strings.LastIndexByte(a, '@')
	if at < 1 {
		return ""
	}
	return string([]rune(a[:at])[0]) + "…" + a[at:]
}

// ---------- recovery by e-mail (signed out) ----------

// mailRecover {address}: always the same answer, at once; the mail (if
// any) goes in the background, so neither the answer nor its timing tells
// whether the address belongs to an account.
func (s *server) mailRecover(w http.ResponseWriter, r *http.Request) {
	var p struct{ Address string }
	r.Body = http.MaxBytesReader(w, r.Body, 4096)
	if !readJSON(w, r, &p) {
		return
	}
	if !s.mail.use(r.Context(), "recovery") {
		writeJSON(w, 409, map[string]any{"error": "recovery by e-mail is off", "off": true})
		return
	}
	addr, err := mail.Address(p.Address)
	if err != nil {
		writeJSON(w, 400, map[string]any{"error": "not an e-mail address", "invalid": true})
		return
	}
	s.mail.recoverMail(addr)
	writeJSON(w, 202, map[string]any{"sent": true})
}

// ---------- link pages: GET shows a button, POST acts ----------

var mailPage = template.Must(template.New("m").Parse(`<!DOCTYPE html><html lang="{{if .Lang}}{{.Lang}}{{else}}nl{{end}}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>{{.Title}} · Akkoord</title>
<link rel="icon" href="/brand/favicon.svg"><style>
body{margin:0;font:16px/1.5 system-ui,sans-serif;background:#fff7ec;color:#2a1d16;display:grid;place-items:center;min-height:100vh}
main{max-width:420px;margin:24px;padding:24px;background:#fff;border:1px solid #e6d8c6;border-radius:18px}
h1{font-size:22px;margin:0 0 8px}p{margin:8px 0}.small{font-size:14px;color:#6b5a4c}
button{font:inherit;font-weight:600;min-height:48px;padding:0 20px;border-radius:12px;border:1px solid #b4452b;background:#b4452b;color:#fff;cursor:pointer;margin:6px 6px 0 0}
button.alt{background:#fff;color:#2a1d16;border-color:#e6d8c6}a{color:#b4452b}
@media(prefers-color-scheme:dark){body{background:#15100c;color:#f3e7d9}main{background:#221a14;border-color:#3a2e25}.small{color:#bba996}button.alt{background:#221a14;color:#f3e7d9;border-color:#3a2e25}}
</style></head><body><main id="mailPage" data-state="{{.State}}"><h1>{{.Title}}</h1>{{range .Lines}}<p>{{.}}</p>{{end}}
{{if .Buttons}}<form method="post">{{range .Buttons}}<button name="soort" value="{{.Value}}"{{if .Alt}} class="alt"{{end}}>{{.Label}}</button>{{end}}</form>{{end}}
{{if .Small}}<p class="small">{{.Small}}</p>{{end}}<p class="small"><a href="{{.Link}}">{{.LinkText}}</a></p></main></body></html>`))

type pageButton struct {
	Value, Label string
	Alt          bool
}

type mailPageData struct {
	Title, State   string
	Lang           string // "" Dutch
	Lines          []string
	Buttons        []pageButton
	Small          string
	Link, LinkText string
}

func renderMailPage(w http.ResponseWriter, code int, d mailPageData) {
	h := w.Header()
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Cache-Control", "no-store")
	h.Set("X-Robots-Tag", "noindex")
	h.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self'; frame-ancestors 'none'")
	if d.Link == "" {
		d.Link, d.LinkText = "/", "Naar Akkoord"
	}
	w.WriteHeader(code)
	mailPage.Execute(w, d)
}

// sameOrigin: a browser form on this site (not a cross-site POST that
// would sign someone into another account). Fetch metadata or Origin.
func sameOrigin(r *http.Request) bool {
	if f := r.Header.Get("Sec-Fetch-Site"); f != "" {
		return f == "same-origin"
	}
	if o := r.Header.Get("Origin"); o != "" {
		return o == requestOrigin(r) || strings.TrimPrefix(strings.TrimPrefix(o, "https://"), "http://") == r.Host
	}
	return true
}

var expiredLink = mailPageData{Title: "Deze link werkt niet meer", State: "expired",
	Lines: []string{"De link is verlopen of al gebruikt. Vraag in Akkoord een nieuwe aan."}}

func (s *server) mailVerifyPage(w http.ResponseWriter, r *http.Request) {
	if !s.st.MailTokenValid(r.Context(), "verify", r.PathValue("token")) {
		renderMailPage(w, 404, expiredLink)
		return
	}
	renderMailPage(w, 200, mailPageData{Title: "Je e-mailadres bevestigen", State: "ask",
		Lines:   []string{"Is dit adres van jou? Dan kan Akkoord je hier mail sturen over wat jij kiest, en kun je er weer mee inloggen als je je apparaat kwijt bent."},
		Buttons: []pageButton{{"ja", "Ja, dit is mijn adres", false}}, Small: "Was jij dit niet? Sluit deze pagina: zonder bevestiging sturen we niets."})
}

func (s *server) mailVerify(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	if !sameOrigin(r) {
		renderMailPage(w, 403, expiredLink)
		return
	}
	acct, lookup, err := s.st.TakeMailToken(ctx, "verify", r.PathValue("token"))
	if err == nil {
		err = s.st.VerifyMailAddress(ctx, acct, lookup)
	}
	switch {
	case errors.Is(err, store.ErrMailTaken):
		renderMailPage(w, 409, mailPageData{Title: "Dit adres is al in gebruik", State: "taken",
			Lines: []string{"Dit adres hoort al bij een ander Akkoord-account op deze server. Verwijder het daar eerst onder Ik → Instellingen → Account."}})
		return
	case err != nil:
		renderMailPage(w, 404, expiredLink)
		return
	}
	a, _ := s.st.MailAddress(ctx, acct)
	s.st.AddAlert(ctx, nil, acct, "mail_added", maskAddress(a.Address), 0, "")
	s.hub.publishAccount(acct, liveEvent{Type: "changed", Topic: "security"})
	s.hub.publishAccount(acct, liveEvent{Type: "changed", Topic: "mail"})
	renderMailPage(w, 200, mailPageData{Title: "Bevestigd", State: "verified",
		Lines: []string{"Je e-mailadres is bevestigd. Kies in Akkoord welke meldingen je per mail wilt krijgen."}, Link: "/ik/instellingen#meldingen", LinkText: "Naar Instellingen"})
}

// unsubToken reads /m/u/{acct36}.{mac}: the account when the link still
// matches its current address.
func (s *server) unsubToken(ctx context.Context, tok string) (store.MailAddr, bool) {
	id, mac, ok := strings.Cut(tok, ".")
	acct, err := strconv.ParseInt(id, 36, 64)
	if !ok || err != nil || acct <= 0 {
		return store.MailAddr{}, false
	}
	a, found := s.st.MailAddress(ctx, acct)
	if !found {
		return a, false
	}
	want := s.st.MailMAC(ctx, fmt.Sprintf("unsub|%d|%x", a.Account, a.Lookup))
	return a, b64(want[:16]) == mac
}

func unsubWhat(kind string) string {
	if kind == "alles" {
		return "alle meldingen en overzichten"
	}
	if l := noticeNL.mailKindLabel(kind); l != "" {
		return "“" + l + "”"
	}
	return ""
}

func (s *server) mailUnsubPage(w http.ResponseWriter, r *http.Request) {
	_, ok := s.unsubToken(r.Context(), r.PathValue("token"))
	kind := r.URL.Query().Get("soort")
	if !ok || unsubWhat(kind) == "" {
		renderMailPage(w, 404, expiredLink)
		return
	}
	btns := []pageButton{{kind, "Ja, zet uit", false}}
	if kind != "alles" {
		btns = append(btns, pageButton{"alles", "Helemaal geen mail meer", true})
	}
	renderMailPage(w, 200, mailPageData{Title: "Geen mail meer over " + unsubWhat(kind) + "?", State: "ask", Buttons: btns,
		Small: "Beveiligingsmeldingen blijven komen zolang je adres bij je account staat. Verwijderen kan in Akkoord onder Ik → Instellingen → Account."})
}

// mailUnsub: a form button, or a mail program's one-click POST (RFC 8058,
// body List-Unsubscribe=One-Click). The link can only switch mail off.
func (s *server) mailUnsub(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	r.Body = http.MaxBytesReader(w, r.Body, 4096)
	r.ParseForm()
	kind := r.PostForm.Get("soort")
	if kind == "" {
		kind = r.URL.Query().Get("soort")
	}
	a, ok := s.unsubToken(ctx, r.PathValue("token"))
	if !ok || unsubWhat(kind) == "" {
		renderMailPage(w, 404, expiredLink)
		return
	}
	kinds, digest := a.Kinds, a.Digest
	switch kind {
	case "alles":
		kinds, digest = nil, false
	case "digest":
		digest = false
	default:
		var keep []string
		for _, k := range kinds {
			if k != kind {
				keep = append(keep, k)
			}
		}
		kinds = keep
	}
	if err := s.st.SetMailPrefs(ctx, a.Account, kinds, digest); err != nil {
		serverErr(w, err)
		return
	}
	s.hub.publishAccount(a.Account, liveEvent{Type: "changed", Topic: "mail"})
	renderMailPage(w, 200, mailPageData{Title: "Uitgezet", State: "off",
		Lines: []string{"Je krijgt geen mail meer over " + unsubWhat(kind) + ". Weer aanzetten kan in Akkoord onder Ik → Instellingen → Meldingen → Per e-mail."},
		Small: "Beveiligingsmeldingen blijven komen zolang je adres bij je account staat.", Link: "/ik/instellingen#meldingen", LinkText: "Naar Instellingen"})
}

func (s *server) mailRecoverPage(w http.ResponseWriter, r *http.Request) {
	if !s.st.MailTokenValid(r.Context(), "recover", r.PathValue("token")) {
		renderMailPage(w, 404, mailPageData{Title: "Deze link werkt niet meer", State: "expired",
			Lines: []string{"De link is verlopen of al gebruikt. Vraag een nieuwe aan bij Inloggen → Account herstellen → Via e-mail."}, Link: "/ik/account", LinkText: "Account herstellen"})
		return
	}
	d := mailPageData{Title: "Inloggen op dit apparaat", State: "ask",
		Lines:   []string{"Met deze link log je hier in op je eigen Akkoord-account, met al je bands. Je andere apparaten blijven ingelogd en krijgen een melding."},
		Buttons: []pageButton{{"ja", "Inloggen op dit apparaat", false}}, Small: "De link werkt één keer. Heb je dit niet zelf gevraagd? Sluit deze pagina."}
	// "Ik had al een account": this browser is signed in to another (new)
	// account, say one from an invite tonight. The person may fold it into
	// the account the link is for: both are in their hands.
	if now := s.signedInAccount(r); now != 0 {
		name := s.st.AccountName(r.Context(), now)
		d.Lines = append(d.Lines, "Je bent hier nu ingelogd als "+name+". Is dat een nieuw account van jou, bijvoorbeeld van een uitnodiging nadat je je telefoon kwijt was? Voeg het dan samen met je account: alles van beide blijft, en in een band waar je twee keer in staat, worden de twee plekken één.")
		d.Buttons = []pageButton{{"samen", "Inloggen en " + name + " samenvoegen", false}, {"ja", "Alleen inloggen", true}}
	}
	renderMailPage(w, 200, d)
}

// mailRecoverSignIn: the link, once: a new session for the account on this
// device. Old sessions stay signed in and get a security notice.
func (s *server) mailRecoverSignIn(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	r.Body = http.MaxBytesReader(w, r.Body, 4096)
	fold := r.PostFormValue("soort") == "samen"
	io.Copy(io.Discard, r.Body)
	if !sameOrigin(r) || !s.mail.use(ctx, "recovery") {
		renderMailPage(w, 403, expiredLink)
		return
	}
	acct, lookup, err := s.st.TakeMailToken(ctx, "recover", r.PathValue("token"))
	if err == nil {
		if a, ok := s.st.MailAddress(ctx, acct); !ok || a.Verified == 0 || string(a.Lookup) != string(lookup) {
			err = store.ErrNotFound // the address changed since the link went out
		}
	}
	if err != nil {
		s.mailRecoverPage(w, r)
		return
	}
	old := ""
	if c, err := r.Cookie(sessionCookie); err == nil {
		old = c.Value
	}
	if now := s.signedInAccount(r); fold && now != 0 && now != acct {
		merged, err := s.st.ReturnTo(ctx, now, acct, store.ViaMail, s.st.SessionRef(ctx, old))
		if err != nil {
			serverErr(w, err)
			return
		}
		for _, id := range merged {
			s.hub.disconnect(id)
		}
		s.hub.publishAccount(acct, liveEvent{Type: "changed", Topic: "bands"})
	}
	tok, err := s.st.SignIn(ctx, acct, old)
	if err != nil {
		serverErr(w, err)
		return
	}
	setSession(w, r, tok)
	s.st.AddAlert(ctx, nil, acct, "mail_recovered", deviceLabel(r.UserAgent()), 0, s.st.SessionRef(ctx, tok))
	s.hub.publishAccount(acct, liveEvent{Type: "changed", Topic: "security"})
	s.mail.security(acct, "mail_recovered", "")
	http.Redirect(w, r, "/ik/account?hersteld=email", http.StatusSeeOther)
}

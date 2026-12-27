package server

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/stronk-dev/akkoord/internal/invite"
	"github.com/stronk-dev/akkoord/internal/mail"
	"github.com/stronk-dev/akkoord/internal/store"
)

// Volgen per e-mail (DESIGN §10.15): someone without an account follows a
// band from its public page or a public release by mail. Double opt-in, one
// mail per batch of news (new public releases and new public gigs only),
// RFC 8058 one-click unsubscribe that deletes the address. The band sees a
// count, never an address. Absent unless the admin switched the use on
// (Beheer → E-mail → Volgen per e-mail), the band's public page shows and
// the band keeps "Fans kunnen ons volgen per e-mail" on (Band → Bandpagina,
// on by default). Switched off by the band: no form, no confirm, no mail;
// who already follows stays and hears what is new once it is on again.
//
//	POST /p/{slug}/volgen[?r={release}]  {address, website (honeypot)}: a confirm mail; the same answer for every address
//	GET|POST /m/volg/{token}             confirm (GET shows a button; POST acts)
//	GET|POST /m/volg-stop/{id36}.{mac}   unsubscribe: deletes the address (POST also from a mail client, RFC 8058)
//	GET|POST /m/volg-weg/{id36}.{mac}    the same for the last mail of a band that moved
//
// A musician's public card is followed the same way (M64; the band leader's
// decision of 25 Dec 2026, "Ja, zelfde regels"; cardfollow.go):
//
//	POST /muzikant/{slug}/volgen         the form on /muzikant/{slug}
//	GET|POST /m/volgm/{token}            confirm
//	GET|POST /m/volgm-stop/{id36}.{mac}  unsubscribe: deletes the address

func (s *server) mailFollowRoutes(mux *http.ServeMux, lim *rateLimit) {
	mux.HandleFunc("POST /p/{slug}/volgen", lim.wrap(s.postFollow))
	mux.HandleFunc("POST /muzikant/{slug}/volgen", lim.wrap(s.postCardFollow)) // a musician's card (M64, cardfollow.go)
	for _, card := range []bool{false, true} {
		confirm, stop, _ := followPaths(card)
		mux.HandleFunc("GET "+confirm+"{token}", lim.wrap(s.followConfirmPage(card)))
		mux.HandleFunc("POST "+confirm+"{token}", lim.wrap(s.followConfirm(card)))
		mux.HandleFunc("GET "+stop+"{token}", lim.wrap(s.followStopPage(card)))
		mux.HandleFunc("POST "+stop+"{token}", lim.wrap(s.followStop(card)))
	}
	mux.HandleFunc("GET /m/volg-weg/{token}", lim.wrap(s.movedFollowStop))
	mux.HandleFunc("POST /m/volg-weg/{token}", lim.wrap(s.movedFollowStop))
}

// followOn: may a visitor follow bands by mail on this server?
func (s *server) followOn(ctx context.Context) bool {
	return !s.publicOff && s.mail != nil && s.mail.use(ctx, "fans")
}

// visitorLanguage: the language a signed-out visitor's browser asks for.
func visitorLanguage(r *http.Request) noticeLanguage {
	h := r.Header.Get("Accept-Language")
	if h == "" {
		h = "nl"
	}
	code := invite.Negotiate("", h)
	for i, c := range noticeCodes {
		if c == code {
			return noticeLanguage(i)
		}
	}
	return noticeNL
}

func languageOf(code string) noticeLanguage {
	for i, c := range noticeCodes {
		if c == code {
			return noticeLanguage(i)
		}
	}
	return noticeNL
}

// bandFollows: does this band let fans follow it by mail now?
func (s *server) bandFollows(ctx context.Context, p store.BandPage) bool {
	return p.Public.Follow && s.followOn(ctx)
}

// followBlock: the form on a public page, in the visitor's language.
type followBlock struct {
	Action, Lang  string
	Sent, Invalid bool
	Error         string       // the refusal to show above the form (invalid, disposable, Tor, busy)
	Address       string       // what this visitor typed before a refusal (followDrafts), shown once
	NoForm        bool         // mail follow is off: only the other ways (the band page's one Volgen door)
	More          []followLink // the other ways to follow, under the form
	L             map[string]string
}

type followLink struct{ ID, Href, Label string }

// mailFollowBlock: the form in lang, the language of the page around it
// (its language row, the cookie, the account, then the browser).
func (s *server) mailFollowBlock(r *http.Request, p store.BandPage, band, action, lang string) *followBlock {
	if !s.bandFollows(r.Context(), p) {
		return nil
	}
	return s.followForm(r, band, action, lang)
}

func (s *server) followForm(r *http.Request, name, action, lang string) *followBlock {
	l, band := languageOf(lang), name
	b := &followBlock{Action: action, Lang: noticeCodes[l], Address: s.followDrafts.take(r), L: map[string]string{
		"title": l.line("follow.title", band), "lead": l.line("follow.lead"), "address": l.line("follow.address"),
		"button": l.line("follow.button"), "sent": l.line("follow.sent"), "invalid": l.line("follow.invalid"), "jump": l.line("follow.jump")}}
	switch r.URL.Query().Get("volgen") {
	case "verstuurd":
		b.Sent = true
	case "ongeldig":
		b.Invalid, b.Error = true, b.L["invalid"]
	case "tijdelijk": // a disposable address (abuse.go)
		b.Error = l.line("abuse.disposable")
	case "tor":
		b.Error = l.line("abuse.tor")
	case "bezet": // banned for a while
		b.Error = l.line("abuse.busy")
	}
	return b
}

// The form, shared by the band page and a release page: no script; its own
// small styles, so it reads the same inside either page.
const followTemplate = `{{define "follow"}}<section class="volg" id="volgen" aria-labelledby="volgH" lang="{{.Lang}}"><style>
.volg{margin-block:32px 8px;padding:clamp(18px,3vw,28px);border-radius:16px;border:1px solid #d6d3c4;background:#fffdf6;color:#172523;max-width:720px}
.volg h2{font-size:22px;margin:0 0 6px;letter-spacing:-.02em}.volg p{margin:0 0 12px}.volg .volgsub{color:#4d5e59;font-size:15px}
.volgrow{display:flex;gap:10px;flex-wrap:wrap}.volgrow input{flex:1 1 220px;min-width:0;font:inherit;min-height:44px;padding:10px 12px;border:1px solid #b9b6a6;border-radius:12px;background:#fff;color:#172523}
.volg label{display:block;font-weight:680;margin-bottom:6px}.volgbtn{font:inherit;font-weight:680;min-height:44px;padding:10px 19px;border-radius:30px;border:0;background:#ff744e;color:#151c19;cursor:pointer}
.volgmsg{padding:12px 16px;border-radius:12px;font-weight:650}.volgmsg.ok{background:#d9ebd9}.volgmsg.err{background:#fde2d8}
.volghp{position:absolute;left:-10000px;width:1px;height:1px;overflow:hidden}
.volgmore{display:flex;flex-wrap:wrap;gap:4px 18px;margin:14px 0 0}.volgmore a{display:inline-flex;align-items:center;min-height:44px;font-weight:650;color:inherit}
</style><h2 id="volgH">{{.L.title}}</h2>{{if not .NoForm}}<p class="volgsub">{{.L.lead}}</p>
{{if .Sent}}<p class="volgmsg ok" id="volgSent" role="status">{{.L.sent}}</p>{{else}}
{{if .Error}}<p class="volgmsg err" id="volgErr" role="alert">{{.Error}}</p>{{end}}
<form id="volgForm" method="post" action="{{.Action}}"><input type="hidden" name="lang" value="{{.Lang}}"><label for="volgAddr">{{.L.address}}</label>
<div class="volgrow"><input id="volgAddr" name="address" type="email"{{if .Address}} value="{{.Address}}"{{end}} required maxlength="254" autocomplete="email" inputmode="email"><button class="volgbtn" type="submit">{{.L.button}}</button></div>
<div class="volghp" aria-hidden="true"><label>Website <input name="website" tabindex="-1" autocomplete="off"></label></div></form>{{end}}{{end}}
{{if .More}}<p class="volgmore">{{range .More}}<a id="{{.ID}}" href="{{.Href}}">{{.Label}}</a>{{end}}</p>{{end}}</section>{{end}}`

// followTemplate is parsed into the band page's and a release page's templates (publicposter.go, publicrelease.go).

// followOwner: whom a follower follows by mail: a band (its workspace), or
// a musician's public card (Card, the musician's account; M64).
type followOwner struct {
	Card bool
	ID   int64
}

// ownerFollows: does this band or musician take mail followers now?
func (s *server) ownerFollows(ctx context.Context, o followOwner) bool {
	if o.Card {
		return s.cardFollows(ctx, o.ID)
	}
	return s.bandFollowsByID(ctx, o.ID)
}

// ownerName: the band's name or the musician's public name.
func (s *server) ownerName(ctx context.Context, o followOwner) string {
	if o.Card {
		c, _ := s.st.Card(ctx, o.ID)
		return c.Name
	}
	b, _ := s.st.Band(ctx, o.ID)
	return b.Name
}

// followPaths: the routes of a follower's links (confirm, unsubscribe) and
// the key of the unsubscribe link's MAC.
func followPaths(card bool) (confirm, stop, mac string) {
	if card {
		return "/m/volgm/", "/m/volgm-stop/", "cardfollow"
	}
	return "/m/volg/", "/m/volg-stop/", "follow"
}

// postFollow: the form. Every valid address gets the same answer: a new
// follower, one who already follows and one asked too often look alike.
func (s *server) postFollow(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	ws, p, ok := s.publicBand(w, r)
	if !ok {
		return
	}
	if !s.bandFollows(ctx, p) {
		notFoundPage(w, r)
		return
	}
	back := "/p/" + p.Public.Slug
	if rid := r.URL.Query().Get("r"); rid != "" {
		if id, err := strconv.ParseInt(rid, 10, 64); err == nil && id > 0 {
			if _, ok := s.publicRelease(ctx, ws, id); ok {
				back += "/r/" + strconv.FormatInt(id, 10)
			}
		}
	}
	s.takeFollow(w, r, followOwner{ID: ws}, back)
}

// takeFollow: the form's post for a band or a musician, back to the page
// it came from (back; a public stream's page when ?w= names one).
func (s *server) takeFollow(w http.ResponseWriter, r *http.Request, o followOwner, back string) {
	ctx := r.Context()
	if wk := r.URL.Query().Get("w"); validWatchKey(wk) { // the form on a public stream's page goes back there
		back = "/kijken/" + wk
	}
	r.Body = http.MaxBytesReader(w, r.Body, 4096)
	if err := r.ParseForm(); err != nil || !sameOrigin(r) {
		http.Redirect(w, r, back+"#volgen", http.StatusSeeOther)
		return
	}
	done := back + "?volgen=verstuurd#volgen"
	if r.PostForm.Get("website") != "" { // a bot filled the hidden field: looks fine, stores nothing
		http.Redirect(w, r, done, http.StatusSeeOther)
		return
	}
	// A refusal goes back to the page with what was typed kept for its next
	// render (followDrafts): never in the address bar.
	refuse := func(why string) {
		s.followDrafts.keep(w, r, r.PostForm.Get("address"), s.now())
		http.Redirect(w, r, back+"?volgen="+why+"#volgen", http.StatusSeeOther)
	}
	address, err := mail.Address(r.PostForm.Get("address"))
	if err != nil {
		refuse("ongeldig")
		return
	}
	// Afweer (abuse.go): a ban or a Tor exit is told so; a disposable
	// address is refused openly, before the gate's work.
	if why := s.writeRefusal(r); why != "" {
		refuse(map[string]string{refuseBusy: "bezet", refuseTor: "tor"}[why])
		return
	}
	if s.disposable(ctx, address) {
		refuse("tijdelijk")
		return
	}
	kind := s.followProof(w, r, o, address, back) // the gate (followgate.go)
	if kind == "" {
		return
	}
	// Over the sends per client: the usual "kijk in je mail", nothing sent
	// (the form answers alike for every address).
	if !s.admitSend(r, famFollow) {
		http.Redirect(w, r, done, http.StatusSeeOther)
		return
	}
	l := formLanguage(r)
	begin := s.st.BeginMailFollow
	if o.Card {
		begin = s.st.BeginCardFollow
	}
	tok, send, err := begin(ctx, o.ID, address, noticeCodes[l])
	if err != nil {
		serverErr(w, err)
		return
	}
	if send {
		s.mail.followConfirmMail(o, address, tok, l, kind)
	}
	http.Redirect(w, r, done, http.StatusSeeOther)
}

// followDraftBox keeps the address a visitor typed into a follow form that
// was refused, for the one render of the page the browser is sent back to:
// in memory, behind an opaque single-use cookie, at most ten minutes, so the
// address never travels in a URL and nobody else can see it.
type followDraftBox struct {
	mu sync.Mutex
	m  map[string]followDraft
}

type followDraft struct {
	address string
	until   time.Time
}

const (
	followDraftCookie = "ak_volgen"
	followDraftTTL    = 10 * time.Minute
	followDraftMax    = 5000
)

func (d *followDraftBox) keep(w http.ResponseWriter, r *http.Request, address string, now time.Time) {
	address = strings.TrimSpace(address)
	if address == "" || len(address) > 254 {
		return
	}
	id := rand.Text()
	d.mu.Lock()
	if d.m == nil {
		d.m = map[string]followDraft{}
	}
	for k, v := range d.m {
		if !now.Before(v.until) {
			delete(d.m, k)
		}
	}
	if len(d.m) >= followDraftMax {
		d.mu.Unlock()
		return
	}
	d.m[id] = followDraft{address, now.Add(followDraftTTL)}
	d.mu.Unlock()
	http.SetCookie(w, &http.Cookie{Name: followDraftCookie, Value: id, Path: "/", MaxAge: int(followDraftTTL / time.Second),
		HttpOnly: true, Secure: secure(r), SameSite: http.SameSiteLaxMode})
}

// take returns the draft once; a reload shows the empty form.
func (d *followDraftBox) take(r *http.Request) string {
	c, err := r.Cookie(followDraftCookie)
	if err != nil || c.Value == "" {
		return ""
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	v, ok := d.m[c.Value]
	delete(d.m, c.Value)
	if !ok || !time.Now().Before(v.until) {
		return ""
	}
	return v.address
}

// formLanguage: the language of the page the form was on, for the mails.
func formLanguage(r *http.Request) noticeLanguage {
	if lc := r.PostForm.Get("lang"); knownLang(lc) {
		return languageOf(lc)
	}
	return visitorLanguage(r)
}

// watchFollowMail: Volgen per e-mail on a public stream's page, before,
// during and after the stream (M49; band leader's decision of 25 Dec 2026:
// the form first, "Heb je al een account? Log in" second): the band's form,
// or for a stream of a person their public card's (M64). It posts to that
// page's own route and comes back to this page (key).
func (s *server) watchFollowMail(r *http.Request, band, host int64, key, lang string) *followBlock {
	ctx := r.Context()
	var f *followBlock
	switch {
	case band != 0:
		_, p, ok := s.visiblePublicBandByID(ctx, band)
		b, err := s.st.Band(ctx, band)
		if !ok || err != nil {
			return nil
		}
		f = s.mailFollowBlock(r, p, b.Name, "/p/"+p.Public.Slug+"/volgen", lang)
	case host != 0:
		f = s.cardFollowBlock(r, host, lang)
	}
	if f != nil && validWatchKey(key) {
		f.Action += "?w=" + key
	}
	return f
}

// followConfirmMail: the confirm link, in the background. Nothing else is
// ever sent to an address before its owner taps it.
// kind is follow_confirm (the gate's work was done) or follow_slow (no
// script), each with its own budget (deliver).
func (m *mailer) followConfirmMail(o followOwner, address, tok string, l noticeLanguage, kind string) {
	m.wg.Add(1)
	go func() {
		defer m.wg.Done()
		ctx := context.Background()
		st, ok := m.ready(ctx)
		if !ok || !st.Fans {
			return
		}
		name := m.s.ownerName(ctx, o)
		if name == "" {
			return
		}
		confirm, _, _ := followPaths(o.Card)
		link := m.origin(st) + confirm + tok
		subject := l.line("follow.confirmSubject", name)
		paras := []string{l.line("follow.confirmLine", name), l.line("follow.confirmOnly")}
		note := l.line("follow.confirmNotYou")
		p := m.page(st, subject, paras[0])
		p.Lang, p.Paras, p.Notes = noticeCodes[l], paras, []string{note}
		p.Action = &mail.Link{Label: l.line("follow.confirmButton"), URL: link}
		p.Reason = l.line("follow.confirmReason")
		if o.Card {
			p.Reason = l.line("follow.confirmReasonCard")
		}
		body := strings.Join(paras, "\n\n") + "\n\n" + p.Action.Label + ": " + link + "\n\n" + note + "\n"
		m.deliver(ctx, st, 0, kind, address, mail.Message{Subject: subject, Body: body, Page: p})
	}()
}

func (s *server) followPending(ctx context.Context, card bool, tok string) followOwner {
	if card {
		return followOwner{Card: true, ID: s.st.CardFollowPending(ctx, tok)}
	}
	return followOwner{ID: s.st.MailFollowPending(ctx, tok)}
}

// followConfirmPage: the confirm link opened (a mail scanner GETs too):
// a button, nothing confirmed yet.
func (s *server) followConfirmPage(card bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ctx := r.Context()
		l := visitorLanguage(r)
		o := s.followPending(ctx, card, r.PathValue("token"))
		name := ""
		if o.ID != 0 {
			name = s.ownerName(ctx, o)
		}
		if name == "" {
			renderMailPage(w, 404, followExpired(l))
			return
		}
		if !s.ownerFollows(ctx, o) {
			renderMailPage(w, 404, followPaused(l, name))
			return
		}
		renderMailPage(w, 200, mailPageData{Lang: noticeCodes[l], Title: l.line("follow.askTitle", name), State: "ask",
			Lines: []string{l.line("follow.confirmOnly")}, Buttons: []pageButton{{"ja", l.line("follow.askButton"), false}},
			Small: l.line("follow.confirmNotYou"), Link: "/", LinkText: "Akkoord"})
	}
}

// followPaused: the confirm link of a band, musician or server that switched
// follow by mail off meanwhile; the page has no form to send them back to.
func followPaused(l noticeLanguage, name string) mailPageData {
	return mailPageData{Lang: noticeCodes[l], Title: l.line("follow.pausedTitle", name), State: "expired", Lines: []string{l.line("follow.paused")}, Link: "/", LinkText: "Akkoord"}
}

func followExpired(l noticeLanguage) mailPageData {
	return mailPageData{Lang: noticeCodes[l], Title: l.line("follow.expiredTitle"), State: "expired", Lines: []string{l.line("follow.expired")}, Link: "/", LinkText: "Akkoord"}
}

func (s *server) followConfirm(card bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ctx := r.Context()
		l := visitorLanguage(r)
		if !sameOrigin(r) || !s.followOn(ctx) {
			renderMailPage(w, 403, followExpired(l))
			return
		}
		tok := r.PathValue("token")
		o := s.followPending(ctx, card, tok)
		if o.ID == 0 {
			renderMailPage(w, 404, followExpired(l))
			return
		}
		name := s.ownerName(ctx, o)
		if !s.ownerFollows(ctx, o) {
			renderMailPage(w, 404, followPaused(l, name))
			return
		}
		s.seeFollowItems(ctx, o) // what is public now is not news to this follower
		confirm := s.st.ConfirmMailFollow
		if card {
			confirm = s.st.ConfirmCardFollow
		}
		if _, _, err := confirm(ctx, tok); err != nil {
			renderMailPage(w, 404, followExpired(l))
			return
		}
		d := mailPageData{Lang: noticeCodes[l], Title: l.line("follow.doneTitle", name), State: "volgt", Lines: []string{l.line("follow.done")}, Link: "/", LinkText: "Akkoord"}
		if page := s.ownerPage(ctx, o); page != "" {
			d.Link, d.LinkText = page, name
		}
		renderMailPage(w, 200, d)
	}
}

func (s *server) bandFollowsByID(ctx context.Context, ws int64) bool {
	p, err := s.st.BandPageOf(ctx, ws)
	return err == nil && s.bandFollows(ctx, p)
}

// followStopLink: /m/volg-stop/{id36}.{mac} (a musician's: /m/volgm-stop/),
// bound to the follower and its address.
func (m *mailer) followStopLink(ctx context.Context, st mailSettings, f store.MailFollow) string {
	_, stop, key := followPaths(f.Card)
	mac := m.s.st.MailMAC(ctx, fmt.Sprintf("%s|%d|%x", key, f.ID, f.Lookup))
	return m.origin(st) + stop + strconv.FormatInt(f.ID, 36) + "." + b64(mac[:16])
}

func (s *server) followStopToken(ctx context.Context, card bool, tok string) (store.MailFollow, bool) {
	id36, mac, ok := strings.Cut(tok, ".")
	id, err := strconv.ParseInt(id36, 36, 64)
	if !ok || err != nil || id <= 0 {
		return store.MailFollow{}, false
	}
	of := s.st.MailFollowOf
	if card {
		of = s.st.CardFollowOf
	}
	f, found := of(ctx, id)
	if !found {
		return f, false
	}
	_, _, key := followPaths(card)
	want := s.st.MailMAC(ctx, fmt.Sprintf("%s|%d|%x", key, f.ID, f.Lookup))
	return f, b64(want[:16]) == mac
}

func followGone(l noticeLanguage, card bool) mailPageData {
	line := l.line("follow.gone")
	if card {
		line = l.line("follow.goneCard")
	}
	return mailPageData{Lang: noticeCodes[l], Title: l.line("follow.goneTitle"), State: "off", Lines: []string{line}, Link: "/", LinkText: "Akkoord"}
}

func (s *server) followStopPage(card bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		l := visitorLanguage(r)
		f, ok := s.followStopToken(r.Context(), card, r.PathValue("token"))
		if !ok {
			renderMailPage(w, 200, followGone(l, card))
			return
		}
		small := l.line("follow.stopSmall")
		if card {
			small = l.line("follow.stopSmallCard")
		}
		renderMailPage(w, 200, mailPageData{Lang: noticeCodes[l], Title: l.line("follow.stopTitle", s.ownerName(r.Context(), followOwner{card, f.Band})), State: "ask",
			Buttons: []pageButton{{"ja", l.line("follow.stopButton"), false}}, Small: small, Link: "/", LinkText: "Akkoord"})
	}
}

// followStop: a form button or a mail program's one-click POST (RFC 8058).
// The row goes, with the address: nothing is kept to "remember" a stop.
func (s *server) followStop(card bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ctx := r.Context()
		l := visitorLanguage(r)
		r.Body = http.MaxBytesReader(w, r.Body, 4096)
		r.ParseForm()
		f, ok := s.followStopToken(ctx, card, r.PathValue("token"))
		if !ok { // already gone: the same answer, so a second tap or a retrying mail client is fine
			renderMailPage(w, 200, followGone(l, card))
			return
		}
		if err := s.st.DeleteMailFollow(ctx, f); err != nil {
			serverErr(w, err)
			return
		}
		name := s.ownerName(ctx, followOwner{card, f.Band})
		renderMailPage(w, 200, mailPageData{Lang: noticeCodes[l], Title: l.line("follow.offTitle"), State: "off", Lines: []string{l.line("follow.off", name)}, Link: "/", LinkText: "Akkoord"})
	}
}

// ---------- the news ----------

// followNews: one public thing, as a follower's mail shows it.
type followNews struct {
	Kind             string // release, gig
	Title, Day, Time string
	Place, Path      string
}

func (s *server) visiblePublicBandByID(ctx context.Context, ws int64) (int64, store.BandPage, bool) {
	p, err := s.st.BandPageOf(ctx, ws)
	if err != nil || !p.Public.On || p.Public.Slug == "" {
		return 0, store.BandPage{}, false
	}
	return s.visiblePublicBand(ctx, p.Public.Slug)
}

// ownerPage: the band's or musician's public page now ("" when it is off).
func (s *server) ownerPage(ctx context.Context, o followOwner) string {
	if o.Card {
		if path := s.cardPublicPath(ctx, o.ID); path != "" {
			if _, _, _, ok := s.publicMusician(ctx, strings.TrimPrefix(path, "/muzikant/")); ok {
				return path
			}
		}
		return ""
	}
	if _, p, ok := s.visiblePublicBandByID(ctx, o.ID); ok {
		return "/p/" + p.Public.Slug
	}
	return ""
}

// followPublic: what the band shows on its public page now (only what a
// visitor sees: releases for everyone and upcoming gigs marked public), or
// for a musician what their public card shows (cardfollow.go).
func (s *server) followPublic(ctx context.Context, o followOwner) (map[string]followNews, string, bool) {
	if o.Card {
		return s.cardFollowPublic(ctx, o.ID)
	}
	ws := o.ID
	_, p, ok := s.visiblePublicBandByID(ctx, ws)
	if !ok {
		return nil, "", false
	}
	out := map[string]followNews{}
	base := "/p/" + p.Public.Slug
	for _, c := range s.publicReleases(ctx, ws) {
		id := strconv.FormatInt(c.x.ID, 10)
		out["release:"+id] = followNews{Kind: "release", Title: c.x.Title, Path: base + "/r/" + id}
	}
	if p.Public.Gigs {
		gigs, _ := s.st.PageGigs(ctx, ws, true, true)
		for _, g := range gigs {
			t := g.Start
			if t == "" {
				t = g.Part
			}
			out["gig:"+strconv.FormatInt(g.Event, 10)] = followNews{Kind: "gig", Day: g.Day, Time: t, Place: s.followGigPlace(ctx, g.Event), Path: base + "#gigs"}
		}
	}
	return out, base, true
}

// followGigPlace: the place a follower's mail names (AGENTS.md rule 5,
// "public place"; band leader's decision on A2 Q6b): the venue of a gig
// announced through the scene, or the town of a person's night; never the
// planner's free text, which may be a home address.
func (s *server) followGigPlace(ctx context.Context, event int64) string {
	e, err := s.st.SceneEvent(ctx, event)
	if err != nil || !e.Public {
		return ""
	}
	if e.Venue != "" {
		return e.Venue
	}
	return e.City
}

// seeFollowItems records the band's or musician's public items now (they
// keep their first place); returns them and the public page.
func (s *server) seeFollowItems(ctx context.Context, o followOwner) (map[string]followNews, string, bool) {
	news, page, ok := s.followPublic(ctx, o)
	if !ok {
		return nil, page, false
	}
	keys := make([]string, 0, len(news))
	for k := range news {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	s.st.SeeFollowItems(ctx, o.Card, o.ID, keys)
	return news, page, true
}

// follows: one pass over the bands and musicians someone follows by mail.
// An item waits as long as a notice does (the band may take a click back),
// then every follower gets one mail with what is new and still public.
func (m *mailer) follows(ctx context.Context, st mailSettings) {
	for _, card := range []bool{false, true} {
		owners, err := m.s.st.MailFollowBands(ctx, card)
		if err != nil {
			continue
		}
		for _, id := range owners {
			m.ownerFollows(ctx, st, followOwner{card, id})
		}
	}
}

func (m *mailer) ownerFollows(ctx context.Context, st mailSettings, o followOwner) {
	if !m.s.ownerFollows(ctx, o) {
		return // switched off: nothing goes, nothing is lost
	}
	news, page, ok := m.s.seeFollowItems(ctx, o)
	if !ok {
		return // the page is off or hidden: nothing goes, nothing is lost
	}
	name := m.s.ownerName(ctx, o)
	if name == "" {
		return
	}
	followers, _ := m.s.st.MailFollowers(ctx, o.Card, o.ID)
	for _, f := range followers {
		items, _ := m.s.st.FollowItemsAfter(ctx, o.Card, o.ID, f.Mark)
		mark := f.Mark
		var out []followNews
		for _, it := range items {
			if time.Since(time.Unix(it.Seen, 0)) < m.wait {
				break // still young
			}
			mark = it.ID
			if n, ok := news[it.Item]; ok {
				out = append(out, n)
			}
		}
		if mark == f.Mark {
			continue
		}
		if len(out) == 0 {
			m.s.st.SetMailFollowMark(ctx, f, mark)
			continue
		}
		err := m.deliver(ctx, st, 0, "follow", f.Address, m.followMail(ctx, st, f, name, page, out))
		switch {
		case err == nil:
			m.s.st.MailFollowDelivered(ctx, f, false)
		case mail.Class(err) == mail.Recipient:
			m.s.st.MailFollowDelivered(ctx, f, true)
		case errors.Is(err, errMailLimit) || !mail.Permanent(err):
			continue // the next round tries again
		}
		m.s.st.SetMailFollowMark(ctx, f, mark)
	}
}

// followMail: the news as the public page shows it, with the stop link.
func (m *mailer) followMail(ctx context.Context, st mailSettings, f store.MailFollow, band, page string, news []followNews) mail.Message {
	l := languageOf(f.Lang)
	origin := m.origin(st)
	var subject string
	switch {
	case len(news) > 1:
		subject = l.line("follow.subjectMany", band)
	case news[0].Kind == "release":
		subject = l.line("follow.subjectRelease", band, news[0].Title)
	default:
		subject = l.line("follow.subjectGig", band, l.weekdayDay(news[0].Day))
	}
	p := m.page(st, band, subject)
	p.Lang = noticeCodes[l]
	var b strings.Builder
	for _, n := range news {
		it := mail.Item{URL: origin + n.Path}
		if n.Kind == "release" {
			it.Title, it.Line = l.line("follow.release"), n.Title
		} else {
			parts := []string{l.weekdayDay(n.Day), l.part(n.Time)}
			if n.Title != "" {
				parts = append(parts, n.Title)
			}
			if n.Place != "" {
				parts = append(parts, n.Place)
			}
			it.Title, it.Line = l.line("follow.gig"), strings.Join(parts, " · ")
		}
		p.Items = append(p.Items, it)
		b.WriteString(it.Title + ": " + it.Line + "\n" + it.URL + "\n\n")
	}
	if len(news) == 1 {
		p.Action, p.Items[0].URL = &mail.Link{Label: l.line("follow.view"), URL: p.Items[0].URL}, ""
	} else {
		p.Action = &mail.Link{Label: l.line("follow.toBand", band), URL: origin + page}
	}
	stop := m.followStopLink(ctx, st, f)
	p.Reason = l.line("follow.reason", band)
	p.Links = []mail.Link{{Label: l.line("follow.stopLink", band), URL: stop}}
	b.WriteString("-- \n" + p.Reason + "\n" + p.Links[0].Label + ": " + stop + "\n")
	return mail.Message{Subject: subject, Body: b.String(), Unsubscribe: stop, Page: p}
}

// weekdayDay: "za 14 maart".
func (l noticeLanguage) weekdayDay(d string) string {
	t, err := time.Parse(time.DateOnly, d)
	if err != nil {
		return d
	}
	return noticeWeekdays[l][t.Weekday()] + " " + l.day(d)
}

// ---------- a band that moved: the last mail ----------

// movedFollows sends each follower of a band that moved to another server
// one last mail (the band leader's decision of 23 Dec 2026; AGENTS.md rule
// 5, e-mail): "{band} is verhuisd · volg ze opnieuw op het nieuwe adres",
// with the band's public page on the new server (the new server's resolver:
// the page once it is public there, "not public yet" before), also when the
// band did not tick public redirects (the band leader's decision of 23 Dec
// 2026, "Wel de link"), in the follower's language with the one-click unsubscribe. Then the
// address is deleted; it never travels to the new server. A mail refused
// for good deletes it too; one that cannot go now waits for the next round
// (at most store.MovedFollowKeep).
func (m *mailer) movedFollows(ctx context.Context, st mailSettings) {
	list, err := m.s.st.MovedFollows(ctx)
	if err != nil {
		return
	}
	for _, f := range list {
		err := m.deliver(ctx, st, 0, "follow_moved", f.Address, m.movedFollowMail(ctx, st, f))
		if err == nil || mail.Class(err) == mail.Recipient || mail.Permanent(err) && !errors.Is(err, errMailLimit) {
			m.s.st.DropMovedFollow(ctx, f.ID)
		}
	}
}

func (m *mailer) movedFollowStopLink(ctx context.Context, st mailSettings, f store.MovedFollow) string {
	mac := m.s.st.MailMAC(ctx, fmt.Sprintf("follow-moved|%d|%x", f.ID, f.Lookup))
	return m.origin(st) + "/m/volg-weg/" + strconv.FormatInt(f.ID, 36) + "." + b64(mac[:16])
}

func (m *mailer) movedFollowMail(ctx context.Context, st mailSettings, f store.MovedFollow) mail.Message {
	l := languageOf(f.Lang)
	subject := l.line("follow.movedSubject", f.Band)
	line := l.line("follow.movedLine", f.Band)
	if f.Link == "" {
		line = l.line("follow.movedNoPage", f.Band)
	}
	paras := []string{line, l.line("follow.movedErased")}
	p := m.page(st, f.Band, subject)
	p.Lang, p.Paras = noticeCodes[l], paras
	var b strings.Builder
	b.WriteString(strings.Join(paras, "\n\n") + "\n\n")
	if f.Link != "" {
		p.Action = &mail.Link{Label: l.line("follow.movedButton"), URL: f.Link}
		b.WriteString(p.Action.Label + ": " + f.Link + "\n\n")
	}
	stop := m.movedFollowStopLink(ctx, st, f)
	p.Reason = l.line("follow.reason", f.Band)
	p.Links = []mail.Link{{Label: l.line("follow.stopLink", f.Band), URL: stop}}
	b.WriteString("-- \n" + p.Reason + "\n" + p.Links[0].Label + ": " + stop + "\n")
	return mail.Message{Subject: subject, Body: b.String(), Unsubscribe: stop, Page: p}
}

// movedFollowStop: the last mail's unsubscribe (a page or a mail program's
// one-click POST): the address goes now if it is still queued; the answer
// is the same either way.
func (s *server) movedFollowStop(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	l := visitorLanguage(r)
	if r.Method == http.MethodPost {
		r.Body = http.MaxBytesReader(w, r.Body, 4096)
		r.ParseForm()
		id36, mac, _ := strings.Cut(r.PathValue("token"), ".")
		if id, err := strconv.ParseInt(id36, 36, 64); err == nil && id > 0 {
			if f, ok := s.st.MovedFollowOf(ctx, id); ok {
				want := s.st.MailMAC(ctx, fmt.Sprintf("follow-moved|%d|%x", f.ID, f.Lookup))
				if b64(want[:16]) == mac {
					s.st.DropMovedFollow(ctx, f.ID)
				}
			}
		}
	}
	renderMailPage(w, 200, mailPageData{Lang: noticeCodes[l], Title: l.line("follow.goneTitle"), State: "off", Lines: []string{l.line("follow.gone")}, Link: "/", LinkText: "Akkoord"})
}

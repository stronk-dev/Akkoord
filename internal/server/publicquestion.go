package server

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/stronk-dev/akkoord/internal/mail"
	"github.com/stronk-dev/akkoord/internal/store"
)

// Vraag het de band (DESIGN §6.6): the public band page carries a form for a
// booker, an organiser or a fan to ask the band something, without an
// account and without an e-mail address on the page. It works without
// script, like Melden (publicnotice.go): a signed, timed form token (at least
// askMinAge old, single use), a honeypot ("website"), askPerClient questions
// per client a day (in memory only), and the store's caps per band and for
// the server (store.BandQuestionsPerDay, BandQuestionsServerDay). No captcha
// and no outside service. The question lands in the band's channel Algemeen
// (store/bandquestions.go); the visitor gets "Verstuurd" with a private
// code for the question's status page (questionstatus.go, W34). Nothing
// about the visitor is kept beyond what they typed, for 90 days.
//
//	POST /p/{slug}/vraag  {t, name, contact, period, body, website}
//	                      303 to /avond/VRAAG-…#verstuurd; 400 or 429 the page again with the reason

const (
	askMinAge    = 4 * time.Second
	askMaxAge    = 2 * time.Hour
	askPerClient = 3
)

// publicAsk: the question form's state on the public page.
type publicAsk struct {
	Token, Name, Contact, Period, Body, Error string
	Sent                                      bool
}

func (s *server) askToken(issued int64) string {
	return askFormToken(s.st.RequestSecret(contextBG()), issued)
}

// askFormToken: "<issued>.<mac>", the form's signed time (its own purpose, not Melden's).
func askFormToken(secret []byte, issued int64) string {
	m := hmac.New(sha256.New, secret)
	fmt.Fprintf(m, "vraag.%d", issued)
	return strconv.FormatInt(issued, 10) + "." + base64.RawURLEncoding.EncodeToString(m.Sum(nil)[:18])
}

// checkAskToken: "" when tok is ours and between askMinAge and askMaxAge old.
func (s *server) checkAskToken(tok string) string {
	ts, _, ok := strings.Cut(tok, ".")
	issued, err := strconv.ParseInt(ts, 10, 64)
	if !ok || err != nil || !hmac.Equal([]byte(tok), []byte(s.askToken(issued))) {
		return "pub.ask.expired"
	}
	age := time.Since(time.Unix(issued, 0))
	if age < askMinAge {
		return "pub.ask.fast"
	}
	if age > askMaxAge {
		return "pub.ask.expired"
	}
	return ""
}

var (
	askEmail = regexp.MustCompile(`^[^@\s]+@[^@\s]+\.[^@\s]+$`)
	askDigit = regexp.MustCompile(`\d`)
)

// reachable: an e-mail address or a phone number (at least 6 digits).
func reachable(c string) bool {
	return askEmail.MatchString(c) || len(askDigit.FindAllString(c, -1)) >= 6
}

func (s *server) postQuestion(w http.ResponseWriter, r *http.Request) {
	ws, p, ok := s.publicBand(w, r)
	if !ok {
		return
	}
	if !p.Public.Ask {
		notFoundPage(w, r)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
	if err := r.ParseForm(); err != nil {
		http.Error(w, textFor(requestLang(r)).T("pub.tooBig"), http.StatusBadRequest)
		return
	}
	f := r.PostForm
	body, _ := cleanText(strings.TrimSpace(f.Get("body")), 100000)
	a := &publicAsk{Token: f.Get("t"), Name: cleanName(f.Get("name"), 1000), Contact: cleanName(f.Get("contact"), 1000),
		Period: cleanName(f.Get("period"), 1000), Body: body}
	again := func(status int, msg string) {
		a.Error = msg
		if s.checkAskToken(a.Token) != "" || status == http.StatusTooManyRequests {
			a.Token = s.askToken(time.Now().Unix())
		}
		s.renderPublicPage(w, r, ws, p, status, a)
	}
	done := "/p/" + p.Public.Slug + "?vraag=verstuurd#vraag"
	if f.Get("website") != "" { // a bot filled the hidden field: looks fine, stores nothing
		http.Redirect(w, r, done, http.StatusSeeOther)
		return
	}
	if msg := s.checkAskToken(a.Token); msg != "" {
		again(http.StatusBadRequest, msg)
		return
	}
	n := utf8.RuneCountInString
	switch {
	case a.Name == "":
		again(http.StatusBadRequest, "pub.ask.name")
		return
	case !reachable(a.Contact):
		again(http.StatusBadRequest, "pub.ask.contact")
		return
	case a.Body == "":
		again(http.StatusBadRequest, "pub.ask.body")
		return
	case n(a.Name) > store.BandQuestionName || n(a.Contact) > store.BandQuestionContact || n(a.Period) > store.BandQuestionPeriod || n(a.Body) > store.BandQuestionBody:
		again(http.StatusBadRequest, "pub.ask.long")
		return
	}
	// Afweer (abuse.go): honest refusals that keep what was typed.
	switch s.writeRefusal(r) {
	case refuseBusy:
		w.Header().Set("Retry-After", "3600")
		again(http.StatusTooManyRequests, "pub.abuse.busy")
		return
	case refuseTor:
		again(http.StatusForbidden, "pub.abuse.tor")
		return
	}
	if addr, err := mail.Address(a.Contact); err == nil && s.disposable(r.Context(), addr) {
		again(http.StatusBadRequest, "pub.abuse.disposable")
		return
	}
	ip := s.limits.client(r)
	if ok, rate := s.askGuard.admit(ip, a.Token, time.Now().Unix(), askPerClient); !ok {
		w.Header().Set("Retry-After", "3600")
		if rate {
			again(http.StatusTooManyRequests, "pub.ask.rate")
		} else {
			again(http.StatusBadRequest, "pub.ask.dup")
		}
		return
	}
	if !s.admitSend(r, famAsk) {
		w.Header().Set("Retry-After", "3600")
		again(http.StatusTooManyRequests, "pub.abuse.busy")
		return
	}
	conv, told, code, err := s.st.AddBandQuestion(r.Context(), ws, store.BandQuestion{Name: a.Name, Contact: a.Contact, Period: a.Period, Body: a.Body})
	if errors.Is(err, store.ErrQuestionsFull) {
		w.Header().Set("Retry-After", "3600")
		again(http.StatusTooManyRequests, "pub.ask.full")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	s.hub.publishMembers(told, liveEvent{Type: "changed", Topic: "talk", Path: "/api/convs/" + strconv.FormatInt(conv, 10)})
	s.hub.publishMembers(told, liveEvent{Type: "changed", Topic: "notices"})
	// The visitor's own status page (W34): the code opens on /avond, where
	// the page keeps it in this browser and shows it once to write down.
	http.Redirect(w, r, questionCode(code), http.StatusSeeOther)
}

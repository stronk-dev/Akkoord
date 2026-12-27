package server

import (
	"errors"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/stronk-dev/akkoord/internal/mail"
	"github.com/stronk-dev/akkoord/internal/store"
)

// Vraag deze muzikant (E59, DESIGN §6.6): the public musician page carries the
// same form as Vraag het de band (publicquestion.go), for an organiser who
// looks for a solo act or anyone with a question. It works without script:
// the signed, timed form token (its own clock, the band form's secret), a
// honeypot, askPerClient per client a day and the store's caps per musician
// and for the server. The question lands in the musician's Ik →
// Muzikantkaart with a notice in their bell; the visitor gets "Verstuurd" and
// nothing else. Kept 90 days, or until the musician removes it.
//
//	POST /muzikant/{slug}/vraag  {t, name, contact, period, body, website}
//	                             303 to /muzikant/{slug}?vraag=verstuurd#vraag; 400 or 429 the page again with the reason
//	GET    /api/me/muzikantkaart/vragen       the musician's questions
//	DELETE /api/me/muzikantkaart/vragen/{id}  Weghalen

func (s *server) musicianQuestionRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/me/muzikantkaart/vragen", s.auth(s.myMusicianQuestions))
	mux.Handle("DELETE /api/me/muzikantkaart/vragen/{id}", s.auth(s.removeMusicianQuestion))
}

func (s *server) postMusicianQuestion(w http.ResponseWriter, r *http.Request) {
	ctx, slug := r.Context(), r.PathValue("slug")
	owner, _, p, ok := s.publicMusician(ctx, slug)
	if !ok || !p.Ask {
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
		s.musicianPage(w, r, a, status)
	}
	done := "/muzikant/" + slug + "?vraag=verstuurd#vraag"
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
		again(http.StatusBadRequest, "pub.ask.contactMusician")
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
	if addr, err := mail.Address(a.Contact); err == nil && s.disposable(ctx, addr) {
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
	err := s.st.AddMusicianQuestion(ctx, owner, store.BandQuestion{Name: a.Name, Contact: a.Contact, Period: a.Period, Body: a.Body})
	if errors.Is(err, store.ErrQuestionsFull) {
		w.Header().Set("Retry-After", "3600")
		again(http.StatusTooManyRequests, "pub.ask.fullMusician")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	s.hub.publishAccount(owner, liveEvent{Type: "changed", Topic: "notices"})
	http.Redirect(w, r, done, http.StatusSeeOther)
}

func (s *server) myMusicianQuestions(w http.ResponseWriter, r *http.Request) {
	qs, err := s.st.MusicianQuestions(r.Context(), member(r).Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"questions": qs})
}

func (s *server) removeMusicianQuestion(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	acct := member(r).Account
	if err := s.st.DeleteMusicianQuestion(r.Context(), acct, id); err != nil {
		storeErr(w, err)
		return
	}
	s.hub.publishAccount(acct, liveEvent{Type: "changed", Topic: "notices"})
	w.WriteHeader(http.StatusNoContent)
}

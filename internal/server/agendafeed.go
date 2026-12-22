package server

// The personal agenda feed (Ik → Agenda → Abonneren): one secret .ics URL
// per account with the events of all its bands, each as the account's tier
// there allows (store.AccountFeedEvents), plus the scene events the person
// said they go to and the invalbeurten they accepted, with the fields
// Ik → Agenda shows. It is served on the band feed's
// own path, /cal/<token>.ics: a token is either a band's or an account's.
//
//	GET    /api/me/agenda/feed   {on, since}
//	POST   /api/me/agenda/feed   {path, url}: a new link; the old one stops
//	DELETE /api/me/agenda/feed   revoke
//
// Only the hash of the token is stored, so the URL is shown once; it is in
// no export, notice or log.

import (
	"errors"
	"net/http"
	"strconv"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func (s *server) agendaFeedState(w http.ResponseWriter, r *http.Request) {
	at, err := s.st.AccountFeedSince(r.Context(), member(r).Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"on": at != 0, "since": at})
}

func (s *server) createAgendaFeed(w http.ResponseWriter, r *http.Request) {
	tok, err := s.st.NewAccountFeed(r.Context(), member(r).Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	path := "/cal/" + tok + ".ics"
	scheme := "http"
	if secure(r) {
		scheme = "https"
	}
	writeJSON(w, http.StatusOK, map[string]string{"path": path, "url": scheme + "://" + r.Host + path})
}

func (s *server) deleteAgendaFeed(w http.ResponseWriter, r *http.Request) {
	if err := s.st.RevokeAccountFeed(r.Context(), member(r).Account); err != nil {
		serverErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// personalCalendar serves an account's personal feed, or 404.
func (s *server) personalCalendar(w http.ResponseWriter, r *http.Request, tok string) {
	acct, err := s.st.AccountFeed(r.Context(), tok)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	from := time.Now().AddDate(0, -6, 0).Format("2006-01-02")
	bands, err := s.st.AccountFeedEvents(r.Context(), acct, from, time.Now().AddDate(2, 0, 0).Format("2006-01-02"))
	if err != nil {
		serverErr(w, err)
		return
	}
	w.Header().Set("Content-Type", "text/calendar; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Disposition", `inline; filename="akkoord.ics"`)
	base := s.baseURL(r)
	w.Write([]byte(icsCalendar("Akkoord · mijn agenda", r.Host, bands, func(fb store.FeedBand, e store.Event) string {
		switch {
		case fb.UID == "inval": // an invalbeurt: Ik → Agenda lists it
			return base + "/ik/agenda"
		case fb.Label != "": // a scene event the person goes to
			return base + "/scene/" + strconv.FormatInt(e.ID, 10)
		case fb.Tier == store.TierAanhang: // aanhang reads the planner, not the date page
			return base + bandPath(fb.Slug, "/planner/"+e.Day[:min(7, len(e.Day))]+"?event="+strconv.FormatInt(e.ID, 10))
		}
		return base + bandPath(fb.Slug, "/afspraak/"+strconv.FormatInt(e.ID, 10))
	})))
}

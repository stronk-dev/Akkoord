package server

import (
	"bytes"
	"errors"
	"net/http"
	"slices"
	"time"

	"github.com/stronk-dev/akkoord/internal/samples"
	"github.com/stronk-dev/akkoord/internal/store"
)

// The tour (I20; UX §8 *Optional first visit*): the progress of a person through the
// chapters, kept in the account (store/tour.go), and the order of the
// chapters Voor jou for the tab's band (design §4.11). The chapters, their
// steps and the examples live in the client (web/src/app/tourbook.ts,
// tour/*.ts); the server never sees an example.
//
//	GET /api/me/tour   {chapters, resume, help_seen, for_you}
//	PUT /api/me/tour   {chapter, step, shown}   Later verder: paused at step (its index), shown as
//	                                    number shown on the card (one resume point)
//	                   {chapter, done}   Klaar or Nu echt
//	                   {help}            a place opened its explanation once
//	GET /api/tour/audio/{song}   the generated backing of Kortjakje or Oh Susanna
//	                   (internal/samples, public domain), which Meespelen and the take in
//	                   the music chapters play softly after the person's tap (F12)

func (s *server) tourRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/me/tour", s.auth(s.getTour))
	mux.Handle("PUT /api/me/tour", s.auth(s.putTour))
	mux.Handle("GET /api/tour/audio/{song}", s.auth(s.tourAudio))
}

// tourSounds: the tour's examples that may sound (design §10, question 2: only
// the public-domain songs, only after a tap). Name in the URL → sample key.
var tourSounds = map[string]string{"kortjakje": "2-kortjakje", "oh-susanna": "3-oh-susanna"}

// tourAudio serves one fixed, embedded file; nothing about the person or the
// band goes in or out, and the examples themselves never reach the server.
func (s *server) tourAudio(w http.ResponseWriter, r *http.Request) {
	key, ok := tourSounds[r.PathValue("song")]
	if !ok {
		http.NotFound(w, r)
		return
	}
	list, err := samples.Songs()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	for _, song := range list {
		if song.Key != key {
			continue
		}
		b, err := song.Track.Data()
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "audio/webm")
		http.ServeContent(w, r, "", time.Time{}, bytes.NewReader(b))
		return
	}
	http.NotFound(w, r)
}

// tourFacts: what decides Voor jou. Essentials: the person chose Alleen het
// hoognodige (the line on Vandaag, I20 F18).
type tourFacts struct {
	Tier       string
	Founder    bool
	Songs      int
	Admin      bool
	SecondWay  bool
	Essentials bool
}

// tourOrder is design §4.11: the chapters Voor jou in their order. The client
// shows the ones it has; Akkoord asks nothing up front.
func tourOrder(f tourFacts) []string {
	if f.Essentials {
		return []string{"hoognodige"}
	}
	var out []string
	switch f.Tier {
	case "invaller":
		return []string{"invallen"}
	case "aanhang":
		return []string{"aanhang"}
	case "coach":
		return []string{"coachen", "set", "opnemen"}
	case "lid":
		few := f.Songs < 5
		switch {
		case f.Founder && few:
			out = []string{"akkoord", "liedjes", "band", "plannen", "set", "opnemen"}
		case f.Founder:
			out = []string{"band", "plannen", "set", "opnemen", "liedblad", "overleg"}
		case few:
			out = []string{"akkoord", "kiezen", "liedjes", "plannen", "liedblad"}
		default:
			out = []string{"plannen", "set", "opnemen", "liedblad", "oefenen", "overleg"}
		}
		// Jij en je account at the bottom while the second way is missing.
		if !f.SecondWay {
			out = append(out, "account")
		}
		return out
	}
	if f.Admin {
		return []string{"server", "account"}
	}
	return []string{"zonder-band", "account"}
}

func (s *server) tourFacts(r *http.Request) tourFacts {
	ctx, m := r.Context(), member(r)
	f := tourFacts{Tier: "geen", Admin: s.st.IsAdmin(ctx, m.Account),
		SecondWay: s.st.SecondWay(ctx, m.Account, sessionToken(r), s.mail.use(ctx, "recovery")).OK}
	if m.Workspace.ID == 0 || !slices.Contains([]string{"lid", "invaller", "aanhang"}, m.Tier) {
		return f
	}
	f.Tier = m.Tier
	if b, err := s.st.Begin(ctx, m.Workspace.ID, m.ID, m.Account, time.Now().Format("2006-01-02")); err == nil {
		f.Founder, f.Songs = b.Founder, b.Songs
	}
	return f
}

func (s *server) writeTour(w http.ResponseWriter, r *http.Request) {
	t, err := s.st.Tour(r.Context(), member(r).Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, struct {
		store.TourState
		ForYou []string `json:"for_you"`
	}{t, tourOrder(s.tourFacts(r))})
}

func (s *server) getTour(w http.ResponseWriter, r *http.Request) { s.writeTour(w, r) }

func (s *server) putTour(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Chapter string `json:"chapter"`
		Step    *int   `json:"step"`
		Shown   int    `json:"shown"`
		Done    bool   `json:"done"`
		Help    string `json:"help"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	ctx, acct := r.Context(), member(r).Account
	var err error
	switch {
	case req.Help != "" && req.Chapter == "":
		err = s.st.HelpSeen(ctx, acct, req.Help)
	case req.Chapter != "" && req.Done && req.Step == nil:
		err = s.st.TourDone(ctx, acct, req.Chapter)
	case req.Chapter != "" && !req.Done && req.Step != nil:
		err = s.st.TourPause(ctx, acct, req.Chapter, *req.Step, req.Shown)
	default:
		err = store.ErrBadChoice
	}
	if errors.Is(err, store.ErrBadChoice) {
		writeErr(w, http.StatusBadRequest, "chapter with step or done, or help")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	s.writeTour(w, r)
}

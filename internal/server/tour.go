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
//	GET /api/me/tour   {chapters, resume, help_seen, for_you, host_event, line}
//	                   line: the line on top of Vandaag for this membership (F18)
//	                   ?place=scene: the list opened in Scene (no band: Een avond organiseren first)
//	PUT /api/me/tour   {chapter, step, shown}   Later verder: paused at step (its index), shown as
//	                                    number shown on the card (one resume point)
//	                   {chapter, done}   Klaar or Nu echt
//	                   {help}            a place opened its explanation once
//	                   {line: "hide"}    × on the line on Vandaag, for this membership (F18)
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
// hoognodige (the line on Vandaag, I20 F18): derived from the progress, the
// only chapter begun is Het hoognodige. Host: an evening of their own to come
// (F15). Scene: the list was opened in Scene by someone without a band.
type tourFacts struct {
	Tier       string
	Founder    bool
	Songs      int
	Admin      bool
	SecondWay  bool
	Essentials bool
	Host       bool
	Scene      bool
}

// tourOrder is design §4.11: the chapters Voor jou in their order. The client
// shows the ones it has; Akkoord asks nothing up front.
func tourOrder(f tourFacts) []string {
	if f.Essentials {
		return []string{"hoognodige"}
	}
	// A host finds Een avond organiseren on top, whatever else they are (§4, P5).
	host := func(list ...string) []string {
		if f.Host {
			return append([]string{"avond"}, list...)
		}
		return list
	}
	var out []string
	switch f.Tier {
	case "invaller":
		return host("invallen")
	case "aanhang":
		return host("aanhang")
	case "coach":
		return host("coachen", "set", "opnemen")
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
		return host(out...)
	}
	if f.Admin {
		return host("server", "account")
	}
	if f.Host || f.Scene {
		return []string{"avond", "zonder-band"}
	}
	return []string{"zonder-band", "account"}
}

// hostEvent: the account's next evening of its own (a personal night, not
// cancelled, today or later), 0 when none. Chapter 18 shows it instead of
// the example evening (real wins, design §6.5).
func (s *server) hostEvent(r *http.Request, acct int64) int64 {
	var id int64
	s.st.DB.QueryRowContext(r.Context(), `SELECT id FROM events WHERE owner_account = ? AND state != 'geschrapt' AND day >= ? ORDER BY day, id LIMIT 1`,
		acct, time.Now().Format("2006-01-02")).Scan(&id)
	return id
}

// essentials: Alleen het hoognodige, read from the progress (rule 7: derived,
// never a stored choice): Het hoognodige begun or done, and no other chapter.
func essentials(t store.TourState) bool {
	seen := false
	for _, c := range t.Chapters {
		if c.Chapter != "hoognodige" {
			return false
		}
		seen = true
	}
	return seen
}

func (s *server) tourFacts(r *http.Request, t store.TourState, hostEv int64) tourFacts {
	ctx, m := r.Context(), member(r)
	f := tourFacts{Tier: "geen", Admin: s.st.IsAdmin(ctx, m.Account),
		SecondWay:  s.st.SecondWay(ctx, m.Account, sessionToken(r), s.mail.use(ctx, "recovery")).OK,
		Essentials: essentials(t), Host: hostEv > 0, Scene: r.URL.Query().Get("place") == "scene"}
	if m.Workspace.ID == 0 || !slices.Contains([]string{"lid", "invaller", "aanhang"}, m.Tier) {
		return f
	}
	f.Tier = m.Tier
	// A coach is an invaller with the coach label (E97): their own order, not Invallen (§4 P6).
	if m.Coach && m.Tier == "invaller" {
		f.Tier = "coach"
		return f
	}
	if b, err := s.st.Begin(ctx, m.Workspace.ID, m.ID, m.Account, time.Now().Format("2006-01-02")); err == nil {
		f.Founder, f.Songs = b.Founder, b.Songs
	}
	return f
}

// tourLine is the line on top of Vandaag (I20 F18, design §5.1): whether it
// shows for this membership (not hidden; the client also hides it once the
// chapters Voor jou are done), whether the membership was there before the
// tour (it reads "Nieuw: …"), and the persona its sentence is for (§4).
type tourLine struct {
	Show     bool   `json:"show"`
	Existing bool   `json:"existing"`
	Persona  string `json:"persona"`
}

// lineMember: the membership the line belongs to; 0 for an account without a
// band (or only waiting or a former member there).
func lineMember(r *http.Request) int64 {
	m := member(r)
	if m.Workspace.ID == 0 || !slices.Contains([]string{"lid", "invaller", "aanhang"}, m.Tier) {
		return 0
	}
	return m.ID
}

// linePersona: whose sentence the line says (design §4, P1–P10).
func linePersona(f tourFacts) string {
	switch f.Tier {
	case "lid":
		switch {
		case f.Founder && f.Songs < 5:
			return "founder_empty"
		case f.Founder:
			return "founder"
		case f.Songs < 5:
			return "lid_few"
		}
		return "lid"
	case "invaller":
		return "invaller"
	case "coach":
		return "coach"
	case "aanhang":
		return "aanhang"
	}
	switch {
	case f.Admin:
		return "admin"
	case f.Host:
		return "host"
	}
	return "noband"
}

func (s *server) writeTour(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	t, err := s.st.Tour(r.Context(), m.Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	hostEv := s.hostEvent(r, m.Account)
	f := s.tourFacts(r, t, hostEv)
	l := s.st.TourLine(r.Context(), m.Account, lineMember(r))
	writeJSON(w, http.StatusOK, struct {
		store.TourState
		ForYou    []string `json:"for_you"`
		HostEvent int64    `json:"host_event,omitempty"`
		Line      tourLine `json:"line"`
	}{t, tourOrder(f), hostEv, tourLine{Show: !l.Hidden, Existing: l.Existing, Persona: linePersona(f)}})
}

func (s *server) getTour(w http.ResponseWriter, r *http.Request) { s.writeTour(w, r) }

func (s *server) putTour(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Chapter string `json:"chapter"`
		Step    *int   `json:"step"`
		Shown   int    `json:"shown"`
		Done    bool   `json:"done"`
		Help    string `json:"help"`
		Line    string `json:"line"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	ctx, acct := r.Context(), member(r).Account
	var err error
	switch {
	case req.Line != "":
		// × on the line on Vandaag (or an existing member's tour opened from it).
		if req.Line != "hide" || req.Chapter != "" || req.Help != "" {
			err = store.ErrBadChoice
		} else {
			err = s.st.HideTourLine(ctx, acct, lineMember(r))
		}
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
		writeErr(w, http.StatusBadRequest, "chapter with step or done, help, or line")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	s.writeTour(w, r)
}

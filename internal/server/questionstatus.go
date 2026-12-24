package server

import (
	"errors"
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Booking paths end somewhere (W34, DESIGN §6.6 and §10.14).
//
// Vraag het de band: the visitor who asked holds a private code (VRAAG-…,
// shown once on /avond, kept in that browser) that opens their question's
// status: the band's answer, the gig the band made of it and, once the band
// shared that gig's agreement, the card with their own line to confirm. A
// lid answers and makes the gig from the question's card in Algemeen.
//
//	POST /api/avond/vraag {code[, confirm, rev | delete]}     the visitor (no account)
//	POST /api/band/vragen/{id}/antwoord {answer}             a lid
//	POST /api/band/vragen/{id}/optreden {day[, start]}        a lid: a voorstel in the planner
//
// The mediated evening's status page: Nieuwe aanvraag starts from the last
// request under the code, and each band may put its stage plot and an
// aanspreekpunt for the day on the organiser's run sheet.
//
//	POST /api/avond/prefill {code}                           the last request's form, no date or wishes
//	POST /api/avond/plot {code, request, line}               a ticked stage plot, as HTML
//	POST /api/band/bemiddeling/{id}/organisator {plot, phone} a lid, its own line

func (s *server) questionRoutes(mux *http.ServeMux, limits *attempts) {
	mux.HandleFunc("POST /api/avond/vraag", limits.limit(s.questionStatus))
	mux.Handle("POST /api/band/vragen/{id}/antwoord", s.auth(s.answerQuestion))
	mux.Handle("POST /api/band/vragen/{id}/optreden", s.auth(s.questionGig))
	mux.HandleFunc("POST /api/avond/prefill", limits.limit(s.eveningPrefill))
	mux.HandleFunc("POST /api/avond/plot", limits.limit(s.eveningPlot))
	mux.Handle("POST /api/band/bemiddeling/{id}/organisator", s.auth(s.lineForOrganiser))
}

func (s *server) questionStatus(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Code    string `json:"code"`
		Confirm bool   `json:"confirm"`
		Rev     int64  `json:"rev"`
		Delete  bool   `json:"delete"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.Delete {
		ws, err := s.st.DeleteQuestionByCode(r.Context(), req.Code)
		if err != nil {
			storeErr(w, err)
			return
		}
		s.hub.publish(ws, liveEvent{Type: "changed", Topic: "talk"})
		w.WriteHeader(http.StatusNoContent)
		return
	}
	q, err := s.st.QuestionByCode(r.Context(), req.Code, req.Confirm, req.Rev)
	switch {
	case errors.Is(err, store.ErrStale):
		writeErr(w, http.StatusConflict, "stale revision")
		return
	case errors.Is(err, store.ErrEveningState):
		writeErr(w, http.StatusBadRequest, "invalid change")
		return
	case err != nil:
		storeErr(w, err)
		return
	}
	if req.Confirm {
		s.hub.publish(q.Workspace, liveEvent{Type: "changed", Topic: "planner"})
	}
	writeJSON(w, http.StatusOK, q)
}

func (s *server) answerQuestion(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Answer string `json:"answer"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	answer := strings.TrimSpace(req.Answer)
	if answer != "" {
		if answer, ok = cleanText(answer, 100000); !ok || utf8.RuneCountInString(answer) > store.BandQuestionAnswer {
			writeErr(w, http.StatusBadRequest, "answer too long")
			return
		}
	}
	m := member(r)
	q, err := s.st.AnswerBandQuestion(r.Context(), m, id, answer)
	if err != nil {
		storeErr(w, err)
		return
	}
	s.hub.publish(m.Workspace.ID, liveEvent{Type: "changed", Topic: "talk", Client: clientID(r)})
	writeJSON(w, http.StatusOK, q)
}

func (s *server) questionGig(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Day   string `json:"day"`
		Start string `json:"start"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if !validDay(req.Day) || req.Start != "" && !startRe.MatchString(req.Start) {
		writeErr(w, http.StatusBadRequest, "check the date and time")
		return
	}
	if !s.admitActivity(w, r, "gig") {
		return
	}
	defer s.admissions.Add(-1)
	m := member(r)
	e, err := s.st.QuestionGig(r.Context(), m, id, req.Day, req.Start)
	if err != nil {
		eventErr(w, err)
		return
	}
	s.pingLinkedBands(r)
	s.askDate(r, e)
	s.hub.publish(m.Workspace.ID, liveEvent{Type: "changed", Topic: "talk", Client: clientID(r)})
	writeJSON(w, http.StatusOK, e)
}

// eveningPrefill: Nieuwe aanvraag under a code starts from the newest
// request or programme under it: the place, kind, times, what is there,
// the budget and who you are. The date and the wishes are asked again.
func (s *server) eveningPrefill(w http.ResponseWriter, r *http.Request) {
	var req organiserKey
	if !readJSON(w, r, &req) {
		return
	}
	s.organiserMu.RLock()
	defer s.organiserMu.RUnlock()
	q, err := s.st.LastRequest(r.Context(), req.Code)
	if err != nil || q.Deleted != 0 {
		writeErr(w, http.StatusNotFound, "unknown code")
		return
	}
	present := q.Present
	if present == nil {
		present = []string{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"kind": q.Kind, "start": q.Start, "end": q.End, "has_place": q.HasPlace, "place": q.Place, "town": q.Town,
		"region": q.Region, "indoor": q.Indoor, "guests": q.Guests, "present": present, "style": q.Style, "bands": q.Bands, "for_fun": q.ForFun,
		"budget": q.Budget, "name": q.Name, "org": q.Org, "phone": q.Phone})
}

// eveningPlot: the stage plot of a band on the organiser's evening, only
// when that band ticked it for the organiser and its line still stands.
func (s *server) eveningPlot(w http.ResponseWriter, r *http.Request) {
	var req struct {
		organiserKey
		Line int64 `json:"line"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	s.organiserMu.RLock()
	defer s.organiserMu.RUnlock()
	id, _ := s.organiserRequest(w, r, req.organiserKey, true)
	if id == 0 {
		return
	}
	c, err := s.st.EveningCard(r.Context(), id)
	if err != nil {
		mediationErr(w, err)
		return
	}
	for _, l := range c.Lines {
		if l.ID != req.Line || l.Party != "band" || !l.Plot || l.Cancelled != 0 || l.Band == 0 {
			continue
		}
		ev := s.slotEvent(r, id, l.Band)
		sp, err := s.st.GigPlot(r.Context(), l.Band, ev)
		if err != nil {
			break
		}
		body, _, err := s.stageBody(r.Context(), l.Band, ev, sp)
		if err != nil || len(body.Items) == 0 && len(body.Inputs) == 0 && body.Note == "" {
			break
		}
		writeJSON(w, http.StatusOK, map[string]string{"html": `<style>` + progPlotCSS() + `</style><div class="plot">` + plotSection(s.publicText(w, r), body) + `</div>`})
		return
	}
	writeErr(w, http.StatusNotFound, "no stage plot")
}

// lineForOrganiser: a lid puts the band's stage plot and an aanspreekpunt
// for the day on the organiser's status page of a mediated evening.
func (s *server) lineForOrganiser(w http.ResponseWriter, r *http.Request) {
	id, ok := s.eveningCardFor(w, r)
	if !ok {
		return
	}
	var req struct {
		Plot  bool   `json:"plot"`
		Phone string `json:"phone"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	phone := cleanName(req.Phone, 30)
	if phone != "" && len(askDigit.FindAllString(phone, -1)) < 6 {
		writeErr(w, http.StatusBadRequest, "check the phone number")
		return
	}
	if err := s.st.SetLineForOrganiser(r.Context(), member(r), id, req.Plot, phone); err != nil {
		mediationErr(w, err)
		return
	}
	s.mediationChanged(r, s.cardBands(id)...)
	s.eveningCardOut(w, r, id)
}

// questionCode: where the visitor's code opens (avond.ts keeps it and drops
// it from the address); #verstuurd says it was just sent.
func questionCode(code string) string {
	return "/avond/" + code + "#verstuurd"
}


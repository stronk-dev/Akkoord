package server

import (
	"context"
	"errors"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/stronk-dev/akkoord/internal/mail"
	"github.com/stronk-dev/akkoord/internal/store"
)

// The mediated evening (store/mediation.go has the model and the access
// rules). Three audiences, three sets of routes:
//
// The organiser (no account): the public form /avond with the same
// anti-bot measures as Band aanvragen (proof of work, honeypot, minimum
// time, 3 per client a day; store: 30 a day and 200 open server-wide). A
// private code opens the group and its status pages; the code routes
// go through the public limiter.
//
//	GET  /api/avond/form                    {bits, challenge, min_seconds, kinds, present, regions}
//	POST /api/avond  {challenge, nonce, website, …the request}   201 {code}
//	POST /api/avond/status  {code, request?}          the organiser's view: state, proposal, card
//	POST /api/avond/answer  {code, request, answer, note}   goed | anders | niet
//	POST /api/avond/confirm {code, request, line, rev}       the organiser's own line
//	POST /api/avond/delete  {code, request}          delete the request and its contact details (U39)
//
// The mediator (an account with the Bemiddelaar role; everyone else a 404):
//
//	GET  /api/bemiddeling                   the queue
//	GET  /api/bemiddeling/{id}              request, fitting free bands, asks, card
//	POST /api/bemiddeling/{id}/gebeld {note}        spoken to by phone: only then Vragen
//	POST /api/bemiddeling/{id}/afwijzen {note}      the organiser sees the reason
//	POST /api/bemiddeling/{id}/vragen {bands}       the calm request (429 over the limits)
//	POST /api/bemiddeling/{id}/voorstel {bands, production, note}
//	POST /api/bemiddeling/{id}/bands {band, …}      add a band (backfill) to the card
//	PUT  /api/bemiddeling/{id}/lines/{line} {rev, …} change a line (409 on a stale rev)
//	POST /api/bemiddeling/{id}/lines/{line}/confirm {rev}   a production line
//	POST /api/bemiddeling/{id}/reserve              Nog steeds vrij? to the reservelijst
//	POST /api/bemiddeling/{id}/afzeggen             cancel after a call with the organiser
//
// A band (lid; an invaller may read):
//
//	GET  /api/band/boekbaar, PUT /api/band/boekbaar   the setting (lid)
//	GET  /api/band/bemiddeling                        the band's requests
//	POST /api/band/bemiddeling/{id} {answer, note}    interesse | nietnu
//	GET  /api/band/bemiddeling/{id}/card              the card (a band with a line)
//	POST /api/band/bemiddeling/{id}/confirm {line, rev}   its own line
//	POST /api/band/bemiddeling/{id}/afzeggen {reason}     its line, late
//	GET  /api/pot/gage, POST /api/pot/gage/{id} {accept}  the gage proposal in Pot
//

func (s *server) mediationRoutes(mux *http.ServeMux, limits *attempts) {
	mux.HandleFunc("GET /bemiddeling", s.mediatorPage)
	mux.HandleFunc("GET /b/{slug}/bemiddeling", s.mediatorPage)
	mux.HandleFunc("POST /api/avond/direct", limits.limit(s.directOrganiser))
	mux.Handle("GET /api/planner/events/{id}/agreements", s.auth(s.directAgreement))
	mux.Handle("POST /api/planner/events/{id}/agreements", s.auth(s.directAgreement))
	mux.Handle("GET /api/planner/events/{id}/organiser-set", s.auth(s.organiserSet))
	mux.HandleFunc("POST /api/avond/offer", limits.limit(s.offerEvenings))
	mux.HandleFunc("POST /api/avond/accept", limits.limit(s.acceptEvenings))
	mux.HandleFunc("POST /api/avond/news", limits.limit(s.organiserNews))
	mux.HandleFunc("POST /api/avond/mail", limits.limit(s.organiserSubscribe))
	mux.HandleFunc("GET /m/avond/{token}", s.organiserVerify)
	mux.HandleFunc("POST /m/avond/{token}", s.organiserVerify)
	mux.HandleFunc("GET /m/avond-stop/{token}", s.organiserStop)
	mux.HandleFunc("POST /m/avond-stop/{token}", s.organiserStop)
	mux.HandleFunc("GET /api/avond/form", s.eveningForm)
	mux.HandleFunc("POST /api/avond", s.postEvening)
	mux.HandleFunc("POST /api/avond/status", limits.limit(s.eveningStatus))
	mux.HandleFunc("POST /api/avond/answer", limits.limit(s.eveningAnswer))
	mux.HandleFunc("POST /api/avond/confirm", limits.limit(s.eveningConfirm))
	mux.HandleFunc("POST /api/avond/delete", limits.limit(s.eveningDelete))
	s.programmeRoutes(mux, limits) // a committee's programme (programme.go)

	for p, h := range map[string]http.HandlerFunc{
		"GET /api/bemiddeling":                            s.medQueue,
		"GET /api/bemiddeling/{id}":                       s.medEvening,
		"POST /api/bemiddeling/{id}/gebeld":               s.medCalled,
		"POST /api/bemiddeling/{id}/afwijzen":             s.medReject,
		"POST /api/bemiddeling/{id}/vragen":               s.medAsk,
		"POST /api/bemiddeling/{id}/voorstel":             s.medPropose,
		"POST /api/bemiddeling/{id}/bands":                s.medAddBand,
		"PUT /api/bemiddeling/{id}/lines/{line}":          s.medLine,
		"POST /api/bemiddeling/{id}/lines/{line}/confirm": s.medConfirm,
		"POST /api/bemiddeling/{id}/reserve":              s.medReserve,
		"POST /api/bemiddeling/{id}/afzeggen":             s.medCancel,
	} {
		mux.Handle(p, s.mediatorOnly(h))
	}

	mux.Handle("GET /api/band/boekbaar", s.auth(s.getBoekbaar))
	mux.Handle("PUT /api/band/boekbaar", s.auth(s.putBoekbaar))
	mux.Handle("GET /api/band/bemiddeling", s.auth(s.bandEvenings))
	mux.Handle("POST /api/band/bemiddeling/{id}", s.auth(s.bandAnswer))
	mux.Handle("GET /api/band/bemiddeling/{id}/card", s.auth(s.bandEveningCard))
	mux.Handle("POST /api/band/bemiddeling/{id}/confirm", s.auth(s.bandConfirm))
	mux.Handle("POST /api/band/bemiddeling/{id}/afzeggen", s.auth(s.bandCancel))
	mux.Handle("GET /api/pot/gage", s.auth(s.gageProposals))
	mux.Handle("POST /api/pot/gage/{id}", s.auth(s.decideGage))
}

// mediatorRoutes: personal routes (the role belongs to the account, not to
// a band tier); the handler checks the role.
var mediatorRoutes = []string{
	"GET /api/bemiddeling", "GET /api/bemiddeling/{id}", "POST /api/bemiddeling/{id}/gebeld", "POST /api/bemiddeling/{id}/afwijzen",
	"POST /api/bemiddeling/{id}/vragen", "POST /api/bemiddeling/{id}/voorstel", "POST /api/bemiddeling/{id}/bands",
	"PUT /api/bemiddeling/{id}/lines/{line}", "POST /api/bemiddeling/{id}/lines/{line}/confirm", "POST /api/bemiddeling/{id}/reserve",
	"POST /api/bemiddeling/{id}/afzeggen",
}

// mediationChanged: open Bemiddeling pages, the asked bands' pages.
func (s *server) mediationChanged(r *http.Request, bands ...int64) {
	for _, b := range bands {
		s.hub.publish(b, liveEvent{Type: "changed", Topic: "bemiddeling", Client: clientID(r)})
		s.hub.publish(b, liveEvent{Type: "changed", Topic: "planner", Client: clientID(r)})
	}
}

func (s *server) cardBands(id int64) []int64 {
	c, err := s.st.EveningCard(contextBG(), id)
	if err != nil {
		return nil
	}
	var out []int64
	for _, l := range c.Lines {
		if l.Band != 0 {
			out = append(out, l.Band)
		}
	}
	return out
}

func mediationErr(w http.ResponseWriter, err error) {
	msg := map[error][3]any{
		store.ErrAskLimit:     {http.StatusTooManyRequests, "ask_limit", "Voor deze aanvraag zijn al 8 bands gevraagd."},
		store.ErrBandWeek:     {http.StatusTooManyRequests, "band_week", "Deze band is deze week al 3 keer gevraagd."},
		store.ErrNotCalled:    {http.StatusConflict, "not_called", "Bel de organisator eerst en vink Gebeld aan."},
		store.ErrNotCandidate: {http.StatusConflict, "not_candidate", "Die band past niet (meer) of is niet vrij."},
		store.ErrEveningState: {http.StatusConflict, "state", "Dat kan nu niet meer."},
		store.ErrDecided:      {http.StatusConflict, "decided", "Dit voorstel is al beantwoord."},
		store.ErrQueueFull:    {http.StatusTooManyRequests, "busy", "Er liggen nu te veel aanvragen. Probeer het later opnieuw."},
		store.ErrNoMediator:   {http.StatusConflict, "no_mediator", "Op deze server neemt niemand aanvragen aan. Vraag een band of muzikant zelf."},
	}
	for e, m := range msg {
		if errors.Is(err, e) {
			writeJSON(w, m[0].(int), map[string]any{"error": e.Error(), "code": m[1], "message": m[2]})
			return
		}
	}
	switch {
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not found")
	case errors.Is(err, store.ErrForbidden):
		writeErr(w, http.StatusForbidden, "not your line")
	case errors.Is(err, store.ErrBadChoice):
		writeErr(w, http.StatusBadRequest, "not possible here")
	default:
		serverErr(w, err)
	}
}

// ---------- the organiser ----------

func (s *server) eveningForm(w http.ResponseWriter, r *http.Request) {
	// A committee's programme needs no mediator (J16, S39): the proof of
	// work and the form's lists are always served.
	n := s.st.PowBits(r.Context())
	out := map[string]any{"mediator": true, "programme": true, "bits": n, "challenge": s.challenge(n), "min_seconds": int(powMinAge.Seconds()),
		"mail": s.mail.use(r.Context(), "organisers"), "kinds": store.EveningKinds, "present": store.EveningPresent, "regions": regionList(),
		"slots_max": store.ProgrammeSlotsMax}
	if !s.st.HasMediator(r.Context()) {
		// Nobody would read a request (E59): the same door leads to the
		// bands and musicians who take questions on their public page.
		out["mediator"], out["bands"], out["musicians"] = false, s.askBands(r.Context()), s.askMusicians(r.Context())
	}
	writeJSON(w, http.StatusOK, out)
}

var (
	hhmm    = regexp.MustCompile(`^([01]\d|2[0-3]):[0-5]\d$`)
	phoneRE = regexp.MustCompile(`^\+?[0-9 ()-]{8,20}$`)
)

func (s *server) postEvening(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Code      string   `json:"code"`
		Email     string   `json:"email"`
		Consent   bool     `json:"consent"`
		Challenge string   `json:"challenge"`
		Nonce     string   `json:"nonce"`
		Website   string   `json:"website"` // the honeypot
		Kind      string   `json:"kind"`
		Day       string   `json:"day"`
		Start     string   `json:"start"`
		End       string   `json:"end"`
		Recurring bool     `json:"recurring"`
		HasPlace  bool     `json:"has_place"`
		Place     string   `json:"place"`
		Town      string   `json:"town"`
		Region    string   `json:"region"`
		Indoor    bool     `json:"indoor"`
		Guests    int      `json:"guests"`
		Present   []string `json:"present"`
		Style     string   `json:"style"`
		Bands     int      `json:"bands"`
		Budget    int64    `json:"budget"` // cents
		ForFun    bool     `json:"for_fun"`
		Wishes    string   `json:"wishes"`
		Name      string   `json:"name"`
		Org       string   `json:"org"`
		Phone     string   `json:"phone"`
		Adult     bool     `json:"adult"`
		Via       string   `json:"via"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
	if !readJSON(w, r, &req) {
		return
	}
	if !s.st.HasMediator(r.Context()) { // nobody would read it (E59); SubmitEvening refuses as well
		mediationErr(w, store.ErrNoMediator)
		return
	}
	if err := s.checkWork(req.Challenge, req.Nonce); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": err.Error(), "too_fast": errors.Is(err, errTooFast), "pow": true})
		return
	}
	ip, ok := s.admitRequest(w, r, &s.eveGuard, req.Challenge)
	if !ok {
		return
	}
	if req.Website != "" { // a bot filled the hidden field: looks fine, stores nothing
		writeJSON(w, http.StatusCreated, map[string]string{"code": store.GroupRequestCode(store.RequestCode())})
		return
	}
	bad := func(field, msg string) {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": msg, "field": field})
	}
	q := store.EveningRequest{Kind: req.Kind, Day: req.Day, Start: req.Start, End: req.End, Recurring: req.Recurring, HasPlace: req.HasPlace,
		Place: cleanName(req.Place, 80), Town: cleanName(req.Town, 60), Region: regionKey(req.Region), Indoor: req.Indoor, Guests: req.Guests,
		Style: cleanName(req.Style, 80), Bands: req.Bands, Budget: req.Budget, ForFun: req.ForFun, Name: cleanName(req.Name, 60), Org: cleanName(req.Org, 80),
		Phone: cleanName(req.Phone, 30), Via: cleanName(req.Via, 40), Client: coarse(ip), Present: []string{}}
	switch {
	case !store.ValidEveningKind(q.Kind):
		bad("kind", "kind")
		return
	case !validDay(q.Day) || q.Day < s.now().Format("2006-01-02"):
		bad("day", "day")
		return
	case !hhmm.MatchString(q.Start) || !hhmm.MatchString(q.End):
		bad("start", "times")
		return
	case q.Town == "" || q.Region == "":
		bad("town", "town and region")
		return
	case q.Name == "" || !phoneRE.MatchString(q.Phone):
		bad("phone", "name and phone")
		return
	case !req.Adult:
		bad("adult", "18+")
		return
	case q.Guests < 0 || q.Guests > 100000 || q.Bands < 1 || q.Bands > 6 || q.Budget < 0 || q.Budget > 10_000_000:
		bad("bands", "numbers")
		return
	}
	for _, p := range req.Present {
		if store.ValidPresent(p) && !strings.Contains(strings.Join(q.Present, ","), p) {
			q.Present = append(q.Present, p)
		}
	}
	if q.ForFun {
		q.Budget = 0
	}
	wishes, _ := cleanText(req.Wishes, 2000)
	var lines []string
	for _, l := range strings.Split(wishes, "\n") {
		if l = cleanName(l, 120); l != "" && len(lines) < 10 {
			lines = append(lines, l)
		}
	}
	q.Wishes = strings.Join(lines, "\n")
	var address string
	if req.Consent {
		var err error
		if address, err = mail.Address(req.Email); err != nil || !s.mail.use(r.Context(), "organisers") {
			bad("email", "email")
			return
		}
		if s.disposable(r.Context(), address) { // Afweer (abuse.go): said openly
			writeJSON(w, http.StatusBadRequest, map[string]any{"error": "disposable address", "field": "email", "refused": "disposable"})
			return
		}
	}
	s.organiserMu.RLock()
	defer s.organiserMu.RUnlock()
	code, id, err := s.st.SubmitEvening(r.Context(), q, req.Code)
	if err != nil {
		mediationErr(w, err)
		return
	}
	pending := address != "" && s.startOrganiserMail(r, id, address)
	s.st.NotifyMediators(r.Context(), id, "nieuw", "") // every mediator's bell (and push, mail per their opt-ins)
	s.mediatorsChanged()
	writeJSON(w, http.StatusCreated, map[string]any{"code": store.GroupRequestCode(code), "request": id, "pending": pending})
}

// askBands: bands an organiser can ask directly (Vraag het de band on a
// visible public page), Boekbaar bands first (E59).
func (s *server) askBands(ctx context.Context) []store.AskTarget {
	out := []store.AskTarget{}
	if s.publicOff {
		return out
	}
	list, _ := s.st.AskableBands(ctx)
	for _, a := range list {
		if _, _, ok := s.visiblePublicBand(ctx, a.Slug); ok {
			out = append(out, a)
		}
	}
	return out
}

// askMusicians: musicians an organiser can ask directly (Vraag deze
// muzikant on a visible public page).
func (s *server) askMusicians(ctx context.Context) []store.AskTarget {
	out := []store.AskTarget{}
	if s.publicOff {
		return out
	}
	list, _ := s.st.AskableMusicians(ctx)
	for _, a := range list {
		if _, _, _, ok := s.publicMusician(ctx, a.Slug); ok {
			out = append(out, a)
		}
	}
	return out
}

// mediatorsChanged: the mediators' open Bemiddeling pages refresh.
func (s *server) mediatorsChanged() {
	for _, a := range s.st.Mediators(contextBG()) {
		s.hub.publishAccount(a, liveEvent{Type: "changed", Topic: "bemiddeling"})
	}
}

// organiserView is all an organiser sees: no member names, asked bands,
// planners, setlists or other organisers.
type organiserView struct {
	Mode         string                   `json:"mode,omitempty"` // programma: the page opens the committee's programme (S39)
	Request      int64                    `json:"request,omitempty"`
	Requests     []store.OrganiserRequest `json:"requests,omitempty"`
	Mail         bool                     `json:"mail,omitempty"`
	Subscription string                   `json:"subscription,omitempty"`
	State        string                   `json:"state"`
	Kind         string                   `json:"kind"`
	Day          string                   `json:"day"`
	Start        string                   `json:"start"`
	End          string                   `json:"end"`
	Town         string                   `json:"town"`
	Place        string                   `json:"place"`
	Mediator     string                   `json:"mediator,omitempty"`
	Note         string                   `json:"note,omitempty"` // the reason, when afgewezen
	Answer       string                   `json:"answer,omitempty"`
	Card         *store.EveningCard       `json:"card,omitempty"`
}

type organiserKey struct {
	Code    string `json:"code"`
	Request int64  `json:"request"`
}

// Check the requested id against the code, including for mutations. Old
// single-request clients must never act on an implicit sibling.
func (s *server) organiserRequest(w http.ResponseWriter, r *http.Request, k organiserKey, read bool) (int64, []store.OrganiserRequest) {
	list, err := s.st.OrganiserRequests(r.Context(), k.Code)
	if err == nil {
		if k.Request == 0 && (read || len(list) == 1) {
			return list[0].ID, list
		}
		for _, q := range list {
			if q.ID == k.Request {
				return q.ID, list
			}
		}
	}
	writeErr(w, 404, "unknown code")
	return 0, nil
}

func (s *server) organiserOut(w http.ResponseWriter, r *http.Request, id int64, list []store.OrganiserRequest) {
	v, err := s.st.Evening(r.Context(), id)
	if err != nil {
		mediationErr(w, err)
		return
	}
	q := v.Request
	out := organiserView{State: q.State, Kind: q.Kind, Day: q.Day, Start: q.Start, End: q.End, Town: q.Town, Place: q.Place, Answer: q.Answer}
	if s.st.IsProgramme(r.Context(), id) {
		out.Mode = "programma"
	}
	if list != nil {
		out.Request, out.Requests = id, list
		out.Mail = s.mail.use(r.Context(), "organisers")
		_, out.Subscription = s.st.OrganiserContact(r.Context(), id)
	}
	if q.Called != 0 {
		out.Mediator = q.Mediator
	}
	if q.State == "afgewezen" {
		out.Note = s.st.EveningDecision(r.Context(), id)
	}
	if v.EveningCard != nil {
		c := *v.EveningCard
		lines := make([]store.CardLine, 0, len(c.Lines))
		for _, l := range c.Lines {
			l.CancelReason = "" // the mediator's
			l.ConfirmedBy = ""  // member names stay in the band
			lines = append(lines, l)
		}
		c.Lines = lines
		out.Card = &c
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *server) eveningStatus(w http.ResponseWriter, r *http.Request) {
	var req struct {
		organiserKey
	}
	if !readJSON(w, r, &req) {
		return
	}
	s.organiserMu.RLock()
	defer s.organiserMu.RUnlock()
	if id, list := s.organiserRequest(w, r, req.organiserKey, true); id != 0 {
		s.organiserOut(w, r, id, list)
	}
}

func (s *server) eveningAnswer(w http.ResponseWriter, r *http.Request) {
	var req struct {
		organiserKey
		Answer string `json:"answer"`
		Note   string `json:"note"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	s.organiserMu.RLock()
	defer s.organiserMu.RUnlock()
	id, list := s.organiserRequest(w, r, req.organiserKey, false)
	if id == 0 {
		return
	}
	note, _ := cleanText(req.Note, 1000)
	if err := s.st.OrganiserAnswer(r.Context(), id, req.Answer, note); err != nil {
		mediationErr(w, err)
		return
	}
	if req.Answer == "niet" { // the organiser called the evening off: the mediator hears it
		s.st.NotifyMediators(r.Context(), id, "ingetrokken", "")
	}
	s.mediatorsChanged()
	s.mediationChanged(r, s.cardBands(id)...)
	s.notifyOrganiser(r, id, false)
	s.organiserOut(w, r, id, list)
}

func (s *server) eveningConfirm(w http.ResponseWriter, r *http.Request) {
	var req struct {
		organiserKey
		Line int64 `json:"line"`
		Rev  int64 `json:"rev"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	s.organiserMu.RLock()
	defer s.organiserMu.RUnlock()
	id, list := s.organiserRequest(w, r, req.organiserKey, false)
	if id == 0 {
		return
	}
	if _, err := s.st.ConfirmLine(r.Context(), store.CardParty{Organiser: true}, id, req.Line, req.Rev); err != nil {
		if errors.Is(err, store.ErrStale) {
			writeJSON(w, http.StatusConflict, map[string]any{"error": "stale revision", "stale": true})
			return
		}
		mediationErr(w, err)
		return
	}
	s.mediatorsChanged()
	s.mediationChanged(r, s.cardBands(id)...)
	s.notifyOrganiser(r, id, false)
	s.organiserOut(w, r, id, list)
}

// eveningDelete: the organiser deletes their own request (U39). An evening
// still ahead is cancelled; the organiser's details are erased and the code
// stops working. The bands that answered see "Verwijderd door de
// organisator"; the mediator sees the request without the details.
func (s *server) eveningDelete(w http.ResponseWriter, r *http.Request) {
	var req struct {
		organiserKey
	}
	if !readJSON(w, r, &req) {
		return
	}
	s.organiserMu.RLock()
	defer s.organiserMu.RUnlock()
	id, _ := s.organiserRequest(w, r, req.organiserKey, false)
	if id == 0 {
		return
	}
	ahead := s.st.EveningAhead(r.Context(), id)
	bands, err := s.st.DeleteEveningRequest(r.Context(), id)
	if err != nil {
		mediationErr(w, err)
		return
	}
	if ahead { // deleting an evening still ahead calls it off
		s.st.NotifyMediators(r.Context(), id, "ingetrokken", "")
	}
	s.mediatorsChanged()
	s.mediationChanged(r, bands...)
	writeJSON(w, http.StatusOK, map[string]string{"state": "verwijderd"})
}

// ---------- the mediator ----------

// mediatorOnly: a 404 for anyone without the role (before sign-in checks
// too, like Beheer), then the usual auth.
func (s *server) mediatorOnly(h http.HandlerFunc) http.Handler {
	inner := s.auth(func(w http.ResponseWriter, r *http.Request) {
		if !s.st.IsMediator(r.Context(), member(r).Account) {
			http.NotFound(w, r)
			return
		}
		h(w, r)
	})
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		c, err := r.Cookie(sessionCookie)
		if err != nil || c.Value == "" {
			http.NotFound(w, r)
			return
		}
		m, err := s.st.SessionMember(r.Context(), c.Value)
		// A mediator in no band (W27) passes too: auth lets the role's routes through (tiers.go bandlessGate).
		if (err != nil && !errors.Is(err, store.ErrNoMembership)) || !s.st.IsMediator(r.Context(), m.Account) {
			http.NotFound(w, r)
			return
		}
		inner.ServeHTTP(w, r)
	})
}

// mediatorPage serves the app at /bemiddeling for mediators; a 404 otherwise.
func (s *server) mediatorPage(w http.ResponseWriter, r *http.Request) {
	c, err := r.Cookie(sessionCookie)
	if err != nil || c.Value == "" {
		http.NotFound(w, r)
		return
	}
	m, err := s.st.SessionMember(r.Context(), c.Value)
	if (err != nil && !errors.Is(err, store.ErrNoMembership)) || !s.st.IsMediator(r.Context(), m.Account) {
		http.NotFound(w, r)
		return
	}
	s.page(s.app)(w, r)
}

func (s *server) mediator(r *http.Request) store.Actor {
	m := member(r)
	return store.Actor{Account: m.Account, Name: m.DisplayName}
}

func (s *server) medQueue(w http.ResponseWriter, r *http.Request) {
	q, err := s.st.EveningQueue(r.Context())
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"requests": q, "kinds": store.EveningKinds, "present": store.EveningPresent, "regions": regionList()})
}

func (s *server) medEvening(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	v, err := s.st.Evening(r.Context(), id)
	if err != nil {
		mediationErr(w, err)
		return
	}
	v.CallOrganiser = v.CallOrganiser || !s.mail.use(r.Context(), "organisers")
	writeJSON(w, http.StatusOK, v)
}

func (s *server) medDone(w http.ResponseWriter, r *http.Request, id int64, bands ...int64) {
	s.mediatorsChanged()
	s.mediationChanged(r, append(bands, s.cardBands(id)...)...)
	s.notifyOrganiser(r, id, r.Method == "PUT" || strings.HasSuffix(r.URL.Path, "/bands"))
	s.medEvening(w, r)
}

func (s *server) medCalled(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Note string `json:"note"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	note, _ := cleanText(req.Note, 600)
	if err := s.st.MarkCalled(r.Context(), s.mediator(r), id, note); err != nil {
		mediationErr(w, err)
		return
	}
	s.medDone(w, r, id)
}

func (s *server) medReject(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Note string `json:"note"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	note, ok := cleanText(req.Note, 600)
	if !ok {
		writeErr(w, http.StatusBadRequest, "a reason is required")
		return
	}
	if err := s.st.RejectEvening(r.Context(), s.mediator(r), id, note); err != nil {
		mediationErr(w, err)
		return
	}
	s.medDone(w, r, id)
}

func (s *server) medAsk(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Bands []int64 `json:"bands"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if len(req.Bands) == 0 {
		writeErr(w, http.StatusBadRequest, "bands required")
		return
	}
	if err := s.st.AskBands(r.Context(), s.mediator(r), id, req.Bands); err != nil {
		if errors.Is(err, store.ErrAskLimit) || errors.Is(err, store.ErrBandWeek) {
			w.Header().Set("Retry-After", "86400")
		}
		mediationErr(w, err)
		return
	}
	s.st.NotifyAsked(r.Context(), id, req.Bands) // the lids' bells
	s.medDone(w, r, id, req.Bands...)
}

func cleanProposalBand(b store.ProposalBand) (store.ProposalBand, bool) {
	b.FeeNote, b.Included = cleanName(b.FeeNote, 80), cleanName(b.Included, 200)
	ok := (b.SetStart == "" || hhmm.MatchString(b.SetStart)) && (b.SetEnd == "" || hhmm.MatchString(b.SetEnd)) && b.Fee >= 0 && b.Fee <= 10_000_000
	return b, ok
}

func (s *server) medPropose(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var p store.Proposal
	if !readJSON(w, r, &p) {
		return
	}
	if len(p.Bands) == 0 || len(p.Bands) > 6 || len(p.Production) > 8 {
		writeErr(w, http.StatusBadRequest, "1 to 6 bands, at most 8 production lines")
		return
	}
	for i := range p.Bands {
		if p.Bands[i], ok = cleanProposalBand(p.Bands[i]); !ok {
			writeErr(w, http.StatusBadRequest, "bad band line")
			return
		}
	}
	for i := range p.Production {
		x := &p.Production[i]
		x.Label, x.Included = cleanName(x.Label, 80), cleanName(x.Included, 200)
		if x.Fee < 0 || x.Fee > 10_000_000 {
			writeErr(w, http.StatusBadRequest, "bad production line")
			return
		}
	}
	p.Note, _ = cleanText(p.Note, 1000)
	if _, err := s.st.SendProposal(r.Context(), s.mediator(r), id, p); err != nil {
		mediationErr(w, err)
		return
	}
	var asked []int64
	if v, err := s.st.Evening(r.Context(), id); err == nil {
		for _, a := range v.Asks {
			asked = append(asked, a.Band)
		}
	}
	s.medDone(w, r, id, asked...)
}

func (s *server) medAddBand(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var b store.ProposalBand
	if !readJSON(w, r, &b) {
		return
	}
	if b, ok = cleanProposalBand(b); !ok {
		writeErr(w, http.StatusBadRequest, "bad band line")
		return
	}
	if _, err := s.st.AddBandLine(r.Context(), id, b); err != nil {
		mediationErr(w, err)
		return
	}
	s.medDone(w, r, id, b.Band)
}

func lineParams(w http.ResponseWriter, r *http.Request) (int64, int64, bool) {
	id, ok := pathID(w, r)
	if !ok {
		return 0, 0, false
	}
	r.SetPathValue("id", r.PathValue("line"))
	line, ok := pathID(w, r)
	r.SetPathValue("id", strconv.FormatInt(id, 10))
	return id, line, ok
}

func (s *server) medLine(w http.ResponseWriter, r *http.Request) {
	id, line, ok := lineParams(w, r)
	if !ok {
		return
	}
	var req struct {
		Rev int64 `json:"rev"`
		store.LineEdit
	}
	if !readJSON(w, r, &req) {
		return
	}
	for _, p := range []**string{&req.Label, &req.FeeNote, &req.VAT, &req.Included, &req.FeeForm, &req.PayStatus} {
		if *p != nil {
			v := cleanName(**p, 200)
			*p = &v
		}
	}
	for _, p := range []*string{req.SetStart, req.SetEnd} {
		if p != nil && *p != "" && !hhmm.MatchString(*p) {
			writeErr(w, http.StatusBadRequest, "times are HH:MM")
			return
		}
	}
	c, notified, err := s.st.UpdateLine(r.Context(), id, line, req.Rev, req.LineEdit)
	if errors.Is(err, store.ErrStale) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "stale revision", "stale": true, "current": c})
		return
	}
	if err != nil {
		mediationErr(w, err)
		return
	}
	s.pingNotices(r, notified)
	s.medDone(w, r, id)
}

func (s *server) medConfirm(w http.ResponseWriter, r *http.Request) {
	id, line, ok := lineParams(w, r)
	if !ok {
		return
	}
	var req struct {
		Rev int64 `json:"rev"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	_, err := s.st.ConfirmLine(r.Context(), store.CardParty{Mediator: member(r).DisplayName}, id, line, req.Rev)
	if errors.Is(err, store.ErrStale) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "stale revision", "stale": true})
		return
	}
	if err != nil {
		mediationErr(w, err)
		return
	}
	s.medDone(w, r, id)
}

func (s *server) medReserve(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	if _, err := s.st.AskReserve(r.Context(), id); err != nil {
		mediationErr(w, err)
		return
	}
	var bands, again []int64
	if v, err := s.st.Evening(r.Context(), id); err == nil {
		for _, a := range v.Asks {
			bands = append(bands, a.Band)
			if a.Again {
				again = append(again, a.Band)
			}
		}
	}
	s.st.NotifyAsked(r.Context(), id, again) // Nog steeds vrij?: the reserve bands' lids
	s.medDone(w, r, id, bands...)
}

func (s *server) medCancel(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	bands := s.cardBands(id)
	if err := s.st.CancelEvening(r.Context(), id, "bemiddelaar"); err != nil {
		mediationErr(w, err)
		return
	}
	s.medDone(w, r, id, bands...)
}

// ---------- the band ----------

func (s *server) getBoekbaar(w http.ResponseWriter, r *http.Request) {
	ctx, m := r.Context(), member(r)
	if !store.Full(m.Tier) {
		writeErr(w, http.StatusForbidden, "lid or invaller")
		return
	}
	ms, _ := s.st.Members(ctx, m.Workspace.ID)
	contacts := []map[string]any{}
	for _, x := range ms {
		if store.Full(x.Tier) {
			contacts = append(contacts, map[string]any{"id": x.ID, "name": x.DisplayName})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"boekbaar": s.st.BoekbaarOf(ctx, m.Workspace.ID), "kinds": store.EveningKinds, "regions": regionList(),
		"contacts": contacts, "may": tierMay(m.Tier, ruleBeheer)})
}

func (s *server) putBoekbaar(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	if !tierMay(m.Tier, ruleBeheer) {
		writeErr(w, http.StatusForbidden, "lid only")
		return
	}
	var b store.Boekbaar
	if !readJSON(w, r, &b) {
		return
	}
	b.Region = regionKey(b.Region)
	b.SetLength, b.ContactPhone = cleanName(b.SetLength, 40), cleanName(b.ContactPhone, 30)
	if b.MinFee < 0 || b.MinFee > 1_000_000 || b.OwnPA < 0 || b.OwnPA > 100000 || len(b.Kinds) > 10 {
		writeErr(w, http.StatusBadRequest, "bad numbers")
		return
	}
	if b.On && (b.Region == "" || len(b.Kinds) == 0) {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "region and kinds", "message": "Kies een regio en minstens één soort avond."})
		return
	}
	out, err := s.st.SetBoekbaar(r.Context(), m, b)
	if errors.Is(err, store.ErrStale) {
		writeJSON(w, 409, map[string]string{"message": "De regio is gewijzigd. Open de bandpagina opnieuw."})
		return
	}
	if err != nil {
		mediationErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *server) bandEvenings(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	if !store.Full(m.Tier) {
		writeErr(w, http.StatusForbidden, "lid or invaller")
		return
	}
	asks, err := s.st.BandAsks(r.Context(), m)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"asks": asks, "may": tierMay(m.Tier, ruleBeheer)})
}

func (s *server) bandAnswer(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	if !tierMay(m.Tier, ruleBeheer) {
		writeErr(w, http.StatusForbidden, "lid only")
		return
	}
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Answer string `json:"answer"`
		Note   string `json:"note"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	note, _ := cleanText(req.Note, 1000)
	if utf8.RuneCountInString(note) > 200 {
		writeErr(w, http.StatusBadRequest, "note: 200 characters")
		return
	}
	if err := s.st.AnswerAsk(r.Context(), m, id, req.Answer, note); err != nil {
		mediationErr(w, err)
		return
	}
	s.mediatorsChanged()
	s.mediationChanged(r, m.Workspace.ID)
	s.bandEvenings(w, r)
}

func (s *server) eveningCardFor(w http.ResponseWriter, r *http.Request) (int64, bool) {
	m := member(r)
	id, ok := pathID(w, r)
	if !ok {
		return 0, false
	}
	if !store.Full(m.Tier) || !s.st.CardBand(r.Context(), id, m.Workspace.ID) {
		writeErr(w, http.StatusNotFound, "not found")
		return 0, false
	}
	return id, true
}

func (s *server) eveningCardOut(w http.ResponseWriter, r *http.Request, id int64) {
	c, err := s.st.EveningCard(r.Context(), id)
	if err != nil {
		mediationErr(w, err)
		return
	}
	// A band sees only its own fee (store.EveningCard.ForBand); the other
	// lines' money never leaves the server.
	m := member(r)
	out := map[string]any{"card": c.ForBand(m.Workspace.ID), "may": tierMay(m.Tier, ruleBeheer), "band": m.Workspace.ID}
	if c.Programme {
		// A committee's programme (S39): the running order the band plays in,
		// cut like the card (its own fee only, the address, the contact with the tick).
		if p, err := s.st.Programme(r.Context(), id); err == nil {
			out["programme"], out["brings_list"] = p.ForBand(m.Workspace.ID), store.BillBrings
		}
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *server) bandEveningCard(w http.ResponseWriter, r *http.Request) {
	if id, ok := s.eveningCardFor(w, r); ok {
		s.eveningCardOut(w, r, id)
	}
}

func (s *server) bandConfirm(w http.ResponseWriter, r *http.Request) {
	id, ok := s.eveningCardFor(w, r)
	if !ok {
		return
	}
	m := member(r)
	if !tierMay(m.Tier, ruleBeheer) {
		writeErr(w, http.StatusForbidden, "lid only")
		return
	}
	var req struct {
		Line int64 `json:"line"`
		Rev  int64 `json:"rev"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	_, err := s.st.ConfirmLine(r.Context(), store.CardParty{Band: m}, id, req.Line, req.Rev)
	if errors.Is(err, store.ErrStale) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "stale revision", "stale": true})
		return
	}
	if err != nil {
		mediationErr(w, err)
		return
	}
	s.mediatorsChanged()
	s.mediationChanged(r, s.cardBands(id)...)
	s.notifyOrganiser(r, id, strings.HasSuffix(r.URL.Path, "/afzeggen"))
	s.eveningCardOut(w, r, id)
}

func (s *server) bandCancel(w http.ResponseWriter, r *http.Request) {
	id, ok := s.eveningCardFor(w, r)
	if !ok {
		return
	}
	m := member(r)
	if !tierMay(m.Tier, ruleBeheer) {
		writeErr(w, http.StatusForbidden, "lid only")
		return
	}
	var req struct {
		Reason string `json:"reason"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	reason, _ := cleanText(req.Reason, 600)
	if err := s.st.CancelBandLine(r.Context(), m, id, reason); err != nil {
		mediationErr(w, err)
		return
	}
	s.st.NotifyMediators(r.Context(), id, "afgezegd", m.Workspace.Name) // the band and the day; the reason stays in Bemiddeling
	s.mediatorsChanged()
	s.mediationChanged(r, s.cardBands(id)...)
	s.notifyOrganiser(r, id, strings.HasSuffix(r.URL.Path, "/afzeggen"))
	s.eveningCardOut(w, r, id)
}

func (s *server) gageProposals(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	if !tierMay(m.Tier, ruleBeheer) {
		writeJSON(w, http.StatusOK, []store.GageProposal{})
		return
	}
	g, err := s.st.GageProposals(r.Context(), m)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, g)
}

func (s *server) decideGage(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	if !tierMay(m.Tier, ruleBeheer) {
		writeErr(w, http.StatusForbidden, "lid only")
		return
	}
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Accept bool `json:"accept"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	e, err := s.st.DecideGage(r.Context(), m, id, req.Accept)
	if err != nil {
		if errors.Is(err, store.ErrConflict) || errors.Is(err, store.ErrPotRef) {
			potErr(w, err)
			return
		}
		mediationErr(w, err)
		return
	}
	s.potChanged(r, m.Workspace.ID)
	writeJSON(w, http.StatusOK, map[string]any{"entry": e})
}

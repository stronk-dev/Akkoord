package server

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Planner: who can when (per member, per day part), roles, events, and an
// .ics feed of the events. Quorum is computed client-side from this data.

const maxPlannerDays = 400

func validDay(s string) bool {
	if !dateRe.MatchString(s) {
		return false
	}
	t, err := time.Parse("2006-01-02", s)
	return err == nil && t.Year() >= 2000 && t.Year() <= 2100
}

func validPart(s string) bool { return s == "middag" || s == "avond" }

var startRe = regexp.MustCompile(`^([01]\d|2[0-3]):[0-5]\d$`)

// cleanRoles lowercases, trims, dedupes; ok=false when there are too many.
func cleanRoles(in []string) ([]string, bool) {
	if len(in) > 12 {
		return nil, false
	}
	out := []string{}
	seen := map[string]bool{}
	for _, r := range in {
		r = strings.ToLower(cleanName(r, 30))
		if r == "" || seen[r] {
			continue
		}
		seen[r] = true
		out = append(out, r)
	}
	return out, true
}

// matchRoles maps cleaned roles to the band's vocabulary (store.MatchRole),
// keeping the order and dropping a role that became a duplicate.
func matchRoles(in, vocab []string) []string {
	out := []string{}
	for _, r := range in {
		if m, ok := store.MatchRole(r, vocab); ok {
			r = m
		}
		if !slices.Contains(out, r) {
			out = append(out, r)
		}
	}
	return out
}

func (s *server) getPlanner(w http.ResponseWriter, r *http.Request) {
	from, to := r.URL.Query().Get("from"), r.URL.Query().Get("to")
	if !validDay(from) || !validDay(to) {
		writeErr(w, http.StatusBadRequest, "from and to must be YYYY-MM-DD")
		return
	}
	f, _ := time.Parse("2006-01-02", from)
	t, _ := time.Parse("2006-01-02", to)
	if t.Before(f) || t.Sub(f) > maxPlannerDays*24*time.Hour {
		writeErr(w, http.StatusBadRequest, fmt.Sprintf("range must be 0..%d days", maxPlannerDays))
		return
	}
	// Browsing the planner ahead (a month or a week at a time) brings a
	// standing weekly rehearsal's dates as far as it looks (M25); a long
	// read (a year for a picker or a total) keeps the default horizon.
	if t.Sub(f) <= 62*24*time.Hour {
		if err := s.st.ExtendRules(r.Context(), member(r).Workspace.ID, to); err != nil {
			serverErr(w, err)
			return
		}
	}
	p, err := s.st.Planner(r.Context(), member(r), from, to, r.URL.Query().Get("seen") == "1")
	if err != nil {
		serverErr(w, err)
		return
	}
	s.plannerFor(r, member(r).Tier, &p) // tiers.go
	if part := r.URL.Query().Get("preview"); part != "" {
		if !store.Full(member(r).Tier) {
			writeErr(w, 403, "forbidden")
			return
		}
		days := store.WeeklyDays(from, to)
		if !validPart(part) || len(days) == 0 {
			writeErr(w, 400, "bad weekly rehearsal")
			return
		}
		counts, err := s.st.WeeklyPreview(r.Context(), member(r), p, days, part)
		if err != nil {
			serverErr(w, err)
			return
		}
		writeJSON(w, http.StatusOK, counts)
		return
	}
	if r.URL.Query().Get("maat") == "1" {
		if err := s.st.MarkRecorded(r.Context(), member(r), from, to, p.Events); err != nil {
			serverErr(w, err)
			return
		}
	}
	if m := member(r); store.Full(m.Tier) && r.URL.Query().Get("upcoming") == "1" {
		gigs, err := s.st.UpcomingProgress(r.Context(), m, p.Events)
		if err != nil {
			serverErr(w, err)
			return
		}
		writeJSON(w, http.StatusOK, struct {
			store.Planner
			Gigs map[int64]store.GigProgress `json:"gigs"`
		}{p, gigs})
		return
	}
	writeJSON(w, http.StatusOK, p)
}

func (s *server) putAvailability(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Day    string                   `json:"day"`
		Part   string                   `json:"part"`
		Answer *string                  `json:"answer"`
		Weekly bool                     `json:"weekly"`
		Batch  []store.AvailabilityBase `json:"batch"`
		Undo   string                   `json:"undo"`
		// For: another member of the band this answer is for (E12, via {naam}).
		For int64 `json:"for"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	ans := ""
	if req.Answer != nil {
		ans = *req.Answer
	}
	if req.For != 0 && req.For != member(r).ID {
		s.putAvailabilityFor(w, r, req.For, req.Day, req.Part, ans, req.Weekly || req.Batch != nil || req.Undo != "")
		return
	}
	if req.Batch != nil || req.Undo != "" {
		if req.Weekly || req.Day != "" || req.Part != "" {
			writeErr(w, 400, "mixed availability request")
			return
		}
		s.putAvailabilityRange(w, r, req.Batch, ans, req.Undo)
		return
	}
	if !validDay(req.Day) || !validPart(req.Part) || (ans != "" && ans != "kan" && ans != "misschien" && ans != "niet") {
		writeErr(w, http.StatusBadRequest, "bad day, part or answer")
		return
	}
	var err error
	if req.Weekly {
		day, _ := time.Parse(time.DateOnly, req.Day)
		err = s.st.SetWeeklyAnswer(r.Context(), member(r), store.WeeklyAnswer{Weekday: int(day.Weekday()), Part: req.Part, Answer: ans})
	} else {
		err = s.st.SetAvailability(r.Context(), member(r), req.Day, req.Part, ans)
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// putAvailabilityFor: a lid records the answer a bandmate gave elsewhere
// (store.SetAvailabilityFor). One day part at a time, from yesterday on (a
// date in another time zone), never a weekly answer or a range.
func (s *server) putAvailabilityFor(w http.ResponseWriter, r *http.Request, target int64, day, part, ans string, mixed bool) {
	m := member(r)
	if mixed {
		writeErr(w, 400, "mixed availability request")
		return
	}
	if m.Tier != store.TierLid {
		writeErr(w, 403, "forbidden")
		return
	}
	if !validDay(day) || !validPart(part) || (ans != "" && ans != "kan" && ans != "misschien" && ans != "niet") {
		writeErr(w, http.StatusBadRequest, "bad day, part or answer")
		return
	}
	if day < time.Now().AddDate(0, 0, -1).Format(time.DateOnly) {
		writeErr(w, http.StatusBadRequest, "day has passed")
		return
	}
	switch err := s.st.SetAvailabilityFor(r.Context(), m, target, day, part, ans); {
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, 404, "not a member of this band")
	case errors.Is(err, store.ErrOwnAnswer):
		writeErr(w, 409, "own answer")
	case err != nil:
		serverErr(w, err)
	default:
		w.WriteHeader(http.StatusNoContent)
	}
}

type rangeUndo struct {
	token   string
	changes store.AvailabilityUndo
	expiry  *time.Timer
}

func (s *server) putAvailabilityRange(w http.ResponseWriter, r *http.Request, batch []store.AvailabilityBase, answer, token string) {
	m := member(r)
	var err error
	if token != "" {
		if batch != nil || answer != "" {
			writeErr(w, 400, "mixed availability request")
			return
		}
		v, _ := s.availabilityUndo.Load(m.ID)
		undo, _ := v.(*rangeUndo)
		if undo == nil || undo.token != token {
			writeErr(w, 409, "no undo available")
			return
		}
		err = s.st.UndoAvailabilityRange(r.Context(), m, undo.changes)
		if err == nil {
			s.availabilityUndo.CompareAndDelete(m.ID, undo)
			undo.expiry.Stop()
			w.WriteHeader(204)
			return
		}
	} else {
		if len(batch) == 0 || len(batch) > 2*maxPlannerDays || (answer != "kan" && answer != "niet" && answer != "misschien") {
			writeErr(w, 400, "bad answer or count")
			return
		}
		first, last := batch[0].Day, batch[0].Day
		seen := map[string]bool{}
		for _, a := range batch {
			if !validDay(a.Day) || !validPart(a.Part) || seen[a.Day+a.Part] || a.Answer == answer {
				writeErr(w, 400, "bad day part")
				return
			}
			seen[a.Day+a.Part] = true
			first, last = min(first, a.Day), max(last, a.Day)
		}
		from, _ := time.Parse(time.DateOnly, first)
		to, _ := time.Parse(time.DateOnly, last)
		if to.Sub(from) >= maxPlannerDays*24*time.Hour {
			writeErr(w, 400, "bad date range")
			return
		}
		undo := &rangeUndo{token: rand.Text()}
		undo.changes, err = s.st.SetAvailabilityRange(r.Context(), m, batch, answer)
		if err == nil {
			id := m.ID
			undo.expiry = time.AfterFunc(15*time.Minute, func() { s.availabilityUndo.CompareAndDelete(id, undo) })
			if prev, ok := s.availabilityUndo.Swap(id, undo); ok {
				prev.(*rangeUndo).expiry.Stop()
			}
			writeJSON(w, 200, map[string]string{"undo": undo.token})
			return
		}
	}
	if errors.Is(err, store.ErrStale) {
		writeErr(w, 409, "availability changed")
		return
	}
	serverErr(w, err)
}

func (s *server) putRoles(required bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Roles     []string `json:"roles"`
			Usual     []string `json:"usual"`
			BaseRoles []string `json:"base_roles"`
			BaseUsual []string `json:"base_usual"`
		}
		if !readJSON(w, r, &req) {
			return
		}
		roles, ok := cleanRoles(req.Roles)
		if !ok {
			writeErr(w, http.StatusBadRequest, "too many roles (max 12)")
			return
		}
		m := member(r)
		if required {
			if err := s.st.SetRequiredRoles(r.Context(), m.Workspace.ID, roles); err != nil {
				serverErr(w, err)
				return
			}
			writeJSON(w, http.StatusOK, map[string]any{"roles": roles})
			return
		}
		if req.Roles == nil {
			writeErr(w, http.StatusBadRequest, "missing roles")
			return
		}
		// The profile's roles join the band's vocabulary (J49): "Drummer" is
		// drums, "basgitaar" the band's bas; a new role is kept, lower case.
		words, err := s.st.RoleVocab(r.Context(), m.Workspace.ID)
		if err != nil {
			serverErr(w, err)
			return
		}
		vocab := make([]string, len(words))
		for i, x := range words {
			vocab[i] = x.Role
		}
		roles = matchRoles(roles, vocab)
		var usual []string
		if req.Usual != nil {
			usual, ok = cleanRoles(req.Usual)
			usual = matchRoles(usual, vocab)
			if !ok || slices.ContainsFunc(usual, func(role string) bool { return !slices.Contains(roles, role) }) {
				writeErr(w, http.StatusBadRequest, "usual must be a subset of roles")
				return
			}
		}
		var base *store.RoleBase
		if req.BaseRoles != nil || req.BaseUsual != nil {
			if req.BaseRoles == nil || req.BaseUsual == nil {
				writeErr(w, http.StatusBadRequest, "invalid role base")
				return
			}
			// Compare the saved labels verbatim. A merged profile may have
			// more than the twelve roles allowed on a new save.
			slices.Sort(req.BaseRoles)
			slices.Sort(req.BaseUsual)
			base = &store.RoleBase{Roles: req.BaseRoles, Usual: req.BaseUsual}
		}
		out, err := s.st.SetMemberRoles(r.Context(), m.ID, roles, usual, base)
		if errors.Is(err, store.ErrStale) {
			writeJSON(w, http.StatusConflict, map[string]any{"error": "stale", "current": out})
			return
		}
		if err != nil {
			serverErr(w, err)
			return
		}
		s.hub.publish(m.Workspace.ID, liveEvent{Type: "changed", Topic: "planner"})
		writeJSON(w, http.StatusOK, out)
	}
}

// unseen: how many planner changes by others since my last visit (rail badge).
func (s *server) plannerUnseen(w http.ResponseWriter, r *http.Request) {
	n, err := s.st.Unseen(r.Context(), member(r))
	if !store.Full(member(r).Tier) {
		n, err = s.st.UnseenGigs(r.Context(), member(r))
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]int{"count": n})
}

// myAgendaOpen belongs to /api/me/agenda only. A band's own planner and
// badge never receive the names or appointments of the other bands.
func (s *server) myAgendaOpen(w http.ResponseWriter, r *http.Request) {
	today := r.URL.Query().Get("open")
	if !validDay(today) {
		writeErr(w, http.StatusBadRequest, "bad today")
		return
	}
	asks, err := s.st.MyOpenAgenda(r.Context(), member(r).Account, today)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, asks)
}

// plannerOpen: the day parts that still need my answer (store.OpenAsks) and
// how many (the bar badge: only what needs you, never changes since a visit;
// Komend's line "Nog jouw antwoord" and the day sheet's Volgende). The client sends its own
// today, so time zones can't shift it. Only full members are asked.
func (s *server) plannerOpen(w http.ResponseWriter, r *http.Request) {
	today := r.URL.Query().Get("today")
	if today == "" {
		today = time.Now().Format("2006-01-02")
	}
	if !validDay(today) {
		writeErr(w, http.StatusBadRequest, "bad today")
		return
	}
	asks := []store.OpenAsk{}
	if store.Full(member(r).Tier) {
		var err error
		if asks, err = s.st.OpenAsks(r.Context(), member(r), today); err != nil {
			serverErr(w, err)
			return
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"count": len(asks), "asks": asks})
}

func (s *server) plannerSeen(w http.ResponseWriter, r *http.Request) {
	if err := s.st.MarkPlannerSeen(r.Context(), member(r).ID); err != nil {
		serverErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// confirmAvailability re-confirms my answers from today on (or in one month).
// The client sends its own today, so time zones can't shift it.
func (s *server) confirmAvailability(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Today string `json:"today"`
		Month string `json:"month"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.Today == "" {
		req.Today = time.Now().Format("2006-01-02")
	}
	if !validDay(req.Today) || (req.Month != "" && !validDay(req.Month+"-01")) {
		writeErr(w, http.StatusBadRequest, "bad today or month")
		return
	}
	n, err := s.st.ConfirmAvailability(r.Context(), member(r), req.Today, req.Month)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]int64{"confirmed": n})
}

// ---------- events ----------

type eventReq struct {
	RepeatUntil string `json:"repeat_until"`
	// Weekly: on create, a standing weekly rehearsal without an end date (M25).
	Weekly bool `json:"weekly"`
	// Scope: on a weekly series date, "following" saves this date and the
	// later ones that are no exception (Deze en de volgende); empty saves
	// this date alone, which then is an exception (Alleen deze).
	Scope string `json:"scope"`
	Day         string `json:"day"`
	Part        string `json:"part"`
	Kind        string `json:"kind"`
	Start       string `json:"start"`
	Place       string `json:"place"`
	Note        string `json:"note"`
	Setlist     int64  `json:"setlist"`
	Rev         int64  `json:"rev"`
	State       string `json:"state"` // on create: voorstel | optie | bevestigd (default)
	// Details: the draaiboek (gig.go); absent keeps what is stored.
	Details *store.GigDetails `json:"details"`
}

func (q eventReq) event() (store.Event, string) {
	if !validDay(q.Day) || !validPart(q.Part) {
		return store.Event{}, "bad day or part"
	}
	if q.Kind != "repetitie" && q.Kind != "optreden" && q.Kind != "studio" {
		return store.Event{}, "kind must be repetitie, optreden or studio"
	}
	if q.Start != "" && !startRe.MatchString(q.Start) {
		return store.Event{}, "start must be HH:MM"
	}
	if q.Setlist < 0 {
		return store.Event{}, "bad setlist"
	}
	if utf8.RuneCountInString(q.Note) > 1000 {
		return store.Event{}, "note too long"
	}
	note := strings.TrimSpace(strings.Map(func(r rune) rune {
		if (r < 0x20 && r != '\n') || r == 0x7f {
			return -1
		}
		return r
	}, q.Note))
	if q.State != "" && q.State != "voorstel" && q.State != "optie" && q.State != "bevestigd" {
		return store.Event{}, "state must be voorstel, optie or bevestigd"
	}
	details, msg := cleanDetails(q.Details)
	if msg != "" {
		return store.Event{}, msg
	}
	return store.Event{Day: q.Day, Part: q.Part, Kind: q.Kind, Start: q.Start, Place: cleanName(q.Place, 120), Note: note, Setlist: q.Setlist, State: q.State, Details: details}, ""
}

func eventErr(w http.ResponseWriter, err error) {
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	serverErr(w, err)
}

// Resolve a moved event from an older link, within this workspace.
func (s *server) getPlannerEvent(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	m := member(r)
	if !store.Full(m.Tier) {
		writeErr(w, 403, "forbidden")
		return
	}
	ev, err := s.st.Event(r.Context(), m.Workspace.ID, id)
	if err != nil {
		eventErr(w, err)
		return
	}
	writeJSON(w, 200, ev)
}

// eventICS: GET /api/planner/events/{id}/ics, one date as a calendar entry
// (W32: *In je agenda* on aanhang's Agenda). The band and personal feeds'
// UID, so a feed subscribed to later updates the same entry. Aanhang get a
// confirmed gig only, stripped as in their feed (store.AanhangFeed: times,
// address and parking; no note, setlist name or contact), linking back to
// their Agenda; others the date page.
func (s *server) eventICS(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	m := member(r)
	ev, err := s.st.Event(r.Context(), m.Workspace.ID, id)
	if err != nil {
		eventErr(w, err)
		return
	}
	evs, base := []store.Event{ev}, s.baseURL(r)
	link := base + bandPath(m.Workspace.Slug, "/afspraak/"+strconv.FormatInt(ev.ID, 10))
	if !store.Full(m.Tier) {
		evs = store.AanhangFeed(evs)
		link = base + bandPath(m.Workspace.Slug, "/agenda?event="+strconv.FormatInt(ev.ID, 10)+"&dag="+ev.Day)
	}
	if len(evs) == 0 || ev.State == "voorstel" { // a candidate date is in nobody's calendar yet
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	h := w.Header()
	h.Set("Content-Type", "text/calendar; charset=utf-8")
	h.Set("Cache-Control", "private, no-store")
	h.Set("Content-Disposition", `attachment; filename="`+ev.Kind+`-`+ev.Day+`.ics"`)
	w.Write([]byte(ics(m.Workspace.Name, r.Host, evs, func(store.Event) string { return link })))
}

func (s *server) createEvent(w http.ResponseWriter, r *http.Request) {
	var req eventReq
	if !readJSON(w, r, &req) {
		return
	}
	e, msg := req.event()
	if msg != "" {
		writeErr(w, http.StatusBadRequest, msg)
		return
	}
	if req.Weekly {
		if e.Kind != "repetitie" || req.RepeatUntil != "" {
			writeErr(w, 400, "bad weekly rehearsal")
			return
		}
		first, n, err := s.st.CreateWeeklyRule(r.Context(), member(r), e)
		if err != nil {
			eventErr(w, err)
			return
		}
		s.pingLinkedBands(r)
		s.askDate(r, first) // a standing rehearsal asks for its first date
		writeJSON(w, http.StatusCreated, struct {
			store.Event
			Count int  `json:"count"`
			Open  bool `json:"open"`
		}{first, n, true})
		return
	}
	if req.RepeatUntil != "" {
		days := store.WeeklyDays(e.Day, req.RepeatUntil)
		if e.Kind != "repetitie" || !validDay(req.RepeatUntil) || len(days) == 0 {
			writeErr(w, 400, "bad weekly rehearsal")
			return
		}
		first, err := s.st.CreateWeekly(r.Context(), member(r), e, days)
		if err != nil {
			eventErr(w, err)
			return
		}
		s.pingLinkedBands(r)
		s.askDate(r, first) // a weekly series asks for its first date
		writeJSON(w, http.StatusCreated, struct {
			store.Event
			Count int `json:"count"`
		}{first, len(days)})
		return
	}
	if e.Kind == "optreden" {
		if !s.admitActivity(w, r, "gig") {
			return
		}
		defer s.admissions.Add(-1)
	}
	e, err := s.st.CreateEvent(r.Context(), member(r), e)
	if err != nil {
		eventErr(w, err)
		return
	}
	s.pingLinkedBands(r)
	s.askDate(r, e)
	if e.Kind == "optreden" && e.State == "bevestigd" {
		s.pingCrewDates(r)
	}
	writeJSON(w, http.StatusCreated, e)
}

// putEvent needs the rev the client last saw; a stale rev gets 409 + current.
func (s *server) putEvent(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req eventReq
	if !readJSON(w, r, &req) {
		return
	}
	if req.RepeatUntil != "" || req.Weekly || (req.Scope != "" && req.Scope != "following") {
		writeErr(w, 400, "edit an individual date")
		return
	}
	if req.Rev <= 0 {
		writeErr(w, http.StatusBadRequest, "rev required")
		return
	}
	e, msg := req.event()
	if msg != "" {
		writeErr(w, http.StatusBadRequest, msg)
		return
	}
	e.ID = id
	old, err := s.st.Event(r.Context(), member(r).Workspace.ID, id)
	if err != nil {
		eventErr(w, err)
		return
	}
	if !store.MayManageEvent(member(r), old) {
		writeErr(w, http.StatusForbidden, "not your event")
		return
	}
	before, social := s.sceneBefore(r, id) // social.go
	if e.Kind == "optreden" {
		if !s.admitActivity(w, r, "gig") {
			return
		}
		defer s.admissions.Add(-1)
	}
	var cur store.Event
	following := 0
	if req.Scope == "following" {
		cur, following, err = s.st.UpdateFollowing(r.Context(), member(r), req.Rev, e)
	} else {
		cur, err = s.st.UpdateEvent(r.Context(), member(r), req.Rev, e)
		if err == nil && old.WeeklySeries != 0 && (old.Day != cur.Day || old.Part != cur.Part || old.Start != cur.Start || old.Place != cur.Place) {
			err = s.st.MarkSeriesException(r.Context(), member(r).Workspace.ID, id) // Alleen deze (M25)
		}
	}
	switch {
	case errors.Is(err, store.ErrStale):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "stale", "current": cur})
	case err != nil:
		eventErr(w, err)
	default:
		if social {
			s.sceneChanged(r, before, false)
		}
		s.agendaAfter(r, before, false)
		if (old.Kind == "optreden" && old.State == "bevestigd") || (cur.Kind == "optreden" && cur.State == "bevestigd") {
			s.pingCrewDates(r)
		}
		if old.Setlist != cur.Setlist {
			s.pingNotices(r, s.st.NotifySetChange(r.Context(), member(r), 0, id)) // another set: the gig's invallers (S87)
		}
		if old.Day != cur.Day || old.Part != cur.Part || old.Start != cur.Start || old.Place != cur.Place {
			s.pingNotices(r, s.st.NotifyEventChange(r.Context(), member(r), old, "moved", nil)) // the band's bell (and push)
			if old.Kind == "optreden" && old.State == "bevestigd" {
				// A helper can belong to another band. The trigger stored the
				// notice in the same transaction that changed the appointment.
				ids, err := crewIDs(r.Context(), s.st.DB, `SELECT DISTINCT h.member_id
                    FROM crew_jobs j JOIN crew_active h ON h.job_id=j.id
                    WHERE j.workspace_id=? AND j.event_id=? AND h.member_id IS NOT NULL AND h.state IN ('pending','confirmed')`, member(r).Workspace.ID, id)
				if err == nil && len(ids) > 0 {
					s.hub.publishMembers(ids, liveEvent{Type: "changed", Topic: "crew", Client: clientID(r)})
					s.pingNotices(r, ids)
				}
			}
		}
		s.pingLinkedBands(r)
		if req.Scope == "following" {
			writeJSON(w, http.StatusOK, struct {
				store.Event
				Following int `json:"following"`
			}{cur, following})
			return
		}
		writeJSON(w, http.StatusOK, cur)
	}
}

// eventSeries: what the edit form of a weekly series date says (M25): a
// standing rule or a finite series (its last date), how many later dates
// Deze en de volgende changes, and whether this date is an exception.
func (s *server) eventSeries(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	in, err := s.st.WeeklySeriesInfo(r.Context(), member(r), id)
	if err != nil {
		eventErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, in)
}

// putEventState {state, rev}: voorstel → optie → bevestigd, vrijgeven
// (optie → voorstel), schrappen (→ geschrapt) and terughalen (geschrapt →
// voorstel). A stale rev gets 409 + current; a move that isn't allowed from
// the current state gets 409 with "move".
func (s *server) putEventState(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		State string `json:"state"`
		Rev   int64  `json:"rev"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if !store.ValidState(req.State) || req.Rev <= 0 {
		writeErr(w, http.StatusBadRequest, "state (voorstel, optie, bevestigd, geschrapt) and rev required")
		return
	}
	old, err := s.st.Event(r.Context(), member(r).Workspace.ID, id)
	if err != nil {
		eventErr(w, err)
		return
	}
	if !store.MayManageEvent(member(r), old) {
		writeErr(w, http.StatusForbidden, "not your event")
		return
	}
	before, social := s.sceneBefore(r, id) // social.go
	if req.State != "geschrapt" {
		if !s.admitActivity(w, r, "gig") {
			return
		}
		defer s.admissions.Add(-1)
	}
	cur, err := s.st.SetEventState(r.Context(), member(r), id, req.Rev, req.State)
	switch {
	case errors.Is(err, store.ErrStale):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "stale", "current": cur})
	case errors.Is(err, store.ErrConflict):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "move", "current": cur})
	case err != nil:
		eventErr(w, err)
	default:
		if social {
			s.sceneChanged(r, before, false)
		}
		s.agendaAfter(r, before, false)
		if old.Kind == "optreden" && (old.State == "bevestigd" || req.State == "bevestigd") {
			s.pingCrewDates(r)
		}
		if req.State == "geschrapt" {
			s.pingNotices(r, s.st.NotifyEventChange(r.Context(), member(r), old, "cancelled", nil))
			if old.WeeklySeries != 0 {
				s.st.MarkSeriesException(r.Context(), member(r).Workspace.ID, id) // a cancelled date of a rule stays cancelled (M25)
			}
		}
		s.pingLinkedBands(r)
		writeJSON(w, http.StatusOK, cur)
	}
}

// Older clients omitted own_part. Preserve their required vocal parts,
// while an explicit false from the editor means optional backing.
type lineupInput []store.LineupSlot

func (l *lineupInput) UnmarshalJSON(data []byte) error {
	var parts []struct {
		Role    string `json:"role"`
		Member  int64  `json:"member"`
		Lead    bool   `json:"lead"`
		OwnPart *bool  `json:"own_part"`
	}
	if err := json.Unmarshal(data, &parts); err != nil {
		return err
	}
	if parts == nil {
		*l = nil
		return nil
	}
	*l = make(lineupInput, len(parts))
	for i, p := range parts {
		own := store.DefaultVoicePart(p.Role)
		if p.OwnPart != nil {
			own = *p.OwnPart
		}
		(*l)[i] = store.LineupSlot{Role: p.Role, Member: p.Member, Lead: p.Lead, OwnPart: own}
	}
	return nil
}

// putBandLineup saves the standing line-up (Band → Leden); slots null goes
// back to the automatic line-up (every lid on their usual role). Leden only.
func (s *server) putBandLineup(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	if !tierMay(m.Tier, ruleBeheer) { // also gated by lidGate (tierrules.go)
		writeErr(w, http.StatusForbidden, "leden only")
		return
	}
	var req struct {
		Slots lineupInput        `json:"slots"`
		Base  []store.LineupSlot `json:"base"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if err := s.st.SaveLineup(r.Context(), m, 0, req.Slots, req.Base); errors.Is(err, store.ErrStale) {
		writeErr(w, http.StatusConflict, "stale")
		return
	} else if errors.Is(err, store.ErrLineup) {
		writeErr(w, http.StatusBadRequest, "invalid line-up")
		return
	} else if err != nil {
		serverErr(w, err)
		return
	}
	slots, set, err := s.st.BandLineup(r.Context(), m.Workspace.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	s.hub.publish(m.Workspace.ID, liveEvent{Type: "changed", Topic: "planner"})
	writeJSON(w, http.StatusOK, map[string]any{"lineup": slots, "lineup_set": set})
}

// putEventLineup gives one rehearsal or gig its own line-up (a part left
// out, another player, an invaller of the band for that date); slots null
// follows the standing line-up again. Whoever may manage the event.
func (s *server) putEventLineup(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	m := member(r)
	ev, err := s.st.Event(r.Context(), m.Workspace.ID, id)
	if err != nil {
		eventErr(w, err)
		return
	}
	if !store.MayManageEvent(m, ev) {
		writeErr(w, http.StatusForbidden, "not your event")
		return
	}
	var req struct {
		Slots lineupInput        `json:"slots"`
		Base  []store.LineupSlot `json:"base"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.Slots != nil && len(req.Slots) == 0 {
		writeErr(w, http.StatusBadRequest, "a line-up needs a part")
		return
	}
	unasked := s.st.Unasked(r.Context(), m.Workspace.ID, id)
	if err := s.st.SaveLineup(r.Context(), m, id, req.Slots, req.Base); errors.Is(err, store.ErrStale) {
		writeErr(w, http.StatusConflict, "stale")
		return
	} else if errors.Is(err, store.ErrLineup) {
		writeErr(w, http.StatusBadRequest, "invalid line-up")
		return
	} else if err != nil {
		serverErr(w, err)
		return
	}
	s.askNewlyAsked(r, id, unasked)
	slots, own, err := s.st.EventLineup(r.Context(), m.Workspace.ID, id)
	if err != nil {
		serverErr(w, err)
		return
	}
	s.hub.publish(m.Workspace.ID, liveEvent{Type: "changed", Topic: "planner"})
	writeJSON(w, http.StatusOK, map[string]any{"lineup": slots, "lineup_own": own})
}

// askNewlyAsked: putting someone on a date asks them once (M37, A2 BC-4):
// the invallers the date did not ask before a line-up change (before) and
// asks now get the date's Kun je?, like a new date asks its members.
func (s *server) askNewlyAsked(r *http.Request, id int64, before map[int64]bool) {
	m := member(r)
	now := s.st.Unasked(r.Context(), m.Workspace.ID, id)
	var ids []int64
	for v := range before {
		if !now[v] {
			ids = append(ids, v)
		}
	}
	if asked, err := s.st.AskOnce(r.Context(), m, id, ids); err == nil {
		s.pingNotices(r, asked)
	}
}

// askOnPart: "Vraag {eigen invaller}" (M37): who may manage the date puts
// someone of the band who plays the open part on it, and they are asked once.
func (s *server) askOnPart(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	m := member(r)
	var req struct {
		Role   string `json:"role"`
		Member int64  `json:"member"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	unasked := s.st.Unasked(r.Context(), m.Workspace.ID, id)
	switch err := s.st.AskOnPart(r.Context(), m, id, strings.TrimSpace(req.Role), req.Member); {
	case errors.Is(err, store.ErrLineup):
		writeErr(w, http.StatusBadRequest, "they do not play that part")
		return
	case errors.Is(err, store.ErrConflict):
		writeErr(w, http.StatusConflict, "that part is not open")
		return
	case errors.Is(err, store.ErrForbidden):
		writeErr(w, http.StatusForbidden, "not your event")
		return
	case err != nil:
		eventErr(w, err)
		return
	}
	// A lid is always asked; an invaller the date now asks gets its Kun je? once.
	unasked[req.Member] = true
	s.askNewlyAsked(r, id, unasked)
	slots, own, err := s.st.EventLineup(r.Context(), m.Workspace.ID, id)
	if err != nil {
		serverErr(w, err)
		return
	}
	s.hub.publish(m.Workspace.ID, liveEvent{Type: "changed", Topic: "planner"})
	writeJSON(w, http.StatusOK, map[string]any{"lineup": slots, "lineup_own": own})
}

// takeOverPart: "Ik neem over" (K47 step 3). A lid or invaller who plays the
// role takes an open part of this date (nobody on it, or its player said
// kan niet); the date keeps its own line-up and their answer becomes kan.
func (s *server) takeOverPart(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	m := member(r)
	var req struct {
		Role string `json:"role"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	switch err := s.st.TakeOverPart(r.Context(), m, id, strings.TrimSpace(req.Role)); {
	case errors.Is(err, store.ErrLineup):
		writeErr(w, http.StatusBadRequest, "you do not play that part")
		return
	case errors.Is(err, store.ErrConflict):
		writeErr(w, http.StatusConflict, "that part is not open")
		return
	case errors.Is(err, store.ErrForbidden):
		writeErr(w, http.StatusForbidden, "forbidden")
		return
	case err != nil:
		eventErr(w, err)
		return
	}
	slots, own, err := s.st.EventLineup(r.Context(), m.Workspace.ID, id)
	if err != nil {
		serverErr(w, err)
		return
	}
	s.hub.publish(m.Workspace.ID, liveEvent{Type: "changed", Topic: "planner"})
	writeJSON(w, http.StatusOK, map[string]any{"lineup": slots, "lineup_own": own})
}

// pingLinkedBands: a booking changed, so the automatic answers of the
// people this band shares with other bands changed there too. Those bands'
// open planners reload; the ping names nothing (no path, no person).
func (s *server) pingLinkedBands(r *http.Request) {
	bands, err := s.st.LinkedBands(r.Context(), member(r).Workspace.ID)
	if err != nil {
		return
	}
	for _, ws := range bands {
		s.hub.publish(ws, liveEvent{Type: "changed", Topic: "planner"})
	}
}

func (s *server) deleteEvent(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	before, social := s.sceneBefore(r, id) // social.go
	if social {
		before.ID = 0 // the notices outlive the event (band name and day say which)
	}
	accts := s.st.RSVPAccounts(r.Context(), id)
	old, err := s.st.Event(r.Context(), member(r).Workspace.ID, id)
	if err != nil {
		eventErr(w, err)
		return
	}
	if !store.MayManageEvent(member(r), old) {
		writeErr(w, http.StatusForbidden, "not your event")
		return
	}
	// Who the date asks, read before it goes: only they hear it is cancelled (M37).
	unasked := s.st.Unasked(r.Context(), member(r).Workspace.ID, id)
	if rev := r.URL.Query().Get("rev"); rev != "" && rev != fmt.Sprint(old.Rev) {
		writeErr(w, 409, "stale")
		return
	}
	var err2 error
	if r.URL.Query().Get("scope") == "following" {
		// Deze en de volgende (M25): the weekly rehearsal stops from this date on.
		var n int
		if n, err2 = s.st.EndRule(r.Context(), member(r), id, old.Rev); err2 == nil {
			old.ID = 0
			s.pingNotices(r, s.st.NotifyEventChange(r.Context(), member(r), old, "cancelled", unasked))
			s.agendaAfter(r, before, true)
			s.pingLinkedBands(r)
			writeJSON(w, http.StatusOK, map[string]int{"deleted": n})
			return
		}
	} else {
		err2 = s.st.DeleteEvent(r.Context(), member(r), id, old.Rev)
	}
	if err := err2; err != nil {
		if errors.Is(err, store.ErrStale) {
			writeErr(w, 409, "stale")
			return
		}
		eventErr(w, err)
		return
	}
	if old.Kind == "optreden" && old.State == "bevestigd" {
		s.pingCrewDates(r)
	}
	old.ID = 0 // gone: the notice keeps its day and kind
	s.pingNotices(r, s.st.NotifyEventChange(r.Context(), member(r), old, "cancelled", unasked))
	if social {
		s.sceneNotify(r, before, "event", accts, "cancelled")
	}
	s.agendaAfter(r, before, true)
	s.pingLinkedBands(r)
	w.WriteHeader(http.StatusNoContent)
}

// ---------- calendar feed ----------

func (s *server) createFeed(w http.ResponseWriter, r *http.Request) {
	tok, err := s.st.NewFeed(r.Context(), member(r))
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

func (s *server) deleteFeed(w http.ResponseWriter, r *http.Request) {
	if err := s.st.RevokeFeed(r.Context(), member(r).Workspace.ID); err != nil {
		serverErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// calendar serves the band's events as iCalendar. Public: the unguessable
// token is the credential. Only event data, never song text. A token that
// is not a band's may be an account's personal feed (agendafeed.go).
func (s *server) calendar(w http.ResponseWriter, r *http.Request) {
	tok, ok := strings.CutSuffix(r.PathValue("file"), ".ics")
	if !ok || tok == "" || len(tok) > 64 {
		http.NotFound(w, r)
		return
	}
	ws, err := s.st.Feed(r.Context(), tok)
	if errors.Is(err, store.ErrNotFound) {
		s.personalCalendar(w, r, tok) // agendafeed.go
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	from := time.Now().AddDate(0, -6, 0).Format("2006-01-02")
	evs, err := s.st.AllEvents(r.Context(), ws.ID, from)
	if err != nil {
		serverErr(w, err)
		return
	}
	w.Header().Set("Content-Type", "text/calendar; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Disposition", `inline; filename="akkoord.ics"`)
	base, slug := s.baseURL(r), ws.Slug
	w.Write([]byte(ics(ws.Name, r.Host, evs, func(e store.Event) string { return base + bandPath(slug, "/afspraak/"+strconv.FormatInt(e.ID, 10)) })))
}

// bandPath: an in-app path inside a band (/b/{slug}/…), or the bare path
// when the band has no URL name.
func bandPath(slug, path string) string {
	if slug == "" {
		return path
	}
	return "/b/" + slug + path
}

var kindName = map[string]string{"repetitie": "Repetitie", "optreden": "Optreden", "studio": "Studiodag"}

// icsText escapes a TEXT value (RFC 5545 §3.3.11).
func icsText(s string) string {
	return strings.NewReplacer(`\`, `\\`, ";", `\;`, ",", `\,`, "\r\n", `\n`, "\n", `\n`).Replace(s)
}

// fold splits content lines at 75 octets without breaking UTF-8 sequences.
func fold(line string) string {
	var b strings.Builder
	n := 0
	for _, r := range line {
		l := utf8.RuneLen(r)
		if n+l > 75 {
			b.WriteString("\r\n ")
			n = 1
		}
		b.WriteRune(r)
		n += l
	}
	return b.String() + "\r\n"
}

// The planner's times are wall-clock times of the band (the zone push and
// mail use too). A calendar entry names the zone, so a phone set to another
// zone shows the right hour; floating times would shift.
const icsZone = "Europe/Amsterdam"

// icsVTimezone: the zone's rules since 1996 (EU summer time), enough for
// every calendar app to resolve TZID=Europe/Amsterdam by itself.
var icsVTimezone = []string{
	"BEGIN:VTIMEZONE", "TZID:" + icsZone, "X-LIC-LOCATION:" + icsZone,
	"BEGIN:DAYLIGHT", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0200", "TZNAME:CEST", "DTSTART:19700329T020000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU", "END:DAYLIGHT",
	"BEGIN:STANDARD", "TZOFFSETFROM:+0200", "TZOFFSETTO:+0100", "TZNAME:CET", "DTSTART:19701025T030000", "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU", "END:STANDARD",
	"END:VTIMEZONE",
}

// icsTimed writes DTSTART and DTEND in the band's zone: the end is the set's
// end when known (past midnight is the next day), else three hours later.
func icsTimed(add func(string), day, start, end string) bool {
	from, err := time.Parse("2006-01-02 15:04", day+" "+start)
	if err != nil {
		return false
	}
	to := from.Add(3 * time.Hour)
	if startRe.MatchString(end) && end != start {
		if t, err := time.Parse("2006-01-02 15:04", day+" "+end); err == nil {
			if t.Before(from) {
				t = t.AddDate(0, 0, 1)
			}
			to = t
		}
	}
	add("DTSTART;TZID=" + icsZone + ":" + from.Format("20060102T150405"))
	add("DTEND;TZID=" + icsZone + ":" + to.Format("20060102T150405"))
	return true
}

// ics renders one band's events in its own zone; a day part without a start
// time becomes an all-day entry. link gives each entry's URL back to its page.
func ics(band, host string, evs []store.Event, link func(store.Event) string) string {
	var each func(store.FeedBand, store.Event) string
	if link != nil {
		each = func(_ store.FeedBand, e store.Event) string { return link(e) }
	}
	return icsCalendar(band, host, []store.FeedBand{{Name: band, Events: evs}}, each)
}

// icsCalendar renders one calendar from the events of one or more bands
// (the personal feed, agendafeed.go), each summary naming its band.
func icsCalendar(name, host string, bands []store.FeedBand, link func(store.FeedBand, store.Event) string) string {
	var b strings.Builder
	add := func(l string) { b.WriteString(fold(l)) }
	add("BEGIN:VCALENDAR")
	add("VERSION:2.0")
	add("PRODID:-//Akkoord//Planner//NL")
	add("CALSCALE:GREGORIAN")
	add("METHOD:PUBLISH")
	add("X-WR-CALNAME:" + icsText(name))
	add("X-WR-TIMEZONE:" + icsZone)
	add("REFRESH-INTERVAL;VALUE=DURATION:PT1H")
	for _, l := range icsVTimezone {
		add(l)
	}
	if host == "" {
		host = "akkoord"
	}
	for _, fb := range bands {
		band, uid := fb.Name, fb.UID
		if uid == "" {
			uid = "event"
		}
		for _, e := range fb.Events {
			d, err := time.Parse("2006-01-02", e.Day)
			if err != nil || e.State == "voorstel" {
				continue // a candidate date is not in anyone's calendar yet
			}
			add("BEGIN:VEVENT")
			add(fmt.Sprintf("UID:%s-%d@%s", uid, e.ID, icsText(host)))
			stamp := e.UpdatedAt
			if stamp == 0 {
				stamp = time.Now().Unix()
			}
			add("DTSTAMP:" + time.Unix(stamp, 0).UTC().Format("20060102T150405Z"))
			add(fmt.Sprintf("SEQUENCE:%d", max(e.Rev-1, 0)))
			kind := kindName[e.Kind]
			if fb.Label != "" {
				kind = fb.Label
			}
			title := kind + " (" + e.Part + ")"
			end := ""
			if e.Details != nil {
				end = e.Details.SetEnd
			}
			if e.Start != "" && icsTimed(add, e.Day, e.Start, end) {
				title = kind
			} else {
				add("DTSTART;VALUE=DATE:" + d.Format("20060102"))
				add("DTEND;VALUE=DATE:" + d.AddDate(0, 0, 1).Format("20060102"))
				add("TRANSP:TRANSPARENT")
			}
			switch e.State {
			case "optie":
				add("STATUS:TENTATIVE")
				title += " (optie)"
			case "geschrapt":
				add("STATUS:CANCELLED")
				title += " (geschrapt)"
			default:
				add("STATUS:CONFIRMED")
			}
			add("SUMMARY:" + icsText(title+" · "+band))
			if e.Place != "" {
				add("LOCATION:" + icsText(e.Place))
			}
			desc := e.Note
			if e.SetlistName != "" {
				desc = strings.TrimSpace("Setlijst: " + e.SetlistName + "\n" + desc)
			}
			if e.Details != nil {
				// The feed URL travels (shared calendars, partners): only the
				// times, address and parking, never the contact person or phone.
				if t := detailsText(e.Details.Public()); t != "" {
					desc = strings.TrimSpace(t + "\n" + desc)
				}
			}
			if desc != "" {
				add("DESCRIPTION:" + icsText(desc))
			}
			if link != nil {
				if u := link(fb, e); u != "" {
					add("URL:" + u)
				}
			}
			add("END:VEVENT")
		}
	}
	add("END:VCALENDAR")
	return b.String()
}

// ---------- members: merge duplicates ----------

func (s *server) mergeMember(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Into  int64  `json:"into"`
		Proof string `json:"proof"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.Into != member(r).ID {
		writeErr(w, 404, "member not found")
		return
	}
	err := s.st.MergeMember(r.Context(), member(r).Workspace.ID, id, req.Into, req.Proof, sessionToken(r))
	if err == nil {
		s.hub.disconnect(id)
	}
	switch {
	case errors.Is(err, store.ErrConflict):
		writeErr(w, http.StatusBadRequest, "cannot merge a member into itself")
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not found")
	case err != nil:
		serverErr(w, err)
	default:
		w.WriteHeader(http.StatusNoContent)
	}
}

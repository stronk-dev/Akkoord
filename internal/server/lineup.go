package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Band transitions (store/lineup.go, docs/DESIGN.md §10.2b):
//
//	GET    /api/departures                       open departures (a lid: all; else my own)
//	POST   /api/departures  {member, part}        "Lid vertrekt…": a lid, or the member themselves
//	GET    /api/departures/{id}                  the leaver or a lid
//	PUT    /api/departures/{id} {part?, afscheid?} part: the leaver or a lid; afscheid: a lid
//	PUT    /api/departures/{id}/items/{song} {choice}  keep | give | take: the leaver only
//	GET    /api/departures/{id}/takeaway         the leaver: what "take" takes (JSON download)
//	POST   /api/departures/{id}/finish           the leaver or a lid: they become oud-lid
//	DELETE /api/departures/{id}                  the leaver or a lid: they stay
//	GET    /api/afscheid                         oud-lid: the afscheidsmap
//	GET    /api/afscheid/takeaway                oud-lid: what they took along
//	GET    /api/leerlijst                        my Leerlijst (404: none)
//	PUT    /api/leerlijst/items/{song} {done}    tick off (private)
//	PUT    /api/leerlijst/share {on}             let the band see "klaar voor de gig: N van M"
//	GET    /api/leerlijsten                      the band's lists (counts only when shared)
//	GET    /api/leerlijsten/liedjes              a lid: {song: [names]} whose list each song is on
//	POST   /api/leerlijsten {member, predecessor, event?} a lid makes (or remakes) one; event: from that set only (E91)
//	DELETE /api/leerlijsten/{member}             a lid
//	GET    /api/rust                             resting state and votes
//	POST   /api/rust/vote · DELETE /api/rust/vote a lid votes to rest (or withdraws)
//	PUT    /api/rust/directory {listed}          a lid: a resting band in the directory or not
//	POST   /api/rust/wake                        a former lid votes to wake
//	GET    /api/kroniek                          the Bandkroniek and gigs and rehearsals per month (oud-lid: while the band rests)
//	GET    /api/afspraken                        Bandafspraken
//	PUT    /api/afspraken {base, body}           a lid proposes a version
//	POST   /api/afspraken/{id}/vote {choice}     a lid: ja | nee
//	GET    /api/export                           an alias of GET /api/band/export (export.go)

func (s *server) lineupRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/departures", s.auth(s.listDepartures))
	mux.Handle("POST /api/departures", s.auth(s.startDeparture))
	mux.Handle("GET /api/departures/{id}", s.auth(s.getDeparture))
	mux.Handle("PUT /api/departures/{id}", s.auth(s.putDeparture))
	mux.Handle("PUT /api/departures/{id}/items/{song}", s.auth(s.putDepartureItem))
	mux.Handle("GET /api/departures/{id}/takeaway", s.auth(s.departureTakeaway))
	mux.Handle("POST /api/departures/{id}/finish", s.auth(s.finishDeparture))
	mux.Handle("DELETE /api/departures/{id}", s.auth(s.cancelDeparture))
	mux.Handle("GET /api/afscheid", s.auth(s.getAfscheid))
	mux.Handle("GET /api/afscheid/takeaway", s.auth(s.afscheidTakeaway))
	mux.Handle("GET /api/leerlijst", s.auth(s.getLeerlijst))
	mux.Handle("PUT /api/leerlijst/items/{song}", s.auth(s.tickLeerlijst))
	mux.Handle("PUT /api/leerlijst/share", s.auth(s.shareLeerlijst))
	mux.Handle("GET /api/leerlijsten", s.auth(s.listLeerlijsten))
	mux.Handle("GET /api/leerlijsten/liedjes", s.auth(s.learnSongOwners))
	mux.Handle("POST /api/leerlijsten", s.auth(s.makeLeerlijst))
	mux.Handle("DELETE /api/leerlijsten/{id}", s.auth(s.deleteLeerlijst))
	mux.Handle("GET /api/rust", s.auth(s.getRust))
	mux.Handle("POST /api/rust/vote", s.auth(s.voteRust))
	mux.Handle("DELETE /api/rust/vote", s.auth(s.unvoteRust))
	mux.Handle("PUT /api/rust/directory", s.auth(s.putRustDirectory))
	mux.Handle("POST /api/rust/wake", s.auth(s.wakeBand))
	mux.Handle("GET /api/kroniek", s.auth(s.getKroniek))
	mux.Handle("GET /api/afspraken", s.auth(s.getAfspraken))
	mux.Handle("PUT /api/afspraken", s.auth(s.putAfspraken))
	mux.Handle("POST /api/afspraken/{id}/vote", s.auth(s.voteAfspraken))
	mux.Handle("GET /api/export", s.auth(s.bandExport)) // the old path of the one band export (export.go)
}

// lineupChanged: tiers or the band's state changed: every page of the band
// reloads its member list and band (and re-checks its own tier).
func (s *server) lineupChanged(r *http.Request, ids ...int64) {
	m := member(r)
	for _, id := range ids {
		s.retier(r, id, false)
	}
	for _, t := range []string{"members", "band"} {
		s.hub.publish(m.Workspace.ID, liveEvent{Type: "changed", Topic: t, Path: r.URL.Path, By: m.DisplayName, Member: m.ID, Client: clientID(r)})
	}
	s.sweepPleinen(clientID(r)) // a departure or a rest can leave a plein without a moderator
}

// ---------- Overdracht ----------

func (s *server) listDepartures(w http.ResponseWriter, r *http.Request) {
	v, err := s.st.Departures(r.Context(), member(r))
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

func (s *server) startDeparture(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Member int64  `json:"member"`
		Part   string `json:"part"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	m := member(r)
	if req.Member == 0 {
		req.Member = m.ID
	}
	if req.Member != m.ID && !tierMay(m.Tier, ruleBeheer) {
		writeErr(w, http.StatusForbidden, "a lid, or the member themselves")
		return
	}
	d, err := s.st.StartDeparture(r.Context(), m, req.Member, req.Part)
	if !s.departureErr(w, err) {
		return
	}
	s.lineupChanged(r)
	writeJSON(w, http.StatusOK, d)
}

func (s *server) departureErr(w http.ResponseWriter, err error) bool {
	switch {
	case err == nil:
		return true
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not found")
	case errors.Is(err, store.ErrLastLid):
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "last_lid": true})
	case errors.Is(err, store.ErrNotLeaving), errors.Is(err, store.ErrBadChoice):
		writeErr(w, http.StatusBadRequest, err.Error())
	case errors.Is(err, store.ErrConflict):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "already done", "done": true})
	case errors.Is(err, store.ErrResting):
		writeJSON(w, http.StatusForbidden, map[string]any{"error": "this band is read-only", "readonly": true})
	default:
		serverErr(w, err)
	}
	return false
}

// departure loads {id} for the leaver or a lid (404 for anyone else).
func (s *server) departure(w http.ResponseWriter, r *http.Request) (store.Departure, bool) {
	id, ok := pathID(w, r)
	if !ok {
		return store.Departure{}, false
	}
	m := member(r)
	d, err := s.st.Departure(r.Context(), m.Workspace.ID, id)
	if err == nil && d.Member != m.ID && !tierMay(m.Tier, ruleBeheer) {
		err = store.ErrNotFound
	}
	return d, s.departureErr(w, err)
}

func (s *server) getDeparture(w http.ResponseWriter, r *http.Request) {
	if d, ok := s.departure(w, r); ok {
		writeJSON(w, http.StatusOK, d)
	}
}

func (s *server) putDeparture(w http.ResponseWriter, r *http.Request) {
	d, ok := s.departure(w, r)
	if !ok {
		return
	}
	var req struct {
		Part     *string `json:"part"`
		Afscheid *bool   `json:"afscheid"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	m := member(r)
	if req.Afscheid != nil && !tierMay(m.Tier, ruleBeheer) {
		writeErr(w, http.StatusForbidden, "the band decides the afscheidsmap (a lid)")
		return
	}
	if !s.departureErr(w, s.st.UpdateDeparture(r.Context(), m.Workspace.ID, d.ID, req.Part, req.Afscheid)) {
		return
	}
	d, err := s.st.Departure(r.Context(), m.Workspace.ID, d.ID)
	if !s.departureErr(w, err) {
		return
	}
	s.lineupChanged(r)
	writeJSON(w, http.StatusOK, d)
}

func (s *server) putDepartureItem(w http.ResponseWriter, r *http.Request) {
	d, ok := s.departure(w, r)
	if !ok {
		return
	}
	m := member(r)
	if d.Member != m.ID {
		writeErr(w, http.StatusForbidden, "the leaver chooses")
		return
	}
	song, err := strconv.ParseInt(r.PathValue("song"), 10, 64)
	if err != nil {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	var req struct {
		Choice string `json:"choice"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if !s.departureErr(w, s.st.SetDepartureChoice(r.Context(), m.Workspace.ID, d.ID, song, req.Choice)) {
		return
	}
	d, err = s.st.Departure(r.Context(), m.Workspace.ID, d.ID)
	if s.departureErr(w, err) {
		writeJSON(w, http.StatusOK, d)
	}
}

// writeTakeaway sends what a leaver takes along as a JSON download. Their
// ink (anchored to section names) and werklijst notes; never song text.
func writeTakeaway(w http.ResponseWriter, t store.Takeaway) {
	name := "meenemen-" + safeName(t.Member, "akkoord") + ".json"
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Content-Disposition", "attachment; filename*=UTF-8''"+url.PathEscape(name))
	enc := json.NewEncoder(w)
	enc.SetIndent("", "  ")
	enc.Encode(t)
}

func (s *server) departureTakeaway(w http.ResponseWriter, r *http.Request) {
	d, ok := s.departure(w, r)
	if !ok {
		return
	}
	m := member(r)
	if d.Member != m.ID {
		writeErr(w, http.StatusNotFound, "not found") // the leaver's own
		return
	}
	t, err := s.st.DepartureTakeaway(r.Context(), m.Workspace.ID, d.ID)
	if s.departureErr(w, err) {
		writeTakeaway(w, t)
	}
}

func (s *server) finishDeparture(w http.ResponseWriter, r *http.Request) {
	d, ok := s.departure(w, r)
	if !ok {
		return
	}
	var req struct {
		Afscheid *bool `json:"afscheid"`
	}
	if r.ContentLength != 0 && !readJSON(w, r, &req) {
		return
	}
	m := member(r)
	if req.Afscheid != nil && tierMay(m.Tier, ruleBeheer) {
		if !s.departureErr(w, s.st.UpdateDeparture(r.Context(), m.Workspace.ID, d.ID, nil, req.Afscheid)) {
			return
		}
	}
	d, err := s.st.FinishDeparture(r.Context(), m.Workspace.ID, d.ID)
	if !s.departureErr(w, err) {
		return
	}
	s.lineupChanged(r, d.Member)
	writeJSON(w, http.StatusOK, d)
}

func (s *server) cancelDeparture(w http.ResponseWriter, r *http.Request) {
	d, ok := s.departure(w, r)
	if !ok {
		return
	}
	if !s.departureErr(w, s.st.CancelDeparture(r.Context(), member(r).Workspace.ID, d.ID)) {
		return
	}
	s.lineupChanged(r)
	w.WriteHeader(http.StatusNoContent)
}

// ---------- oud-lid ----------

func (s *server) getAfscheid(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	if m.Tier != store.TierOudLid {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	f, err := s.st.FarewellOf(r.Context(), m)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, f)
}

func (s *server) afscheidTakeaway(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	f, err := s.st.FarewellOf(r.Context(), m)
	if err != nil || m.Tier != store.TierOudLid || f.Departure == 0 {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	t, err := s.st.DepartureTakeaway(r.Context(), m.Workspace.ID, f.Departure)
	if s.departureErr(w, err) {
		writeTakeaway(w, t)
	}
}

// ---------- Leerlijst ----------

func (s *server) getLeerlijst(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	l, err := s.st.LearnListOf(r.Context(), m.Workspace.ID, m.ID)
	if errors.Is(err, store.ErrNotFound) { // no list is an answer, not an error: null
		writeJSON(w, http.StatusOK, nil)
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, l)
}

func (s *server) tickLeerlijst(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	song, err := strconv.ParseInt(r.PathValue("song"), 10, 64)
	if err != nil {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	var req struct {
		Done bool `json:"done"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if err := s.st.TickLearn(r.Context(), m.Workspace.ID, m.ID, song, req.Done); errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not found")
		return
	} else if err != nil {
		serverErr(w, err)
		return
	}
	l, err := s.st.LearnListOf(r.Context(), m.Workspace.ID, m.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	if l.Share { // the band sees the count change; a private list tells nobody
		s.lineupChanged(r)
	}
	writeJSON(w, http.StatusOK, l)
}

func (s *server) shareLeerlijst(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	var req struct {
		On bool `json:"on"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if err := s.st.ShareLearn(r.Context(), m.Workspace.ID, m.ID, req.On); errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "no list")
		return
	} else if err != nil {
		serverErr(w, err)
		return
	}
	s.lineupChanged(r)
	writeJSON(w, http.StatusOK, map[string]any{"share": req.On})
}

func (s *server) listLeerlijsten(w http.ResponseWriter, r *http.Request) {
	v, err := s.st.LearnLists(r.Context(), member(r))
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

func (s *server) learnSongOwners(w http.ResponseWriter, r *http.Request) {
	v, err := s.st.LearnSongOwners(r.Context(), member(r).Workspace.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

func (s *server) makeLeerlijst(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Member      int64  `json:"member"`
		Predecessor int64  `json:"predecessor"`
		Event       int64  `json:"event"` // E91: from this event's set only
		Song        *int64 `json:"song"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.Song != nil {
		added, err := s.st.AssignLearnSong(r.Context(), member(r), req.Member, *req.Song)
		if err != nil {
			if errors.Is(err, store.ErrNotFound) {
				writeErr(w, 404, "unknown song or member")
			} else {
				serverErr(w, err)
			}
			return
		}
		if added { // the member's bell (and push or mail), named for the list's gig
			if l, err := s.st.LearnListOf(r.Context(), member(r).Workspace.ID, req.Member); err == nil {
				s.pingNotices(r, s.st.NotifyLearn(r.Context(), member(r), req.Member, 1, false, l.Event, l.EventDay))
			}
		}
		s.lineupChanged(r)
		w.WriteHeader(http.StatusNoContent)
		return
	}
	l, err := s.st.MakeLearnList(r.Context(), member(r), req.Member, req.Predecessor, req.Event)
	switch {
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not found")
		return
	case errors.Is(err, store.ErrTier):
		writeErr(w, http.StatusBadRequest, "a Leerlijst is for a lid or invaller")
		return
	case errors.Is(err, store.ErrNoSet):
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "no_set": true})
		return
	case err != nil:
		serverErr(w, err)
		return
	}
	s.pingNotices(r, s.st.NotifyLearn(r.Context(), member(r), req.Member, l.Total, true, l.Event, l.EventDay))
	s.lineupChanged(r)
	l.Items = nil // the newcomer's own; the lid sees the outline
	if !l.Share {
		l.Done = nil
	}
	writeJSON(w, http.StatusOK, l)
}

func (s *server) deleteLeerlijst(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	if err := s.st.DeleteLearnList(r.Context(), member(r).Workspace.ID, id); err != nil {
		storeErr(w, err) // no list for that member in this band: 404, and no change to announce
		return
	}
	s.lineupChanged(r)
	w.WriteHeader(http.StatusNoContent)
}

// ---------- Rustend and Wekken ----------

func (s *server) getRust(w http.ResponseWriter, r *http.Request) {
	st, err := s.st.RestStateOf(r.Context(), member(r))
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, st)
}

func (s *server) voteRust(w http.ResponseWriter, r *http.Request) {
	rested, err := s.st.VoteRest(r.Context(), member(r))
	switch {
	case errors.Is(err, store.ErrResting):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "the band is already read-only", "readonly": true})
		return
	case errors.Is(err, store.ErrForbidden):
		writeErr(w, http.StatusForbidden, "the lids decide")
		return
	case err != nil:
		serverErr(w, err)
		return
	}
	s.lineupChanged(r)
	s.getRustAs(w, r, rested)
}

func (s *server) getRustAs(w http.ResponseWriter, r *http.Request, changed bool) {
	st, err := s.st.RestStateOf(r.Context(), member(r))
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"state": st, "changed": changed})
}

func (s *server) unvoteRust(w http.ResponseWriter, r *http.Request) {
	if err := s.st.UnvoteRest(r.Context(), member(r)); err != nil {
		serverErr(w, err)
		return
	}
	s.lineupChanged(r)
	s.getRustAs(w, r, false)
}

func (s *server) putRustDirectory(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Listed bool `json:"listed"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if err := s.st.SetRestHidden(r.Context(), member(r).Workspace.ID, !req.Listed); errors.Is(err, store.ErrNotResting) {
		writeErr(w, http.StatusConflict, "the band is not resting")
		return
	} else if err != nil {
		serverErr(w, err)
		return
	}
	s.lineupChanged(r)
	s.getRustAs(w, r, false)
}

func (s *server) wakeBand(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	woke, voters, err := s.st.VoteWake(r.Context(), m)
	switch {
	case errors.Is(err, store.ErrNotResting):
		writeErr(w, http.StatusConflict, "the band is not resting")
		return
	case errors.Is(err, store.ErrClosing):
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "closing": true})
		return
	case errors.Is(err, store.ErrForbidden):
		writeErr(w, http.StatusForbidden, "former lids wake the band")
		return
	case err != nil:
		serverErr(w, err)
		return
	}
	if woke {
		ms, _ := s.st.Members(r.Context(), m.Workspace.ID)
		ids := make([]int64, 0, len(ms))
		for _, x := range ms {
			ids = append(ids, x.ID)
		}
		s.lineupChanged(r, ids...)
		s.announceWake(r, voters)
	} else {
		s.lineupChanged(r)
	}
	s.getRustAs(w, r, woke)
}

// announceWake tells the band in its first band channel (Algemeen): the
// others see it unread, with a notice of the channel as for any message.
func (s *server) announceWake(r *http.Request, voters []string) {
	ctx := r.Context()
	m := member(r)
	if t, err := s.st.TierOf(ctx, m.ID); err == nil {
		m.Tier = t
	}
	var conv int64
	if err := s.st.DB.QueryRowContext(ctx, `SELECT id FROM conversations WHERE workspace_id = ? AND scope = 'band' AND kind = 'channel' AND archived_at IS NULL ORDER BY id LIMIT 1`, m.Workspace.ID).Scan(&conv); err != nil {
		return
	}
	text := "De band is wakker! Gewekt door " + strings.Join(voters, " en ") + ". Alles is weer te wijzigen; iedereen heeft zijn plek terug."
	if _, err := s.st.AddMessage(ctx, m, store.Message{Conv: conv, Body: text}); err != nil {
		return
	}
	s.hub.publish(m.Workspace.ID, liveEvent{Type: "changed", Topic: "talk", Path: fmt.Sprintf("/api/convs/%d/messages", conv), By: m.DisplayName, Member: m.ID})
}

// ---------- Bandkroniek ----------

func (s *server) getKroniek(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	if m.Tier == store.TierOudLid && !s.st.Resting(r.Context(), m.Workspace.ID) {
		writeErr(w, http.StatusForbidden, "not for your tier") // an oud-lid reads the chronicle of a resting band
		return
	}
	v, err := s.st.Kroniek(r.Context(), m.Workspace.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	months, err := s.st.KroniekMonths(r.Context(), m.Workspace.ID, 12)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"band": m.Workspace.Name, "entries": v, "months": months, "resting": s.st.Resting(r.Context(), m.Workspace.ID)})
}

// ---------- Bandafspraken ----------

func (s *server) getAfspraken(w http.ResponseWriter, r *http.Request) {
	v, err := s.st.AgreementsOf(r.Context(), member(r))
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

func (s *server) putAfspraken(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Base int64  `json:"base"`
		Body string `json:"body"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	m := member(r)
	err := s.st.ProposeAgreement(r.Context(), m, req.Base, req.Body)
	switch {
	case errors.Is(err, store.ErrStale):
		cur, _ := s.st.AgreementsOf(r.Context(), m)
		writeJSON(w, http.StatusConflict, map[string]any{"error": "stale", "current": cur})
		return
	case errors.Is(err, store.ErrBadChoice):
		writeErr(w, http.StatusBadRequest, "empty or too long")
		return
	case errors.Is(err, store.ErrForbidden):
		writeErr(w, http.StatusForbidden, "the lids decide")
		return
	case err != nil:
		serverErr(w, err)
		return
	}
	s.lineupChanged(r)
	s.getAfspraken(w, r)
}

func (s *server) voteAfspraken(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Choice string `json:"choice"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	err := s.st.VoteAgreement(r.Context(), member(r), id, req.Choice)
	switch {
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not the newest version")
		return
	case errors.Is(err, store.ErrBadChoice):
		writeErr(w, http.StatusBadRequest, "ja or nee")
		return
	case errors.Is(err, store.ErrConflict):
		writeErr(w, http.StatusConflict, "already decided")
		return
	case errors.Is(err, store.ErrForbidden):
		writeErr(w, http.StatusForbidden, "the lids decide")
		return
	case err != nil:
		serverErr(w, err)
		return
	}
	s.lineupChanged(r)
	s.getAfspraken(w, r)
}

// ---------- the band export ----------

// safeName makes a file name part from s (letters, digits, - and _).
func safeName(s, def string) string {
	var b strings.Builder
	dash := false
	for _, c := range strings.ToLower(s) {
		ok := c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c > 127 && c != 0xfffd
		if ok {
			b.WriteRune(c)
			dash = false
		} else if !dash && b.Len() > 0 {
			b.WriteByte('-')
			dash = true
		}
		if b.Len() > 60 {
			break
		}
	}
	out := strings.Trim(b.String(), "-")
	if out == "" {
		return def
	}
	return out
}

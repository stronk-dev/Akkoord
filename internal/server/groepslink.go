package server

// The same group link for a date and a vote (G22, UX §4bb). A date's Delen
// (E11) hands the group chat a link to /prik/a{id}-…: the date's one-date
// page in prik.go (prikDateView), answered with the planner's statuses. An
// open song proposal's Delen hands it /stemmen/{id}-…: one row per lid with
// the app's own choices (ja, nee, maakt niet uit). Both work without sign-in,
// anyone fills in for anyone, a signed-in lid is known (own row first, door
// … on someone else's), anyone else is via de groepslink, an own answer asks
// first. The vote page shows the proposal's title and artist only: never its
// link, messages, the band or songs. Nothing is stored for either link
// (store/grouplink.go); a read-only band reads without answering (S46).

import (
	"errors"
	"html/template"
	"net/http"
	"strconv"
	"strings"

	"github.com/stronk-dev/akkoord/internal/store"
)

func (s *server) groupLinkRoutes(mux *http.ServeMux, limits *attempts) {
	mux.Handle("GET /api/planner/events/{id}/link", s.auth(s.eventGroupLink))
	mux.Handle("GET /api/threads/{id}/link", s.auth(s.voteGroupLink))
	mux.HandleFunc("GET /stemmen/{token}", limits.limit(s.stemPage))
	mux.HandleFunc("POST /stemmen/{token}", limits.limit(s.stemTap))
}

// eventGroupLink: the date's group link, for Delen. Reads only: the token
// is derived, nothing is written.
func (s *server) eventGroupLink(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	tok, err := s.st.EventLink(r.Context(), member(r), id)
	if err != nil {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"link": "/prik/" + tok})
}

// voteGroupLink: an open song proposal's group link, for Delen.
func (s *server) voteGroupLink(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	tok, err := s.st.VoteLink(r.Context(), member(r), id)
	if err != nil {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"link": "/stemmen/" + tok})
}

func init() {
	for k, v := range map[string][4]string{
		"stem.title":      {"Stemmen", "Vote", "Abstimmen", "Voter"},
		"stem.add":        {"%s erbij?", "Add %s?", "%s dazu?", "On ajoute %s ?"},
		"stem.drop":       {"%s eruit?", "Drop %s?", "%s raus?", "On retire %s ?"},
		"stem.addSub":     {"Voorstel om toe te voegen", "Proposal to add", "Vorschlag zum Aufnehmen", "Proposition d’ajout"},
		"stem.dropSub":    {"Voorstel om te schrappen", "Proposal to drop", "Vorschlag zum Streichen", "Proposition de retrait"},
		"stem.ja":         {"Ja", "Yes", "Ja", "Oui"},
		"stem.nee":        {"Nee", "No", "Nein", "Non"},
		"stem.neutraal":   {"Maakt niet uit", "Don’t mind", "Egal", "Peu importe"},
		"stem.count":      {"%d van %d gestemd", "%d of %d voted", "%d von %d abgestimmt", "%d sur %d ont voté"},
		"stem.tally":      {"%s · %d ja · %d nee · %d maakt niet uit", "%s · %d yes · %d no · %d don’t mind", "%s · %d ja · %d nein · %d egal", "%s · %d oui · %d non · %d peu importe"},
		"stem.open":       {"Open", "Open", "Offen", "Ouvert"},
		"stem.aangenomen": {"Aangenomen", "Accepted", "Angenommen", "Accepté"},
		"stem.verworpen":  {"Verworpen", "Rejected", "Abgelehnt", "Rejeté"},
		"stem.howto":      {"Tik op een stem. Je mag ook voor een bandgenoot stemmen.", "Tap a vote. You may vote for a bandmate too.", "Tippe eine Stimme an. Du darfst auch für jemand aus der Band abstimmen.", "Touche un vote. Tu peux aussi voter pour un membre du groupe."},
		"stem.own":        {"%s stemde zelf. Toch wijzigen?", "%s voted themselves. Change it anyway?", "%s hat selbst abgestimmt. Trotzdem ändern?", "%s a voté elle-même ou lui-même. Modifier quand même ?"},
		"stem.private":    {"Alleen dit voorstel en voornamen staan hier, niets anders van de band.", "Only this proposal and first names are here, nothing else of the band.", "Hier stehen nur dieser Vorschlag und Vornamen, sonst nichts von der Band.", "Seuls cette proposition et ces prénoms sont ici, rien d’autre du groupe."},
		"stem.goneWhy":    {"Het voorstel is afgesloten. Kijk in de groepsapp of in de app.", "The proposal is closed. Check the group chat or the app.", "Der Vorschlag ist abgeschlossen. Schau in den Gruppenchat oder die App.", "La proposition est close. Regarde le groupe ou l’application."},
	} {
		noticePhrases[k] = v
	}
}

func (s *server) stemGone(w http.ResponseWriter, r *http.Request) {
	l, lang := s.prikLanguage(r)
	renderPrik(w, http.StatusNotFound, prikData{Lang: noticeCodes[l], Title: l.line("stem.title"), Nonce: prikNonce(), Gone: true,
		GoneTitle: l.line("prik.gone"), GoneWhy: l.line("stem.goneWhy"), Card: template.HTML(appCardMeta(s.baseURL(r), lang, "stem"))})
}

// stemFiller: who votes through the link: a signed-in lid of the band is
// themselves; anyone else -1 (via de groepslink), never asked (S43).
func (s *server) stemFiller(r *http.Request, g store.VoteGrid) (int64, bool) {
	if c, err := r.Cookie(sessionCookie); err == nil {
		if id := s.st.RoundSessionLid(r.Context(), c.Value, g.Band()); id != 0 && g.IsLid(id) {
			return id, true
		}
	}
	return -1, false
}

// stemView builds the vote page. pending: a tap waiting for Toch wijzigen.
func (s *server) stemView(r *http.Request, g store.VoteGrid, confirm, pending, saved string) prikData {
	l, lang := s.prikLanguage(r)
	filler, signedIn := s.stemFiller(r, g)
	d := prikData{Lang: noticeCodes[l], Nonce: prikNonce(), Action: "/stemmen/" + r.PathValue("token"), Single: true,
		Card: template.HTML(appCardMeta(s.baseURL(r), lang, "stem")), Howto: l.line("stem.howto"), Private: l.line("stem.private"),
		Confirm: confirm, Pending: pending, Yes: l.line("prik.yes"), No: l.line("prik.no"), Saved: saved}
	if why := s.prikPaused(r, g.Band()); why != "" {
		d.Paused, d.PausedTitle, d.PausedWhy = true, l.line("prik.pausedTitle"), l.line("prik.paused."+why)
	}
	d.Fixed = d.Paused
	sub := []string{l.line("stem.addSub")}
	d.Title = l.line("stem.add", g.Title)
	if g.Kind == store.KindDrop {
		d.Title, sub[0] = l.line("stem.drop", g.Title), l.line("stem.dropSub")
	}
	if g.Artist != "" {
		sub = append(sub, g.Artist)
	}
	d.Sub = strings.Join(sub, " · ")
	votes := map[int64]store.ThreadVote{}
	cnt := map[string]int{}
	for _, v := range g.Votes {
		votes[v.Member] = v
		cnt[v.Choice]++
	}
	for _, m := range g.Members {
		id := strconv.FormatInt(m.ID, 10)
		row := prikRow{ID: m.ID, Name: m.Name, Me: signedIn && m.ID == filler}
		if row.Me {
			row.Note = " (" + l.line("prik.you") + ")"
		}
		v, ok := votes[m.ID]
		if ok {
			row.Mark = prikNote(l, false, v.By, v.ByName)
		}
		for _, c := range store.Choices {
			ch := prikChoice{Value: id + ":0:" + c, Label: l.line("stem." + c), Cls: c, On: ok && v.Choice == c}
			ch.Aria = m.Name + ": " + ch.Label
			if ch.On {
				ch.Value = id + ":0:"
				ch.Aria += " (" + row.Mark + "), " + l.line("prik.clear")
			}
			row.Choices = append(row.Choices, ch)
		}
		if row.Me {
			d.Rows = append([]prikRow{row}, d.Rows...)
		} else {
			d.Rows = append(d.Rows, row)
		}
	}
	d.Count = l.line("stem.count", len(g.Votes), len(g.Members))
	// Silence counts nothing on a vote too (band leader's decision, 23 Dec 2026).
	d.Silence = l.line("stem.tally", l.line("stem."+g.Result), cnt["ja"], cnt["nee"], cnt["neutraal"]) + " · " + l.line("prik.silence")
	return d
}

func (s *server) stemOwnLine(r *http.Request, g store.VoteGrid, cel string) string {
	l, _ := s.prikLanguage(r)
	id, _ := strconv.ParseInt(strings.Split(cel, ":")[0], 10, 64)
	for _, m := range g.Members {
		if m.ID == id {
			return l.line("stem.own", m.Name)
		}
	}
	return ""
}

// stemPage: the vote page. Reads only, whatever the query: ?bevestig=…
// asks Toch wijzigen (the no-script step of a tap on an own vote).
func (s *server) stemPage(w http.ResponseWriter, r *http.Request) {
	g, _, err := s.st.VoteByToken(r.Context(), r.PathValue("token"))
	if err != nil {
		s.stemGone(w, r)
		return
	}
	pending, confirm := "", ""
	if v := r.URL.Query().Get("bevestig"); validCel(v) && s.prikPaused(r, g.Band()) == "" {
		pending, confirm = v, s.stemOwnLine(r, g, v)
	}
	renderPrik(w, http.StatusOK, s.stemView(r, g, confirm, pending, ""))
}

// stemTap: a vote. Field cel "<member>:0:<choice>" ("" takes it back),
// force (Toch wijzigen). As prikTap: without script a redirect back, with
// it (X-Prik) the page itself.
func (s *server) stemTap(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 4096)
	r.ParseForm()
	token := r.PathValue("token")
	if !sameOrigin(r) {
		s.stemGone(w, r)
		return
	}
	g, ws, err := s.st.VoteByToken(r.Context(), token)
	if err != nil {
		s.stemGone(w, r)
		return
	}
	script := r.Header.Get("X-Prik") == "1"
	back := "/stemmen/" + token
	show := func(confirm, pending, saved string) {
		if script {
			if g2, _, err := s.st.VoteByToken(r.Context(), token); err == nil {
				g = g2
			}
			renderPrik(w, http.StatusOK, s.stemView(r, g, confirm, pending, saved))
			return
		}
		u := back
		if confirm != "" {
			u += "?bevestig=" + pending
		}
		http.Redirect(w, r, u, http.StatusSeeOther)
	}
	if s.prikPaused(r, ws) != "" {
		s.refusedPage(w, r, s.stemView(r, g, "", "", ""), "")
		return
	}
	cel := ""
	if v := r.PostForm["cel"]; len(v) > 0 {
		cel = v[len(v)-1]
	}
	parts := strings.Split(cel, ":")
	if !validCel(cel) || len(parts) != 3 {
		show("", "", "")
		return
	}
	filler, _ := s.stemFiller(r, g)
	target, _ := strconv.ParseInt(parts[0], 10, 64)
	err = s.st.SetVoteFor(r.Context(), g, filler, target, parts[2], r.PostForm.Get("force") == "1")
	l, _ := s.prikLanguage(r)
	switch {
	case errors.Is(err, store.ErrOwnAnswer):
		show(s.stemOwnLine(r, g, cel), cel, "")
	case errors.Is(err, store.ErrNotFound), errors.Is(err, store.ErrConflict):
		show("", "", "")
	case errors.Is(err, store.ErrRoundClosed):
		s.stemGone(w, r)
	case err != nil:
		serverErr(w, err)
	default:
		// Open Overleg views of the band's lids reload the proposal.
		s.hub.publishTo(ws, liveEvent{Type: "changed", Topic: "talk", Path: "/api/convs/" + strconv.FormatInt(g.ID, 10)}, g.IsLid)
		show("", "", l.line("prik.saved"))
	}
}

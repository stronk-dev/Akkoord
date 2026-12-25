package server

// Datum prikken with one group link (G18, UX §4bb). The app side: a lid
// saves a round (the subset of dates the share form's filters left), every
// lid sees its card and grid, chooses, and with a deadline extends or stops
// it. The link side, /prik/{token}: the round's grid without sign-in,
// server-rendered so it works without JavaScript; a small script only saves
// a tap without reloading. Anyone holding the link fills in anyone's row
// (band leader's decision, 23 Dec 2026: no trust machinery for this kind of
// coordination). A tap answers at once, with no name question in front of
// the passive member (S43): a signed-in lid is known (their own row first,
// door … on someone else's), anyone else is via de groepslink. The page
// shows the round's dates, first names and marks: never the band's name,
// songs, lyrics, notes or other dates (hard rule 1). GET never writes; the
// generic preview card.

import (
	"crypto/rand"
	"encoding/base64"
	"errors"
	"html/template"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/stronk-dev/akkoord/internal/invite"
	"github.com/stronk-dev/akkoord/internal/store"
)

func (s *server) prikRoutes(mux *http.ServeMux, limits *attempts) {
	mux.Handle("GET /api/planner/rounds", s.auth(s.listRounds))
	mux.Handle("POST /api/planner/rounds", s.auth(s.createRound))
	mux.Handle("PUT /api/planner/rounds/{id}/cells", s.auth(s.putRoundCell))
	mux.Handle("POST /api/planner/rounds/{id}/extend", s.auth(s.extendRound))
	mux.Handle("POST /api/planner/rounds/{id}/personal", s.auth(s.personalRoundLink))
	mux.Handle("POST /api/planner/rounds/{id}/stop", s.auth(s.stopRound))
	mux.Handle("POST /api/planner/rounds/{id}/choose", s.auth(s.chooseRound))
	mux.Handle("POST /api/planner/rounds/{id}/narrow", s.auth(s.narrowRound))
	mux.Handle("POST /api/planner/events/{id}/prik", s.auth(s.proposalToRound))
	s.convertProposals()
	mux.HandleFunc("GET /prik/{token}", limits.limit(s.prikPage))
	mux.HandleFunc("POST /prik/{token}", limits.limit(s.prikTap))
	s.groupLinkRoutes(mux, limits) // G22: a date's and a vote's group link (groepslink.go)
}

// ---------- the app ----------

type roundOut struct {
	store.RoundGrid
	Link string `json:"link"` // /prik/{token}
}

func (s *server) roundOut(r *http.Request, g store.RoundGrid) roundOut {
	tok, _ := s.st.RoundLink(r.Context(), member(r), g.ID)
	return roundOut{g, "/prik/" + tok}
}

func roundErr(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not found")
	case errors.Is(err, store.ErrConflict):
		writeErr(w, http.StatusBadRequest, "bad round")
	case errors.Is(err, store.ErrOwnAnswer):
		writeErr(w, http.StatusConflict, "own answer")
	case errors.Is(err, store.ErrRoundClosed):
		writeErr(w, http.StatusGone, "round closed")
	default:
		serverErr(w, err)
	}
}

func (s *server) listRounds(w http.ResponseWriter, r *http.Request) {
	gs, err := s.st.Rounds(r.Context(), member(r))
	if err != nil {
		serverErr(w, err)
		return
	}
	out := []roundOut{}
	for _, g := range gs {
		out = append(out, s.roundOut(r, g))
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *server) createRound(w http.ResponseWriter, r *http.Request) {
	var in store.Round
	if !readJSON(w, r, &in) {
		return
	}
	round, _, err := s.st.CreateRound(r.Context(), member(r), in)
	if err != nil {
		roundErr(w, err)
		return
	}
	g, err := s.st.RoundOf(r.Context(), member(r), round.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	s.roundChanged(r, member(r).Workspace.ID)
	writeJSON(w, http.StatusCreated, s.roundOut(r, g))
}

// roundChanged: open planners of the band reload (answers and the card).
func (s *server) roundChanged(r *http.Request, ws int64) {
	by := ""
	var id int64
	if m, ok := r.Context().Value(ctxKey{}).(store.Member); ok {
		by, id = m.DisplayName, m.ID
	}
	s.hub.publishTo(ws, liveEvent{Type: "changed", Topic: "planner", Path: "/api/planner/availability", By: by, Member: id}, nil)
}

// putRoundCell: the grid in the app, filled in by the signed-in lid.
func (s *server) putRoundCell(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var in struct {
		Member int64  `json:"member"`
		Option int64  `json:"option"`
		Answer string `json:"answer"`
		All    bool   `json:"all"` // Alles kan: every date of the row
		Force  bool   `json:"force"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	m := member(r)
	g, err := s.st.RoundOf(r.Context(), m, id)
	if err != nil {
		roundErr(w, err)
		return
	}
	if !g.IsRoundLid(m.ID) {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	if in.All {
		err = s.allCan(r, g, m.ID, in.Member, in.Force)
	} else {
		err = s.st.SetRoundCell(r.Context(), g, m.ID, in.Member, in.Option, in.Answer, in.Force)
	}
	if err != nil {
		roundErr(w, err)
		return
	}
	s.roundChanged(r, m.Workspace.ID)
	w.WriteHeader(http.StatusNoContent)
}

// allCan: Alles kan on a row. A date where the member answered themselves
// is left as it is unless force; ErrOwnAnswer when one was skipped.
func (s *server) allCan(r *http.Request, g store.RoundGrid, filler, target int64, force bool) error {
	skipped := false
	for _, o := range g.Options {
		err := s.st.SetRoundCell(r.Context(), g, filler, target, o.ID, "kan", force)
		if errors.Is(err, store.ErrOwnAnswer) {
			skipped = true
			continue
		}
		if err != nil {
			return err
		}
	}
	if skipped {
		return store.ErrOwnAnswer
	}
	return nil
}

func (s *server) extendRound(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var in struct {
		Deadline string `json:"deadline"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	if err := s.st.ExtendRound(r.Context(), member(r), id, in.Deadline); err != nil {
		roundErr(w, err)
		return
	}
	s.roundChanged(r, member(r).Workspace.ID)
	w.WriteHeader(http.StatusNoContent)
}

// personalRoundLink: a personal link for one lid (the same round on their
// row; what they fill in there is their own answer).
func (s *server) personalRoundLink(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var in struct {
		Member int64 `json:"member"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	tok, err := s.st.PersonalLink(r.Context(), member(r), id, in.Member)
	if err != nil {
		roundErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"link": "/prik/" + tok})
}

func (s *server) stopRound(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	if err := s.st.StopRound(r.Context(), member(r), id); err != nil {
		roundErr(w, err)
		return
	}
	s.roundChanged(r, member(r).Workspace.ID)
	w.WriteHeader(http.StatusNoContent)
}

// chooseRound: Kiezen, after the app planned the date with the planner's
// own create (POST /api/planner/events, which asks and pings as always).
func (s *server) chooseRound(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var in struct {
		Event int64 `json:"event"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	if err := s.st.ChooseRound(r.Context(), member(r), id, in.Event); err != nil {
		roundErr(w, err)
		return
	}
	s.roundChanged(r, member(r).Workspace.ID)
	w.WriteHeader(http.StatusNoContent)
}

// narrowRound: Opnieuw delen (G19). keep: the round's date ids that are
// shared again; the others leave the round. Answers stay in the planner.
// Returns the round as it is now, for the re-paste.
func (s *server) narrowRound(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var in struct {
		Keep []int64 `json:"keep"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	m := member(r)
	if err := s.st.NarrowRound(r.Context(), m, id, in.Keep); err != nil {
		roundErr(w, err)
		return
	}
	g, err := s.st.RoundOf(r.Context(), m, id)
	if err != nil {
		roundErr(w, err)
		return
	}
	s.roundChanged(r, m.Workspace.ID)
	writeJSON(w, http.StatusOK, s.roundOut(r, g))
}

// ---------- the group link ----------

func init() {
	for k, v := range map[string][4]string{
		"prik.title":     {"Datum prikken", "Pick a date", "Termin finden", "Choisir une date"},
		"prik.before":    {"vóór %s", "before %s", "bis %s", "avant le %s"},
		"prik.count":     {"%d van %d ingevuld", "%d of %d filled in", "%d von %d ausgefüllt", "%d sur %d ont répondu"},
		"prik.silence":   {"Geen antwoord telt niet mee.", "No answer doesn’t count.", "Keine Antwort zählt nicht.", "Sans réponse, ça ne compte pas."},
		"prik.howto":     {"Tik op een vakje: kan, misschien, kan niet, leeg. Je mag ook voor een bandgenoot invullen.", "Tap a box: can, maybe, can’t, empty. You may fill in for a bandmate too.", "Tippe auf ein Feld: kann, vielleicht, kann nicht, leer. Du darfst auch für jemand aus der Band eintragen.", "Touche une case : oui, peut-être, non, vide. Tu peux aussi répondre pour un membre du groupe."},
		"prik.howtoSelf": {"Tik op een vakje: kan, misschien, kan niet, leeg.", "Tap a box: can, maybe, can’t, empty.", "Tippe auf ein Feld: kann, vielleicht, kann nicht, leer.", "Touche une case : oui, peut-être, non, vide."},
		"prik.allCan":    {"Alles kan", "All fine", "Alles geht", "Tout me va"},
		"prik.self":      {"zelf", "self", "selbst", "soi-même"},
		"prik.by":        {"door %s", "by %s", "von %s", "par %s"},
		"prik.viaLink":   {"via de groepslink", "via the group link", "über den Gruppenlink", "via le lien du groupe"},
		"prik.weekly":    {"vast", "weekly", "fest", "habituel"},
		// M22: a standing answer older than six weeks is asked again, never counted as said.
		"prik.weeklyAsk": {"vast · nog?", "weekly · still?", "fest · noch?", "habituel · toujours ?"},
		"prik.weeklyOld": {"vast antwoord was %s, %d weken geleden: klopt het nog?", "standing answer was %s, %d weeks ago: still right?", "feste Antwort war %s, vor %d Wochen: stimmt das noch?", "réponse habituelle : %s, il y a %d semaines. C’est toujours bon ?"},
		"prik.you":       {"jij", "you", "du", "toi"},
		"prik.ownTitle":  {"%s vulde dit zelf in. Toch wijzigen?", "%s filled this in themselves. Change it anyway?", "%s hat das selbst eingetragen. Trotzdem ändern?", "%s a répondu elle-même ou lui-même. Modifier quand même ?"},
		"prik.yes":       {"Toch wijzigen", "Change anyway", "Trotzdem ändern", "Modifier quand même"},
		"prik.no":        {"Laat staan", "Leave it", "Lassen", "Laisser"},
		"prik.saved":     {"Opgeslagen", "Saved", "Gespeichert", "Enregistré"},
		"prik.closed":    {"De keuze volgt. Invullen kan niet meer.", "The choice is coming. Answers are closed.", "Die Wahl folgt. Eintragen geht nicht mehr.", "Le choix arrive. Les réponses sont closes."},
		"prik.privacy":   {"Privacy", "Privacy", "Datenschutz", "Confidentialité"},
		"prik.gone":      {"Deze link werkt niet meer", "This link no longer works", "Dieser Link funktioniert nicht mehr", "Ce lien ne fonctionne plus"},
		"prik.goneWhy":   {"De datum is gekozen of de ronde is gestopt. Kijk in de groepsapp of in de agenda.", "The date was chosen or the round stopped. Check the group chat or the calendar.", "Der Termin ist gewählt oder die Runde beendet. Schau in den Gruppenchat oder den Kalender.", "La date est choisie ou le tour est arrêté. Regarde le groupe ou l’agenda."},
		"prik.private":   {"Alleen deze data en voornamen staan hier, niets anders van de band.", "Only these dates and first names are here, nothing else of the band.", "Hier stehen nur diese Termine und Vornamen, sonst nichts von der Band.", "Seules ces dates et ces prénoms sont ici, rien d’autre du groupe."},
		"prik.next":      {"tik: %s", "tap: %s", "tippen: %s", "toucher : %s"},
		"prik.kan":       {"kan", "can", "kann", "oui"},
		"prik.misschien": {"misschien", "maybe", "vielleicht", "peut-être"},
		"prik.niet":      {"kan niet", "can’t", "kann nicht", "non"},
		"prik.empty":     {"nog geen antwoord", "no answer yet", "noch keine Antwort", "pas encore de réponse"},
		"prik.repetitie": {"Repetitie", "Rehearsal", "Probe", "Répétition"},
		"prik.optreden":  {"Optreden", "Gig", "Auftritt", "Concert"},
		// S46: the band is read-only; the link reads, takes no answer, and says why.
		"prik.pausedTitle":     {"Invullen kan nu even niet", "Answering is paused", "Eintragen geht gerade nicht", "Impossible de répondre pour l’instant"},
		"prik.paused.move":     {"De band verhuist naar een andere server. Tot dat klaar is, kun je hier alleen kijken.", "The band is moving to another server. Until that is done, you can only look here.", "Die Band zieht auf einen anderen Server um. Bis das erledigt ist, kannst du hier nur schauen.", "Le groupe déménage vers un autre serveur. En attendant, tu peux seulement consulter."},
		"prik.paused.rustend":  {"De band rust. Je kunt hier alleen kijken.", "The band is resting. You can only look here.", "Die Band pausiert. Du kannst hier nur schauen.", "Le groupe fait une pause. Tu peux seulement consulter."},
		"prik.paused.opheffen": {"De band wordt opgeheven. Je kunt hier alleen kijken.", "The band is being closed. You can only look here.", "Die Band wird aufgelöst. Du kannst hier nur schauen.", "Le groupe va être dissous. Tu peux seulement consulter."},
		"prik.paused.shutdown": {"Deze server stopt. Je kunt hier alleen kijken.", "This server is shutting down. You can only look here.", "Dieser Server wird abgeschaltet. Du kannst hier nur schauen.", "Ce serveur va s’arrêter. Tu peux seulement consulter."},
		"prik.paused.readonly": {"De band is alleen-lezen. Je kunt hier alleen kijken.", "The band is read-only. You can only look here.", "Die Band ist schreibgeschützt. Du kannst hier nur schauen.", "Le groupe est en lecture seule. Tu peux seulement consulter."},
		"prik.notSaved":        {"Je antwoord is niet opgeslagen.", "Your answer was not saved.", "Deine Antwort wurde nicht gespeichert.", "Ta réponse n’a pas été enregistrée."},
		// G22: a date's group link, one date with three answers per row.
		"prik.comeYou":        {"Kom je?", "Are you coming?", "Kommst du?", "Tu viens ?"},
		"prik.canYou":         {"Kun je?", "Can you make it?", "Kannst du?", "Tu peux ?"},
		"prik.offer.optie":    {"Optie: nog niet bevestigd", "Option: not confirmed yet", "Option: noch nicht bestätigt", "Option : pas encore confirmé"},
		"prik.offer.voorstel": {"Voorstel: nog niet bevestigd", "Proposal: not confirmed yet", "Vorschlag: noch nicht bestätigt", "Proposition : pas encore confirmée"},
		"prik.howtoOne":       {"Tik op je antwoord. Je mag ook voor een bandgenoot invullen.", "Tap your answer. You may fill in for a bandmate too.", "Tippe deine Antwort an. Du darfst auch für jemand aus der Band eintragen.", "Touche ta réponse. Tu peux aussi répondre pour un membre du groupe."},
		"prik.howtoOneSelf":   {"Tik op je antwoord.", "Tap your answer.", "Tippe deine Antwort an.", "Touche ta réponse."},
		"prik.goneCancelled":  {"Deze afspraak gaat niet door. Kijk in de groepsapp of in de agenda.", "This date is off. Check the group chat or the calendar.", "Dieser Termin fällt aus. Schau in den Gruppenchat oder den Kalender.", "Ce rendez-vous est annulé. Regarde le groupe ou l’agenda."},
		"prik.gonePast":       {"Deze datum is voorbij.", "This date has passed.", "Dieser Termin ist vorbei.", "Cette date est passée."},
		"prik.clear":          {"tik nog eens: leeg", "tap again: empty", "nochmal tippen: leer", "toucher encore : vide"},
		"prik.privateOne":     {"Alleen deze datum en voornamen staan hier, niets anders van de band.", "Only this date and first names are here, nothing else of the band.", "Hier stehen nur dieser Termin und Vornamen, sonst nichts von der Band.", "Seuls cette date et ces prénoms sont ici, rien d’autre du groupe."},
	} {
		noticePhrases[k] = v
	}
}

// nextAnswer: the planner's own cycle (quorum.ts nextAnswer): no answer →
// kan → misschien → kan niet → no answer.
func nextAnswer(a string) string {
	switch a {
	case "":
		return "kan"
	case "kan":
		return "misschien"
	case "misschien":
		return "niet"
	}
	return ""
}

var prikMarks = map[string]string{"kan": "✓", "misschien": "?", "niet": "✗", "": "–"}

type prikCol struct{ Letter, Day, Month, Part, Label string }

type prikCell struct {
	Answer, Mark, Note, Value, Aria string
}

type prikRow struct {
	ID         int64
	Name, Note string
	Me         bool
	Cells      []prikCell
	AllValue   string
	// One date or a vote (G22): the row's answers as buttons, and the mark
	// of who gave the current one (zelf, door …, via de groepslink).
	Mark    string
	Choices []prikChoice
}

// prikChoice: one answer button of a row on a one-date or vote page. On:
// the current answer (its value takes it back).
type prikChoice struct {
	Value, Label, Cls, Aria string
	On                      bool
}

type prikData struct {
	Lang, Title, Sub, Count, Silence, Howto, Private string
	Card                                             template.HTML
	Nonce, Action                                    string
	Closed                                           bool
	ClosedLine                                       string
	Paused                                           bool   // the band is read-only (S46): a display, no answers
	PausedTitle, PausedWhy, NotSaved                 string // NotSaved: a refused tap
	Fixed                                            bool   // Closed or Paused: cells are spans
	Cols                                             []prikCol
	Rows                                             []prikRow
	AllCan                                           string
	Pending                                          string // the tap waiting for Toch wijzigen
	Confirm                                          string // Toch wijzigen? line
	Yes, No                                          string
	Saved                                            string
	Gone                                             bool
	GoneTitle, GoneWhy                               string
	Single                                           bool   // one date or a vote (G22): rows with answer buttons
	Offer                                            string // a date not confirmed yet: Optie / Voorstel: nog niet bevestigd
	Privacy                                          string // the /privacy link's word (S89): a forwarded link reaches people outside the band
}

var prikTmpl = template.Must(template.New("prik").Parse(`<!DOCTYPE html><html lang="{{.Lang}}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><meta name="referrer" content="no-referrer"><title>{{.Title}} · Akkoord</title>{{.Card}}<style>
:root{--bg:#fff7ec;--card:#fff;--line:#e6d8c6;--ink:#2a1d16;--soft:#6b5a4c;--acc:#b4452b;--kan:#2f7d4a;--kanbg:#e3f3e7;--mis:#9a6a00;--misbg:#fbf0d4;--niet:#b4452b;--nietbg:#f8e1da}
@media(prefers-color-scheme:dark){:root{--bg:#15100c;--card:#221a14;--line:#3a2e25;--ink:#f3e7d9;--soft:#bba996;--acc:#f0943d;--kan:#7fd39a;--kanbg:#1f3a28;--mis:#f0c75e;--misbg:#3a3016;--niet:#f39a85;--nietbg:#3d211b}}
*{box-sizing:border-box}body{margin:0;font:16px/1.45 system-ui,-apple-system,sans-serif;background:var(--bg);color:var(--ink)}
main{max-width:760px;margin:0 auto;padding:16px 12px 40px}h1{font-size:22px;margin:4px 0 2px}p{margin:6px 0}.soft{color:var(--soft);font-size:14px}
.box{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:12px;margin:12px 0}
.wrap{overflow-x:auto;-webkit-overflow-scrolling:touch;margin:0 -4px;padding:0 4px}table{border-collapse:separate;border-spacing:4px}td:not(.n),th:not(.n){width:84px}
th{font-weight:600;font-size:13px;text-align:center;vertical-align:bottom;line-height:1.2;padding:2px 0}th .l{display:block;font-size:16px;color:var(--acc)}th .p{display:block;font-weight:400;color:var(--soft)}
th.n,td.n{position:sticky;left:0;background:var(--card);text-align:left;min-width:88px;max-width:120px;z-index:1;vertical-align:middle}td.n b{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
tr.me td{background:transparent}tr.me td.n{box-shadow:inset 3px 0 0 var(--acc);padding-left:6px}
button{font:inherit;color:inherit;cursor:pointer}.cell{width:100%;min-width:56px;min-height:52px;border-radius:12px;border:1px solid var(--line);background:var(--card);display:flex;flex-direction:column;align-items:center;justify-content:center;padding:2px;gap:0}
.cell .m{font-size:20px;font-weight:700;line-height:1}.cell .s{font-size:11px;line-height:1.15;color:var(--soft);max-width:80px;overflow:hidden;text-align:center;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.a-kan{background:var(--kanbg);border-color:var(--kan)}.a-kan .m{color:var(--kan)}.a-misschien{background:var(--misbg);border-color:var(--mis)}.a-misschien .m{color:var(--mis)}.a-niet{background:var(--nietbg);border-color:var(--niet)}.a-niet .m{color:var(--niet)}.a- .m{color:var(--soft)}
.all{margin-top:4px;min-height:36px;padding:0 10px;border-radius:10px;border:1px solid var(--line);background:transparent;font-size:13px;font-weight:600;color:var(--acc)}
.bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.pri{min-height:48px;padding:0 18px;border-radius:12px;border:1px solid var(--acc);background:var(--acc);color:#fff;font-weight:600}.alt{min-height:48px;padding:0 18px;border-radius:12px;border:1px solid var(--line);background:var(--card);font-weight:600}
span.cell{border-color:transparent;cursor:default}span.cell.a-{background:transparent}
.paused{border-color:var(--mis);background:var(--misbg)}.paused p{margin:2px 0}.no{color:var(--niet);font-weight:600}
.link{background:none;border:0;color:var(--acc);font-weight:600;min-height:44px;padding:0 4px}.ask{border-color:var(--acc)}.ok{color:var(--kan);font-weight:600}
.foot{margin-top:18px}.foot a{color:var(--soft)}
.offer{display:inline-block;margin:4px 0;padding:2px 10px;border-radius:999px;border:1px dashed var(--mis);color:var(--mis);font-size:14px;font-weight:600}
ul.one{list-style:none;margin:0;padding:0}ul.one li{display:grid;gap:6px;padding:10px 4px;border-bottom:1px solid var(--line)}ul.one li:last-child{border-bottom:0}
ul.one li.me{box-shadow:inset 3px 0 0 var(--acc);padding-left:12px}.who{display:flex;flex-wrap:wrap;gap:2px 8px;align-items:baseline}.who b{font-size:17px}.mk{font-size:13px;color:var(--soft)}
.seg{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}.ch{min-height:48px;border-radius:12px;border:1px solid var(--line);background:var(--card);color:var(--ink);font-weight:600;font-size:15px;line-height:1.15;padding:4px 6px;display:flex;align-items:center;justify-content:center;text-align:center}
.ch.on.a-kan,.ch.on.a-ja{background:var(--kanbg);border-color:var(--kan);color:var(--kan)}.ch.on.a-misschien,.ch.on.a-neutraal{background:var(--misbg);border-color:var(--mis);color:var(--mis)}.ch.on.a-niet,.ch.on.a-nee{background:var(--nietbg);border-color:var(--niet);color:var(--niet)}
.ch.on::before{content:"✓ ";white-space:pre}span.ch{opacity:.75}span.ch.on{opacity:1}
span.ch{cursor:default}#prikList span.ch{border-color:transparent}span.ch:not(.on){background:transparent}
@media(min-width:640px){ul.one li{grid-template-columns:minmax(160px,1fr) minmax(0,2fr);align-items:center}}
</style></head><body><main id="prik" data-closed="{{.Closed}}" data-paused="{{.Paused}}" data-confirm="{{if .Confirm}}true{{end}}">
{{if .Gone}}<div class="box"><h1 id="prikGone">{{.GoneTitle}}</h1><p>{{.GoneWhy}}</p></div>{{else}}
<h1 id="prikTitle">{{.Title}}</h1>{{if .Offer}}<p class="offer" id="prikOffer">{{.Offer}}</p>{{end}}<p class="soft" id="prikSub">{{.Sub}}</p><p class="soft"><span id="prikCount">{{.Count}}</span> · {{.Silence}}</p>
<form method="post" action="{{.Action}}" id="prikForm">
{{if .Confirm}}<div class="box ask" id="prikConfirm"><p><b>{{.Confirm}}</b></p><input type="hidden" name="cel" value="{{.Pending}}"><div class="bar"><button class="pri" name="force" value="1" id="prikYes">{{.Yes}}</button><a class="alt" style="display:inline-flex;align-items:center;text-decoration:none" href="{{.Action}}" id="prikNo">{{.No}}</a></div></div>{{end}}
{{if .Closed}}<div class="box"><p id="prikClosed"><b>{{.ClosedLine}}</b></p></div>{{else if .Paused}}<div class="box paused" id="prikPaused" role="status"><p><b>{{.PausedTitle}}</b></p><p>{{.PausedWhy}}</p>{{if .NotSaved}}<p class="no" id="prikNotSaved">{{.NotSaved}}</p>{{end}}</div>{{else}}<p class="soft">{{.Howto}}</p>{{end}}
{{if .Single}}<div class="box"><ul class="one" id="prikList">
{{range .Rows}}<li data-member="{{.ID}}"{{if .Me}} class="me" id="prikMe"{{end}}><div class="who"><b>{{.Name}}</b>{{if .Note}}<span class="soft">{{.Note}}</span>{{end}}{{if .Mark}}<span class="mk">{{.Mark}}</span>{{end}}</div>
<div class="seg" role="group" aria-label="{{.Name}}">{{range .Choices}}{{if $.Fixed}}<span class="ch a-{{.Cls}}{{if .On}} on{{end}}" aria-label="{{.Aria}}">{{.Label}}</span>{{else}}<button class="ch a-{{.Cls}}{{if .On}} on{{end}}" name="cel" value="{{.Value}}" aria-pressed="{{.On}}" aria-label="{{.Aria}}" data-cel="{{.Value}}">{{.Label}}</button>{{end}}{{end}}</div></li>
{{end}}</ul></div>{{else}}<div class="box"><div class="wrap"><table id="prikGrid"><thead><tr><th class="n"></th>{{range .Cols}}<th scope="col" aria-label="{{.Label}}"><span class="l">{{.Letter}}</span>{{.Day}}<br>{{.Month}}<span class="p">{{.Part}}</span></th>{{end}}</tr></thead><tbody>
{{range .Rows}}<tr data-member="{{.ID}}"{{if .Me}} class="me" id="prikMe"{{end}}><td class="n"><b>{{.Name}}</b>{{if .Note}}<span class="soft">{{.Note}}</span>{{end}}{{if not $.Fixed}}<br><button class="all" name="cel" value="{{.AllValue}}">{{$.AllCan}}</button>{{end}}</td>
{{range .Cells}}<td>{{if $.Fixed}}<span class="cell a-{{.Answer}}" aria-label="{{.Aria}}"><span class="m">{{.Mark}}</span><span class="s">{{.Note}}</span></span>{{else}}<button class="cell a-{{.Answer}}" name="cel" value="{{.Value}}" aria-label="{{.Aria}}" data-cel="{{.Value}}"><span class="m" aria-hidden="true">{{.Mark}}</span><span class="s">{{.Note}}</span></button>{{end}}</td>{{end}}</tr>
{{end}}</tbody></table></div></div>{{end}}
<p class="ok" id="prikSaved" role="status" aria-live="polite">{{.Saved}}</p>
</form><p class="soft">{{.Private}}</p>{{end}}
<p class="soft foot"><a href="/privacy" id="prikPrivacy">{{.Privacy}}</a></p>
</main><script nonce="{{.Nonce}}">
(function(){var busy=false;document.addEventListener('click',function(e){var b=e.target.closest&&e.target.closest('#prikForm button');if(!b||busy)return;e.preventDefault();var f=document.getElementById('prikForm');var d=new URLSearchParams();
f.querySelectorAll('input[type=hidden]').forEach(function(i){d.append(i.name,i.value)});if(b.name)d.set(b.name,b.value);busy=true;
fetch(f.action,{method:'POST',body:d,headers:{'X-Prik':'1'},credentials:'same-origin'}).then(function(r){return r.text()}).then(function(t){var n=new DOMParser().parseFromString(t,'text/html').getElementById('prik');var o=document.getElementById('prik');busy=false;if(!n||!o)return;o.replaceWith(n);
var k=b.dataset.cel?b.dataset.cel.split(':').slice(0,2).join(':')+':':'';var c=document.querySelector('#prikYes')||(k&&document.querySelector('[data-cel^="'+k+'"]'));if(c)c.focus()}).catch(function(){busy=false;f.submit()})});})();
</script></body></html>`))

func prikNonce() string {
	b := make([]byte, 12)
	rand.Read(b)
	return base64.RawStdEncoding.EncodeToString(b)
}

func renderPrik(w http.ResponseWriter, code int, d prikData) {
	h := w.Header()
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Cache-Control", "no-store")
	h.Set("X-Robots-Tag", "noindex")
	h.Set("Referrer-Policy", "no-referrer") // the token is in the path
	h.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-"+d.Nonce+"'; connect-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'")
	w.WriteHeader(code)
	l := noticeNL
	for i, c := range noticeCodes {
		if c == d.Lang {
			l = noticeLanguage(i)
		}
	}
	d.Privacy = l.line("prik.privacy")
	prikTmpl.Execute(w, d)
}

// prikLanguage: the browser's language (the page knows nobody).
func (s *server) prikLanguage(r *http.Request) (noticeLanguage, string) {
	l := s.pageLanguage(r)
	header := r.Header.Get("Accept-Language")
	if header == "" {
		header = "nl"
	}
	return l, invite.Negotiate("", header)
}

// prikGone: a link that no longer works, with the reason: a round chosen
// or stopped, or (a date's link, G22) the date called off or past.
func (s *server) prikGone(w http.ResponseWriter, r *http.Request, err error) {
	l, lang := s.prikLanguage(r)
	why, card := l.line("prik.goneWhy"), "prik"
	switch {
	case errors.Is(err, store.ErrDateCancelled):
		why, card = l.line("prik.goneCancelled"), "date"
	case errors.Is(err, store.ErrDatePast):
		why, card = l.line("prik.gonePast"), "date"
	}
	renderPrik(w, http.StatusNotFound, prikData{Lang: noticeCodes[l], Title: l.line("prik.title"), Nonce: prikNonce(), Gone: true,
		GoneTitle: l.line("prik.gone"), GoneWhy: why, Card: template.HTML(appCardMeta(s.baseURL(r), lang, card))})
}

// prikFiller: who fills in. A personal link is that member; a signed-in
// lid of the band is themselves; anyone else answers via de groepslink
// (-1), without being asked who they are (S43).
func (s *server) prikFiller(r *http.Request, g store.RoundGrid, ws int64) (filler int64, signedIn bool) {
	if g.Person != 0 { // a personal link: that member fills in their own row
		return g.Person, true
	}
	if c, err := r.Cookie(sessionCookie); err == nil {
		if id := s.st.RoundSessionLid(r.Context(), c.Value, ws); id != 0 && g.IsRoundLid(id) {
			return id, true
		}
	}
	return -1, false
}

// prikView builds the page. pending: a tap waiting for Toch wijzigen.
func (s *server) prikView(r *http.Request, g store.RoundGrid, ws int64, confirm, pending, saved string) prikData {
	l, lang := s.prikLanguage(r)
	token := r.PathValue("token")
	filler, signedIn := s.prikFiller(r, g, ws)
	d := prikData{Lang: noticeCodes[l], Nonce: prikNonce(), Action: "/prik/" + token, Closed: g.Closed,
		Card: template.HTML(appCardMeta(s.baseURL(r), lang, "prik")), Silence: l.line("prik.silence"), Howto: l.line("prik.howto"),
		Private: l.line("prik.private"), AllCan: l.line("prik.allCan"), ClosedLine: l.line("prik.closed"),
		Confirm: confirm, Pending: pending, Yes: l.line("prik.yes"), No: l.line("prik.no"), Saved: saved}
	if g.Person != 0 {
		d.Howto = l.line("prik.howtoSelf") // a personal link fills in only that row
	}
	if why := s.prikPaused(r, ws); why != "" && !g.Closed {
		d.Paused, d.PausedTitle, d.PausedWhy = true, l.line("prik.pausedTitle"), l.line("prik.paused."+why)
	}
	d.Fixed = d.Closed || d.Paused
	if g.Event != nil {
		return s.prikDateView(r, l, lang, g, d, filler, signedIn)
	}
	d.Title = g.Title
	if d.Title == "" {
		d.Title = l.line("prik." + g.Kind)
	}
	sub := []string{}
	if g.Deadline != "" {
		sub = append(sub, l.line("prik.before", l.when(g.Deadline, "", "", "")))
	}
	if g.Start != "" {
		sub = append(sub, g.Start)
	}
	if g.Place != "" {
		sub = append(sub, g.Place)
	}
	d.Sub = strings.Join(sub, " · ")
	for _, o := range g.Options {
		t, _ := time.Parse(time.DateOnly, o.Day)
		mon := []rune(noticeMonths[l][t.Month()-1])
		d.Cols = append(d.Cols, prikCol{Letter: o.Letter, Day: noticeWeekdays[l][t.Weekday()] + " " + strconv.Itoa(t.Day()), Month: string(mon[:min(3, len(mon))]),
			Part: l.part(o.Part), Label: o.Letter + " " + l.when(o.Day, "", o.Part, "")})
	}
	cells := map[[2]int64]store.RoundCell{}
	for _, c := range g.Cells {
		cells[[2]int64{c.Member, c.Option}] = c
	}
	answered := 0
	for _, m := range g.Members {
		row := prikRow{ID: m.ID, Name: m.Name, Me: signedIn && m.ID == filler, AllValue: strconv.FormatInt(m.ID, 10) + ":alles"}
		if row.Me {
			row.Note = " (" + l.line("prik.you") + ")"
		}
		any := false
		for i, o := range g.Options {
			c, ok := cells[[2]int64{m.ID, o.ID}]
			a := ""
			if ok {
				a, any = c.Answer, any || !c.Aged
			}
			note := ""
			if ok {
				note = prikNote(l, c.Weekly, c.By, c.ByName)
			}
			old := ""
			if ok && c.Aged {
				// Asked again (M22): shown as open, with what it was.
				note, old, a = l.line("prik.weeklyAsk"), l.line("prik.weeklyOld", l.line("prik."+c.Answer), c.Weeks), ""
			}
			next := nextAnswer(a)
			label := map[string]string{"": "prik.empty", "kan": "prik.kan", "misschien": "prik.misschien", "niet": "prik.niet"}
			aria := m.Name + ", " + d.Cols[i].Label + ": " + l.line(label[a])
			if old != "" {
				aria += " (" + old + ")"
			} else if note != "" {
				aria += " (" + note + ")"
			}
			if !d.Fixed {
				aria += ". " + l.line("prik.next", l.line(label[next]))
			}
			row.Cells = append(row.Cells, prikCell{Answer: a, Mark: prikMarks[a], Note: note, Aria: aria,
				Value: strconv.FormatInt(m.ID, 10) + ":" + strconv.FormatInt(o.ID, 10) + ":" + next})
		}
		if any {
			answered++
		}
		if row.Me {
			d.Rows = append([]prikRow{row}, d.Rows...)
		} else {
			d.Rows = append(d.Rows, row)
		}
	}
	d.Count = l.line("prik.count", answered, len(g.Members))
	return d
}

// prikNote: who gave an answer: the member's weekly answer, door … (a lid
// for them), via de groepslink, or zelf.
func prikNote(l noticeLanguage, weekly bool, by int64, byName string) string {
	switch {
	case weekly:
		return l.line("prik.weekly")
	case by > 0:
		return l.line("prik.by", byName)
	case by < 0:
		return l.line("prik.viaLink")
	}
	return l.line("prik.self")
}

// upper: the first letter as a capital ("repetitie" → "Repetitie").
func upper(v string) string {
	r := []rune(v)
	if len(r) > 0 {
		r[0] = unicode.ToUpper(r[0])
	}
	return string(r)
}

// prikDateView: a date's group link (G22): one date, so each row has its
// three answers as buttons (the planner's kan, misschien, kan niet; the
// current one again takes it back) instead of the round's cycling cell.
func (s *server) prikDateView(r *http.Request, l noticeLanguage, lang string, g store.RoundGrid, d prikData, filler int64, signedIn bool) prikData {
	e, o := g.Event, g.Options[0]
	ask := "prik.comeYou"
	if e.State == "voorstel" || e.State == "optie" {
		ask, d.Offer = "prik.canYou", l.line("prik.offer."+e.State)
	}
	d.Single, d.Title = true, upper(l.eventKind(e.Kind))+" · "+l.line(ask)
	d.Sub = l.when(e.Day, e.Start, e.Part, e.Place)
	d.Card = template.HTML(appCardMeta(s.baseURL(r), lang, "date"))
	d.Howto, d.Private = l.line("prik.howtoOne"), l.line("prik.privateOne")
	if g.Person != 0 {
		d.Howto = l.line("prik.howtoOneSelf")
	}
	cells := map[int64]store.RoundCell{}
	for _, c := range g.Cells {
		cells[c.Member] = c
	}
	answered := 0
	opt := strconv.FormatInt(o.ID, 10)
	for _, m := range g.Members {
		id := strconv.FormatInt(m.ID, 10)
		row := prikRow{ID: m.ID, Name: m.Name, Me: signedIn && m.ID == filler}
		if row.Me {
			row.Note = " (" + l.line("prik.you") + ")"
		}
		c, ok := cells[m.ID]
		if ok && c.Aged {
			// Asked again (M22): no answer is lit, the mark says what it was.
			row.Mark, ok = l.line("prik.weeklyOld", l.line("prik."+c.Answer), c.Weeks), false
		} else if ok {
			answered++
			row.Mark = prikNote(l, c.Weekly, c.By, c.ByName)
		}
		for _, a := range []string{"kan", "misschien", "niet"} {
			ch := prikChoice{Value: id + ":" + opt + ":" + a, Label: upper(l.line("prik." + a)), Cls: a, On: ok && c.Answer == a}
			ch.Aria = m.Name + ": " + ch.Label
			if ch.On {
				ch.Value = id + ":" + opt + ":"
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
	d.Count = l.line("prik.count", answered, len(g.Members))
	return d
}

// prikPage: the grid. Reads only, whatever the query: ?bevestig=… asks
// Toch wijzigen (the no-script step of a tap on someone's own answer).
func (s *server) prikPage(w http.ResponseWriter, r *http.Request) {
	g, ws, err := s.st.RoundByToken(r.Context(), r.PathValue("token"))
	if err != nil {
		s.prikGone(w, r, err)
		return
	}
	pending, confirm := "", ""
	if v := r.URL.Query().Get("bevestig"); !g.Closed && validCel(v) && s.prikPaused(r, ws) == "" {
		pending = v
		confirm = s.ownLine(r, g, v)
	}
	renderPrik(w, http.StatusOK, s.prikView(r, g, ws, confirm, pending, ""))
}

func validCel(v string) bool {
	parts := strings.Split(v, ":")
	if len(parts) < 2 || len(parts) > 3 {
		return false
	}
	if _, err := strconv.ParseInt(parts[0], 10, 64); err != nil {
		return false
	}
	return true
}

func (s *server) ownLine(r *http.Request, g store.RoundGrid, cel string) string {
	l, _ := s.prikLanguage(r)
	id, _ := strconv.ParseInt(strings.Split(cel, ":")[0], 10, 64)
	for _, m := range g.Members {
		if m.ID == id {
			return l.line("prik.ownTitle", m.Name)
		}
	}
	return ""
}

// prikTap: a tap. Fields: cel "<member>:<option>:<answer>" or
// "<member>:alles", force (Toch wijzigen). Without script the answer is a redirect back to the page
// (or to its question); the page's script (X-Prik) gets the page itself.
func (s *server) prikTap(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 4096)
	r.ParseForm()
	token := r.PathValue("token")
	if !sameOrigin(r) {
		s.prikGone(w, r, nil)
		return
	}
	g, ws, err := s.st.RoundByToken(r.Context(), token)
	if err != nil {
		s.prikGone(w, r, err)
		return
	}
	script := r.Header.Get("X-Prik") == "1"
	back := "/prik/" + token
	show := func(confirm, pending, saved string) {
		if script {
			g, ws, _ = s.st.RoundByToken(r.Context(), token)
			renderPrik(w, http.StatusOK, s.prikView(r, g, ws, confirm, pending, saved))
			return
		}
		u := back
		if confirm != "" {
			u += "?bevestig=" + pending
		}
		http.Redirect(w, r, u, http.StatusSeeOther)
	}
	if g.Closed {
		show("", "", "")
		return
	}
	// A read-only band takes no answer from a link either (S46): the same
	// rule as the app's gate (server.go auth), with the reason on the page.
	// A band fenced for a move would lose it on this server.
	if s.prikPaused(r, ws) != "" {
		s.prikRefused(w, r, g, ws, "")
		return
	}
	// The tapped button comes after a pending tap's hidden field.
	cel := ""
	if v := r.PostForm["cel"]; len(v) > 0 {
		cel = v[len(v)-1]
	}
	if cel == "" || !validCel(cel) {
		show("", "", "")
		return
	}
	filler, _ := s.prikFiller(r, g, ws)
	parts := strings.Split(cel, ":")
	target, _ := strconv.ParseInt(parts[0], 10, 64)
	force := r.PostForm.Get("force") == "1"
	if parts[1] == "alles" {
		err = s.allCan(r, g, filler, target, force)
	} else {
		option, perr := strconv.ParseInt(parts[1], 10, 64)
		answer := ""
		if len(parts) == 3 {
			answer = parts[2]
		}
		if perr != nil {
			err = store.ErrNotFound
		} else {
			err = s.st.SetRoundCell(r.Context(), g, filler, target, option, answer, force)
		}
	}
	l, _ := s.prikLanguage(r)
	switch {
	case errors.Is(err, store.ErrOwnAnswer):
		show(s.ownLine(r, g, cel), cel, "")
	case errors.Is(err, store.ErrNotFound), errors.Is(err, store.ErrConflict), errors.Is(err, store.ErrRoundClosed):
		show("", "", "")
	case store.IsFenced(err): // the fence under every writer (db/fence.go)
		s.prikRefused(w, r, g, ws, store.ReasonMove)
	case err != nil:
		serverErr(w, err)
	default:
		s.roundChanged(r, ws)
		show("", "", l.line("prik.saved"))
	}
}

// prikPaused: the read-only reason the link page shows, "" when the band
// takes answers. Any read-only band (admin, plan, rest, closing, shutdown,
// move) refuses them, as the app's gate does; the reason picks the line.
// The admin's note is never shown: the page carries only dates and first
// names (hard rule 1, G18).
func (s *server) prikPaused(r *http.Request, ws int64) string {
	bs := s.st.BandStatusOf(r.Context(), ws)
	if bs.State != store.BandReadonly {
		return ""
	}
	switch bs.Reason {
	case store.ReasonMove, store.ReasonRest, store.ReasonClose, store.ReasonShutdown:
		return bs.Reason
	}
	return "readonly"
}

// prikRefused answers a tap on a read-only band: 403 with the page itself
// (script or not, so the reason is seen at once), the grid as a display and
// "Je antwoord is niet opgeslagen". why overrides the band's reason (a
// fence error before the status says move).
func (s *server) prikRefused(w http.ResponseWriter, r *http.Request, g store.RoundGrid, ws int64, why string) {
	s.refusedPage(w, r, s.prikView(r, g, ws, "", "", ""), why)
}

// refusedPage: the 403 page of a refused tap on a read-only band (a round,
// a date or a vote link).
func (s *server) refusedPage(w http.ResponseWriter, r *http.Request, d prikData, why string) {
	l, _ := s.prikLanguage(r)
	if why != "" || !d.Paused {
		if why == "" {
			why = "readonly"
		}
		d.Paused, d.Fixed, d.PausedTitle, d.PausedWhy = true, true, l.line("prik.pausedTitle"), l.line("prik.paused."+why)
	}
	d.NotSaved = l.line("prik.notSaved")
	renderPrik(w, http.StatusForbidden, d)
}

// proposalToRound: Datum prikken with one date in place of a voorstel (M26;
// band leader, 25 Dec 2026: "Voorstel wordt prikken"). The planner offers it
// on a lid's bare voorstel; the answers already given stay, they are the
// day part's availability.
func (s *server) proposalToRound(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var in struct {
		Rev   int64  `json:"rev"`
		Title string `json:"title"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	round, err := s.st.ProposalToRound(r.Context(), member(r), id, in.Rev, in.Title)
	if errors.Is(err, store.ErrStale) {
		writeErr(w, http.StatusConflict, "stale")
		return
	}
	if err != nil {
		roundErr(w, err)
		return
	}
	g, err := s.st.RoundOf(r.Context(), member(r), round.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	s.roundChanged(r, member(r).Workspace.ID)
	writeJSON(w, http.StatusCreated, s.roundOut(r, g))
}

// proposalTitle: the title of a round made from a voorstel of before M26,
// in the words the share form uses ("Repetitie januari").
func proposalTitle(kind, day string) string {
	word := "Repetitie"
	if kind == "optreden" {
		word = "Optreden"
	}
	t, err := time.Parse(time.DateOnly, day)
	if err != nil {
		return word
	}
	return word + " " + nlMonths[t.Month()-1]
}

// convertProposals: once per server, the bare voorstel dates of lids become
// one-date rounds (M26).
func (s *server) convertProposals() {
	n, err := s.st.ConvertProposals(contextBG(), proposalTitle)
	if err != nil {
		slog.Error("proposals to rounds", "err", err)
		return
	}
	if n > 0 {
		slog.Info("proposals to rounds", "rounds", n)
	}
}

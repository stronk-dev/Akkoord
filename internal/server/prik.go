package server

// Datum prikken with one group link (G18, UX §4bb). The app side: a lid
// saves a round (the subset of dates the share form's filters left), every
// lid sees its card and grid, chooses at the deadline, extends it, replaces
// or stops its link. The link side, /prik/{token}: the round's grid without
// sign-in, server-rendered so it works without JavaScript; a small script
// only saves a tap without reloading. Anyone holding the link fills in
// anyone's row (band leader's decision, 23 Dec 2026: no trust machinery
// for this kind of coordination); who fills in is a label remembered on the
// device, never a lock. The page shows the round's dates, first names, start time,
// place and marks: never the band's name, songs, lyrics, notes or other
// dates (hard rule 1). GET never writes; the generic preview card.

import (
	"crypto/rand"
	"encoding/base64"
	"errors"
	"html/template"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/invite"
	"github.com/stronk-dev/akkoord/internal/store"
)

func (s *server) prikRoutes(mux *http.ServeMux, limits *attempts) {
	mux.Handle("GET /api/planner/rounds", s.auth(s.listRounds))
	mux.Handle("POST /api/planner/rounds", s.auth(s.createRound))
	mux.Handle("PUT /api/planner/rounds/{id}/cells", s.auth(s.putRoundCell))
	mux.Handle("POST /api/planner/rounds/{id}/extend", s.auth(s.extendRound))
	mux.Handle("POST /api/planner/rounds/{id}/link", s.auth(s.newRoundLink))
	mux.Handle("POST /api/planner/rounds/{id}/personal", s.auth(s.personalRoundLink))
	mux.Handle("POST /api/planner/rounds/{id}/stop", s.auth(s.stopRound))
	mux.Handle("POST /api/planner/rounds/{id}/choose", s.auth(s.chooseRound))
	mux.HandleFunc("GET /prik/{token}", limits.limit(s.prikPage))
	mux.HandleFunc("POST /prik/{token}", limits.limit(s.prikTap))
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

func (s *server) newRoundLink(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	tok, err := s.st.NewRoundLink(r.Context(), member(r), id)
	if err != nil {
		roundErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"link": "/prik/" + tok})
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
		"prik.viaLink":   {"via link", "via link", "per Link", "via le lien"},
		"prik.weekly":    {"vast", "weekly", "fest", "habituel"},
		"prik.you":       {"jij", "you", "du", "toi"},
		"prik.who":       {"Wie vult er in?", "Who is filling in?", "Wer trägt ein?", "Qui répond ?"},
		"prik.whyWho":    {"Dan ziet je band bij elk antwoord wie het invulde. Dit telefoontje onthoudt het; het is geen slot.", "Then your band sees who filled in each answer. This phone remembers it; it locks nothing.", "Dann sieht deine Band bei jeder Antwort, wer sie eingetragen hat. Dieses Gerät merkt es sich; es sperrt nichts.", "Ton groupe verra qui a donné chaque réponse. Cet appareil s’en souvient ; ça ne verrouille rien."},
		"prik.noSay":     {"Zeg ik liever niet", "I’d rather not say", "Sag ich lieber nicht", "Je préfère ne pas le dire"},
		"prik.fillsIn":   {"Je vult in als %s.", "You’re filling in as %s.", "Du trägst ein als %s.", "Tu réponds en tant que %s."},
		"prik.anon":      {"Je vult in zonder naam.", "You’re filling in without a name.", "Du trägst ohne Namen ein.", "Tu réponds sans nom."},
		"prik.change":    {"Wijzigen", "Change", "Ändern", "Changer"},
		"prik.ownTitle":  {"%s vulde dit zelf in. Toch wijzigen?", "%s filled this in themselves. Change it anyway?", "%s hat das selbst eingetragen. Trotzdem ändern?", "%s a répondu elle-même ou lui-même. Modifier quand même ?"},
		"prik.yes":       {"Toch wijzigen", "Change anyway", "Trotzdem ändern", "Modifier quand même"},
		"prik.no":        {"Laat staan", "Leave it", "Lassen", "Laisser"},
		"prik.saved":     {"Opgeslagen", "Saved", "Gespeichert", "Enregistré"},
		"prik.closed":    {"De keuze volgt. Invullen kan niet meer.", "The choice is coming. Answers are closed.", "Die Wahl folgt. Eintragen geht nicht mehr.", "Le choix arrive. Les réponses sont closes."},
		"prik.gone":      {"Deze link werkt niet meer", "This link no longer works", "Dieser Link funktioniert nicht mehr", "Ce lien ne fonctionne plus"},
		"prik.goneWhy":   {"De datum is gekozen, de ronde is gestopt of er is een nieuwe link. Kijk in de groepsapp of in de agenda.", "The date was chosen, the round stopped or there is a new link. Check the group chat or the calendar.", "Der Termin ist gewählt, die Runde beendet oder es gibt einen neuen Link. Schau in den Gruppenchat oder den Kalender.", "La date est choisie, le tour est arrêté ou il y a un nouveau lien. Regarde le groupe ou l’agenda."},
		"prik.private":   {"Alleen deze data en voornamen staan hier, niets anders van de band.", "Only these dates and first names are here, nothing else of the band.", "Hier stehen nur diese Termine und Vornamen, sonst nichts von der Band.", "Seules ces dates et ces prénoms sont ici, rien d’autre du groupe."},
		"prik.next":      {"tik: %s", "tap: %s", "tippen: %s", "toucher : %s"},
		"prik.kan":       {"kan", "can", "kann", "oui"},
		"prik.misschien": {"misschien", "maybe", "vielleicht", "peut-être"},
		"prik.niet":      {"kan niet", "can’t", "kann nicht", "non"},
		"prik.empty":     {"nog geen antwoord", "no answer yet", "noch keine Antwort", "pas encore de réponse"},
		"prik.repetitie": {"Repetitie", "Rehearsal", "Probe", "Répétition"},
		"prik.optreden":  {"Optreden", "Gig", "Auftritt", "Concert"},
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
}

type prikData struct {
	Lang, Title, Sub, Count, Silence, Howto, Private string
	Card                                             template.HTML
	Nonce, Action                                    string
	Closed                                           bool
	ClosedLine                                       string
	Cols                                             []prikCol
	Rows                                             []prikRow
	AllCan                                           string
	WhoLine, Change                                  string
	Ask                                              bool // Wie vult er in?
	AskTitle, AskWhy, NoSay                          string
	Pending                                          string // the tap waiting for the answer to Wie or Toch wijzigen
	Names                                            []prikRow
	Confirm                                          string // Toch wijzigen? line
	Yes, No                                          string
	Saved                                            string
	Gone                                             bool
	GoneTitle, GoneWhy                               string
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
.cell .m{font-size:20px;font-weight:700;line-height:1}.cell .s{font-size:11px;color:var(--soft);max-width:64px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.a-kan{background:var(--kanbg);border-color:var(--kan)}.a-kan .m{color:var(--kan)}.a-misschien{background:var(--misbg);border-color:var(--mis)}.a-misschien .m{color:var(--mis)}.a-niet{background:var(--nietbg);border-color:var(--niet)}.a-niet .m{color:var(--niet)}.a- .m{color:var(--soft)}
.all{margin-top:4px;min-height:36px;padding:0 10px;border-radius:10px;border:1px solid var(--line);background:transparent;font-size:13px;font-weight:600;color:var(--acc)}
.bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.pri{min-height:48px;padding:0 18px;border-radius:12px;border:1px solid var(--acc);background:var(--acc);color:#fff;font-weight:600}.alt{min-height:48px;padding:0 18px;border-radius:12px;border:1px solid var(--line);background:var(--card);font-weight:600}
.link{background:none;border:0;color:var(--acc);font-weight:600;min-height:44px;padding:0 4px}.ask{border-color:var(--acc)}.ok{color:var(--kan);font-weight:600}
</style></head><body><main id="prik" data-closed="{{.Closed}}" data-ask="{{.Ask}}" data-confirm="{{if .Confirm}}true{{end}}">
{{if .Gone}}<div class="box"><h1 id="prikGone">{{.GoneTitle}}</h1><p>{{.GoneWhy}}</p></div>{{else}}
<h1 id="prikTitle">{{.Title}}</h1><p class="soft" id="prikSub">{{.Sub}}</p><p class="soft"><span id="prikCount">{{.Count}}</span> · {{.Silence}}</p>
<form method="post" action="{{.Action}}" id="prikForm">
{{if .Ask}}<div class="box ask" id="prikWho"><h2 style="font-size:18px;margin:0 0 4px">{{.AskTitle}}</h2><p class="soft">{{.AskWhy}}</p><input type="hidden" name="cel" value="{{.Pending}}"><div class="bar">{{range .Names}}<button class="alt" name="wie" value="{{.ID}}">{{.Name}}</button>{{end}}<button class="link" name="wie" value="0">{{.NoSay}}</button></div></div>{{end}}
{{if .Confirm}}<div class="box ask" id="prikConfirm"><p><b>{{.Confirm}}</b></p><input type="hidden" name="cel" value="{{.Pending}}"><div class="bar"><button class="pri" name="force" value="1" id="prikYes">{{.Yes}}</button><a class="alt" style="display:inline-flex;align-items:center;text-decoration:none" href="{{.Action}}" id="prikNo">{{.No}}</a></div></div>{{end}}
{{if .Closed}}<div class="box"><p id="prikClosed"><b>{{.ClosedLine}}</b></p></div>{{else}}<p class="soft">{{.Howto}}</p>{{end}}
<div class="box"><div class="wrap"><table id="prikGrid"><thead><tr><th class="n"></th>{{range .Cols}}<th scope="col" aria-label="{{.Label}}"><span class="l">{{.Letter}}</span>{{.Day}}<br>{{.Month}}<span class="p">{{.Part}}</span></th>{{end}}</tr></thead><tbody>
{{range .Rows}}<tr data-member="{{.ID}}"{{if .Me}} class="me" id="prikMe"{{end}}><td class="n"><b>{{.Name}}</b>{{if .Note}}<span class="soft">{{.Note}}</span>{{end}}{{if not $.Closed}}<br><button class="all" name="cel" value="{{.AllValue}}">{{$.AllCan}}</button>{{end}}</td>
{{range .Cells}}<td>{{if $.Closed}}<span class="cell a-{{.Answer}}" aria-label="{{.Aria}}"><span class="m">{{.Mark}}</span><span class="s">{{.Note}}</span></span>{{else}}<button class="cell a-{{.Answer}}" name="cel" value="{{.Value}}" aria-label="{{.Aria}}" data-cel="{{.Value}}"><span class="m" aria-hidden="true">{{.Mark}}</span><span class="s">{{.Note}}</span></button>{{end}}</td>{{end}}</tr>
{{end}}</tbody></table></div></div>
{{if .WhoLine}}<p class="soft" id="prikWhoLine">{{.WhoLine}} <a href="{{.Action}}?wie=1" class="link" id="prikWhoChange">{{.Change}}</a></p>{{end}}
<p class="ok" id="prikSaved" role="status" aria-live="polite">{{.Saved}}</p>
</form><p class="soft">{{.Private}}</p>{{end}}
</main><script nonce="{{.Nonce}}">
(function(){var busy=false;document.addEventListener('click',function(e){var b=e.target.closest&&e.target.closest('#prikForm button');if(!b||busy)return;e.preventDefault();var f=document.getElementById('prikForm');var d=new URLSearchParams();
f.querySelectorAll('input[type=hidden]').forEach(function(i){d.append(i.name,i.value)});if(b.name)d.set(b.name,b.value);busy=true;
fetch(f.action,{method:'POST',body:d,headers:{'X-Prik':'1'},credentials:'same-origin'}).then(function(r){return r.text()}).then(function(t){var n=new DOMParser().parseFromString(t,'text/html').getElementById('prik');var o=document.getElementById('prik');busy=false;if(!n||!o)return;o.replaceWith(n);
var k=b.dataset.cel?b.dataset.cel.split(':').slice(0,2).join(':')+':':'';var c=document.querySelector('#prikWho button,#prikYes')||(k&&document.querySelector('[data-cel^="'+k+'"]'));if(c)c.focus()}).catch(function(){busy=false;f.submit()})});})();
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

func (s *server) prikGone(w http.ResponseWriter, r *http.Request) {
	l, lang := s.prikLanguage(r)
	renderPrik(w, http.StatusNotFound, prikData{Lang: noticeCodes[l], Title: l.line("prik.title"), Nonce: prikNonce(), Gone: true,
		GoneTitle: l.line("prik.gone"), GoneWhy: l.line("prik.goneWhy"), Card: template.HTML(appCardMeta(s.baseURL(r), lang, "prik"))})
}

// prikCookie: who fills in on this device, per round ("<member>" or "0").
func prikCookie(id int64) string { return "ak_prik_" + strconv.FormatInt(id, 10) }

// prikFiller: who fills in. A signed-in lid of the band is always
// themselves; otherwise the device's remembered choice (-1: without a
// name). known false: nobody said yet.
func (s *server) prikFiller(r *http.Request, g store.RoundGrid, ws int64) (filler int64, signedIn, known bool) {
	if g.Person != 0 { // a personal link: that member fills in their own row
		return g.Person, true, true
	}
	if c, err := r.Cookie(sessionCookie); err == nil {
		if id := s.st.RoundSessionLid(r.Context(), c.Value, ws); id != 0 && g.IsRoundLid(id) {
			return id, true, true
		}
	}
	if c, err := r.Cookie(prikCookie(g.ID)); err == nil {
		id, err := strconv.ParseInt(c.Value, 10, 64)
		if err == nil && id == 0 {
			return -1, false, true
		}
		if err == nil && g.IsRoundLid(id) {
			return id, false, true
		}
	}
	return 0, false, false
}

// prikView builds the page. pending: a tap waiting for Wie or Toch wijzigen.
func (s *server) prikView(r *http.Request, g store.RoundGrid, ws int64, ask bool, confirm, pending, saved string) prikData {
	l, lang := s.prikLanguage(r)
	token := r.PathValue("token")
	filler, signedIn, known := s.prikFiller(r, g, ws)
	d := prikData{Lang: noticeCodes[l], Nonce: prikNonce(), Action: "/prik/" + token, Closed: g.Closed,
		Card: template.HTML(appCardMeta(s.baseURL(r), lang, "prik")), Silence: l.line("prik.silence"), Howto: l.line("prik.howto"),
		Private: l.line("prik.private"), AllCan: l.line("prik.allCan"), Change: l.line("prik.change"), ClosedLine: l.line("prik.closed"),
		Ask: ask, AskTitle: l.line("prik.who"), AskWhy: l.line("prik.whyWho"), NoSay: l.line("prik.noSay"),
		Confirm: confirm, Pending: pending, Yes: l.line("prik.yes"), No: l.line("prik.no"), Saved: saved}
	if g.Person != 0 {
		d.Howto = l.line("prik.howtoSelf") // a personal link fills in only that row
	}
	d.Title = g.Title
	if d.Title == "" {
		d.Title = l.line("prik." + g.Kind)
	}
	sub := []string{l.line("prik.before", l.when(g.Deadline, "", "", ""))}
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
				a, any = c.Answer, true
			}
			note := ""
			switch {
			case !ok:
			case c.Weekly:
				note = l.line("prik.weekly")
			case c.By > 0:
				note = l.line("prik.by", c.ByName)
			case c.By < 0:
				note = l.line("prik.viaLink")
			default:
				note = l.line("prik.self")
			}
			next := nextAnswer(a)
			label := map[string]string{"": "prik.empty", "kan": "prik.kan", "misschien": "prik.misschien", "niet": "prik.niet"}
			aria := m.Name + ", " + d.Cols[i].Label + ": " + l.line(label[a])
			if note != "" {
				aria += " (" + note + ")"
			}
			if !g.Closed {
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
		d.Names = append(d.Names, prikRow{ID: m.ID, Name: m.Name})
	}
	d.Count = l.line("prik.count", answered, len(g.Members))
	if known && !signedIn && !g.Closed {
		if filler > 0 {
			for _, m := range g.Members {
				if m.ID == filler {
					d.WhoLine = l.line("prik.fillsIn", m.Name)
				}
			}
		} else {
			d.WhoLine = l.line("prik.anon")
		}
	}
	return d
}

// prikPage: the grid. Reads only, whatever the query: ?wie=… asks who
// fills in, ?bevestig=… asks Toch wijzigen (the no-script steps of a tap).
func (s *server) prikPage(w http.ResponseWriter, r *http.Request) {
	g, ws, err := s.st.RoundByToken(r.Context(), r.PathValue("token"))
	if err != nil {
		s.prikGone(w, r)
		return
	}
	q := r.URL.Query()
	pending, confirm := "", ""
	ask := false
	if g.Closed {
		renderPrik(w, http.StatusOK, s.prikView(r, g, ws, false, "", "", ""))
		return
	}
	if v := q.Get("wie"); v != "" {
		ask = true
		if validCel(v) {
			pending = v
		}
	}
	if v := q.Get("bevestig"); validCel(v) {
		pending = v
		confirm = s.ownLine(r, g, v)
	}
	renderPrik(w, http.StatusOK, s.prikView(r, g, ws, ask, confirm, pending, ""))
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

// prikTap: a tap. Fields: wie (who fills in, remembered on this device),
// cel "<member>:<option>:<answer>" or "<member>:alles", force (Toch
// wijzigen). Without script the answer is a redirect back to the page
// (or to its question); the page's script (X-Prik) gets the page itself.
func (s *server) prikTap(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 4096)
	r.ParseForm()
	token := r.PathValue("token")
	if !sameOrigin(r) {
		s.prikGone(w, r)
		return
	}
	g, ws, err := s.st.RoundByToken(r.Context(), token)
	if err != nil {
		s.prikGone(w, r)
		return
	}
	script := r.Header.Get("X-Prik") == "1"
	back := "/prik/" + token
	show := func(ask bool, confirm, pending, saved string) {
		if script {
			g, ws, _ = s.st.RoundByToken(r.Context(), token)
			renderPrik(w, http.StatusOK, s.prikView(r, g, ws, ask, confirm, pending, saved))
			return
		}
		u := back
		switch {
		case ask:
			u += "?wie=" + pending
		case confirm != "":
			u += "?bevestig=" + pending
		}
		http.Redirect(w, r, u, http.StatusSeeOther)
	}
	if g.Closed {
		show(false, "", "", "")
		return
	}
	if v := r.PostForm.Get("wie"); v != "" {
		id, err := strconv.ParseInt(v, 10, 64)
		if err == nil && (id == 0 || g.IsRoundLid(id)) {
			http.SetCookie(w, &http.Cookie{Name: prikCookie(g.ID), Value: strconv.FormatInt(id, 10), Path: "/prik/", MaxAge: 60 * 86400,
				HttpOnly: true, SameSite: http.SameSiteLaxMode, Secure: secure(r)})
			r.AddCookie(&http.Cookie{Name: prikCookie(g.ID), Value: strconv.FormatInt(id, 10)})
		}
	}
	// The tapped button comes after a pending tap's hidden field.
	cel := ""
	if v := r.PostForm["cel"]; len(v) > 0 {
		cel = v[len(v)-1]
	}
	if cel == "" || !validCel(cel) {
		show(false, "", "", "")
		return
	}
	filler, _, known := s.prikFiller(r, g, ws)
	if !known {
		show(true, "", cel, "")
		return
	}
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
		show(false, s.ownLine(r, g, cel), cel, "")
	case errors.Is(err, store.ErrNotFound), errors.Is(err, store.ErrConflict), errors.Is(err, store.ErrRoundClosed):
		show(false, "", "", "")
	case err != nil:
		serverErr(w, err)
	default:
		s.roundChanged(r, ws)
		show(false, "", "", l.line("prik.saved"))
	}
}

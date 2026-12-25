package server

import (
	"errors"
	"html"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Event brief links (docs/DESIGN.md §13): crew or an organiser without an
// account gets one confirmed gig as a read-only page.
//
//	GET    /api/planner/events/{id}/briefs        the gig's links, the members' invaller fees, refs (lid)
//	POST   /api/planner/events/{id}/briefs        {contact, catering, plot, setlist, needs, person?} → {ref, path, url, until}
//	DELETE /api/planner/events/{id}/briefs/{ref}  revoke
//	GET    /optreden/{token}                      public page, rate limited
//	GET    /optreden/{token}/agenda.ics           the gig as one calendar entry
//	GET    /optreden/{token}/referentie/{song}    a personal link's reference take of a song in the set
//	POST   /optreden/{token}/tekst                Songtekst tonen on a ticked personal link (brieftext.go)
//
// A personal link (person: {member, name, role, fee}) is one person's gig
// brief, made from the gig's line-up: an invaller found outside the band
// or a quiet member who will not open the app (DESIGN §13). It shows their
// part, the times, place and contact, the set with keys, capo and tempos as
// scat charts (rule 1: no lyrics unless ticked, below), the band's reference takes and that
// person's fee only: the member's invaller fee for this gig, else the
// amount typed on the link. One per person and gig: a new one replaces it.
// A lid may tick *Met echte tekst* (person.lyrics, W85; AGENTS.md rule 1's one
// exception): that link alone then shows the band's own sheet instead of
// scat. It is stored per link, dies with it, and is never set on a link
// without a person.
//
// The page is built from a fixed list of fields: the band name, the day, the
// times, the place, address and parking. The contact person and phone, the
// catering, the stage plot, the setlist's song titles and the room needs
// (counts and kinds, never names) only when ticked. A line on top says what
// changed after the link was made: "Gewijzigd op {dag}: set, tijden" (S87).
// Never song text, member lists, the event note or the draaiboek notes. A link works
// while the gig is confirmed, until the end of the day after it.

func (s *server) briefLinks(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	ws := member(r).Workspace.ID
	e, err := s.st.Event(r.Context(), ws, id)
	if err != nil {
		eventErr(w, err)
		return
	}
	ls, err := s.st.BriefLinks(r.Context(), ws, id)
	if err != nil {
		serverErr(w, err)
		return
	}
	fees, err := s.st.BriefFees(r.Context(), ws, id)
	if err != nil {
		serverErr(w, err)
		return
	}
	// refs: how many songs of the set have a reference take a personal
	// link can play, and whether this server can cut them (ffmpeg).
	refs, total := 0, 0
	if songs := s.briefSetSongs(r, ws, e); len(songs) > 0 { // the date's set, else its programme (M23)
		total = len(songs)
		if m, err := s.st.BriefRefs(r.Context(), ws, songs); err == nil {
			refs = len(m)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"links": ls, "until": briefUntil(e), "fees": fees, "songs": total, "refs": refs, "cut": s.recDir != "" && s.derives("chapter")})
}

// briefPersonReq: the person of a personal link, as the line-up row sends it.
type briefPersonReq struct {
	Member int64  `json:"member"`
	Name   string `json:"name"`
	Role   string `json:"role"`
	Fee    int64  `json:"fee"`
	Lyrics bool   `json:"lyrics"` // Met echte tekst (W85): only on one person's link
}

func briefUntil(e store.Event) string {
	d, err := time.Parse("2006-01-02", e.Day)
	if err != nil {
		return ""
	}
	return store.BriefUntil(d)
}

func (s *server) createBriefLink(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		store.BriefShow
		Person *briefPersonReq `json:"person"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	var p store.BriefPerson
	if req.Person != nil {
		p = store.BriefPerson{Member: req.Person.Member, Name: cleanName(req.Person.Name, 60), Role: cleanName(req.Person.Role, 40), Fee: req.Person.Fee, Lyrics: req.Person.Lyrics}
		if p.Member == 0 && p.Name == "" {
			writeErr(w, http.StatusBadRequest, "a personal link needs a name")
			return
		}
	}
	m := member(r)
	tok, ref, err := s.st.NewBriefLink(r.Context(), m, id, req.BriefShow, p)
	switch {
	case errors.Is(err, store.ErrNotBriefable):
		writeErr(w, http.StatusConflict, "only a confirmed gig gets a brief link, and a confirmed rehearsal one person's own")
		return
	case errors.Is(err, store.ErrBriefPerson):
		writeErr(w, http.StatusBadRequest, "a personal link is for a member of the band or a named person, with a fee from 0 to 100000 euro")
		return
	case err != nil:
		eventErr(w, err)
		return
	}
	if p.Personal() {
		s.briefCutRefs(r, m.Workspace.ID, id)
	}
	e, _ := s.st.Event(r.Context(), m.Workspace.ID, id)
	scheme := "http"
	if secure(r) {
		scheme = "https"
	}
	path := "/optreden/" + tok
	writeJSON(w, http.StatusCreated, map[string]string{"ref": ref, "path": path, "url": scheme + "://" + r.Host + path, "until": briefUntil(e)})
}

func (s *server) revokeBriefLink(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	cams, _ := s.st.CamerasOfBrief(ctx, id, r.PathValue("ref"))
	if err := s.st.RevokeBriefLink(ctx, member(r).Workspace.ID, id, r.PathValue("ref")); err != nil {
		eventErr(w, err)
		return
	}
	// A camera riding on this brief (camera.go) is withdrawn with it.
	for _, cam := range cams {
		if s.st.RevokeCamera(ctx, cam, member(r).DisplayName) == nil {
			s.fw.broadcast.Lock()
			s.stopCameraStream(ctx, cam)
			s.fw.broadcast.Unlock()
		}
	}
	// A confirmed outsider's part opens again (E14): the line-ups redraw.
	s.hub.publish(member(r).Workspace.ID, liveEvent{Type: "changed", Topic: "planner"})
	w.WriteHeader(http.StatusNoContent)
}

// goneHTML: the short page of a link that stopped working, in the visitor's language.
func goneHTML(t pubText, title, head, line string) string {
	e := html.EscapeString
	return `<!doctype html><html lang="` + t.Lang + `"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>` + e(title) + `</title><body style="font:16px system-ui;margin:2em"><h1>` + e(head) + `</h1><p>` + e(line) + `</p></body></html>`
}

// publicBrief serves an event brief link as a self-contained page.
func (s *server) publicBrief(w http.ResponseWriter, r *http.Request) {
	ws, ev, show, ok := s.briefByToken(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	h := w.Header()
	t := s.publicText(w, r)
	if show.Personal() {
		// Met echte tekst: the text only for a person who opened it here (W91, brieftext.go).
		gate := show.Lyrics && !s.briefTextOpen(r, r.PathValue("token"))
		if gate {
			show.Lyrics = false
		}
		v, err := s.personalBrief(r, t, ws, ev, show)
		if err != nil {
			serverErr(w, err)
			return
		}
		v.Gate = gate
		h.Set("Content-Type", "text/html; charset=utf-8")
		io.WriteString(w, personalBriefPage(t, r, v, s.baseURL(r), "/optreden/"+url.PathEscape(r.PathValue("token"))))
		return
	}
	v := briefView{Band: ws.Name, Day: t.Long(ev.Day), Until: t.Long(briefUntil(ev)), Place: ev.Place, Start: ev.Start,
		Origin: s.baseURL(r), Path: "/optreden/" + url.PathEscape(r.PathValue("token"))}
	if ev.Details != nil {
		v.Details = ev.Details.Public()
		if show.Contact {
			v.Contact, v.Phone = ev.Details.Contact, ev.Details.Phone
		}
		if show.Catering {
			v.Catering = ev.Details.Catering
		}
	}
	if show.Plot {
		p, err := s.st.GigPlot(ctx, ws.ID, ev.ID)
		if err != nil {
			serverErr(w, err)
			return
		}
		b, _, err := s.stageBody(ctx, ws.ID, ev.ID, p)
		if err != nil {
			serverErr(w, err)
			return
		}
		if len(b.Items) > 0 || len(b.Inputs) > 0 || b.Note != "" {
			v.Plot = &b
		}
	}
	if show.Setlist && ev.Setlist != 0 {
		if sl, err := s.st.Setlist(ctx, ws.ID, ev.Setlist); err == nil {
			v.Titles = s.setlistSlotTitles(ctx, ws.ID, sl)
		}
	}
	if show.Needs {
		if n, err := s.st.RoomNeedsOf(ctx, ws.ID, ev.ID); err == nil && !n.Empty() {
			v.Needs = &n
		}
	}
	v.Changed, _ = s.st.GigChanges(ctx, ws.ID, ev.ID, show.CreatedAt, show.Setlist)
	h.Set("Content-Type", "text/html; charset=utf-8")
	io.WriteString(w, briefPage(t, r, v))
}

func briefHeaders(w http.ResponseWriter) {
	h := w.Header()
	h.Set("Cache-Control", "no-store")
	h.Set("X-Robots-Tag", "noindex")
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; media-src 'self'; base-uri 'none'; form-action 'self'")
}

func briefGonePage(w http.ResponseWriter, r *http.Request) {
	t := textFor(requestLang(r))
	langHeaders(w, r, t.Lang)
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(http.StatusNotFound)
	io.WriteString(w, goneHTML(t, t.T("pub.p.gig"), t.T("pub.g.goneH"), t.T("pub.g.gone")))
}

// briefByToken resolves the path's token to an open link; false after
// answering 404 (revoked, deleted, not confirmed, after the day after the gig).
func (s *server) briefByToken(w http.ResponseWriter, r *http.Request) (store.Workspace, store.Event, store.Brief, bool) {
	briefHeaders(w)
	tok := r.PathValue("token")
	if tok == "" || len(tok) > 64 {
		briefGonePage(w, r)
		return store.Workspace{}, store.Event{}, store.Brief{}, false
	}
	ws, ev, b, err := s.st.BriefByToken(r.Context(), tok)
	if errors.Is(err, store.ErrNotFound) || err == nil && !store.BriefOpen(ev, b.Personal(), time.Now().Format("2006-01-02")) {
		briefGonePage(w, r)
		return ws, ev, b, false
	}
	if err != nil {
		serverErr(w, err)
		return ws, ev, b, false
	}
	return ws, ev, b, true
}

// briefView is everything the page may show: the allowlist.
type briefView struct {
	Band, Day, Until, Place, Start string
	Details                        store.GigDetails // Public() only
	Contact, Phone                 string           // when ticked
	Catering                       string           // when ticked
	Plot                           *plotBody        // when ticked
	Titles                         []string         // when ticked
	Needs                          *store.RoomNeeds // when ticked: counts and kinds, never names
	Changed                        store.GigChange  // set (when ticked) and times changed since the link was made
	Origin, Path                   string           // for the chat preview and the calendar entry
}

// changedCSS: the line that says what changed since the link was made.
const changedCSS = `.changed{background:#fff4d6;border-left:3px solid #b7791f;padding:8px 10px;border-radius:0 6px 6px 0;margin:6px 0 10px}
.needs p{margin:0 0 6px}`

// changedHTML: "Gewijzigd op dinsdag 15 december: set, tijden" (S87), or
// nothing when nothing changed after the link was made.
func changedHTML(t pubText, c store.GigChange) string {
	if c.At == 0 || len(c.Parts) == 0 {
		return ""
	}
	parts := make([]string, len(c.Parts))
	for i, p := range c.Parts {
		parts[i] = t.T(map[string]string{"set": "pub.g.changedSet", "tijden": "pub.g.changedTimes"}[p])
	}
	day := t.Long(time.Unix(c.At, 0).Format("2006-01-02"))
	return `<p class="changed" role="status"><b>` + html.EscapeString(t.T("pub.g.changed", "day", day)) + `</b> ` + html.EscapeString(strings.Join(parts, ", ")) + `</p>`
}

// needsHTML: what the band asks of the room and brings itself.
func needsHTML(t pubText, n store.RoomNeeds) string {
	e := html.EscapeString
	var sb strings.Builder
	sb.WriteString(`<h2>` + e(t.T("pub.g.needs")) + `</h2><div class="needs">`)
	if len(n.Ask) > 0 {
		sb.WriteString(`<p class="ask"><b>` + e(t.T("pub.g.needsAsk")) + `</b> ` + e(strings.Join(n.Ask, ", ")) + `</p>`)
	}
	if len(n.Bring) > 0 {
		sb.WriteString(`<p class="bring"><b>` + e(t.T("pub.g.needsBring")) + `</b> ` + e(strings.Join(n.Bring, ", ")) + `</p>`)
	}
	sb.WriteString(`</div>`)
	return sb.String()
}

func briefPage(t pubText, r *http.Request, v briefView) string {
	e := html.EscapeString
	var sb strings.Builder
	sb.WriteString(`<!doctype html><html lang="` + t.Lang + `"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><meta name="robots" content="noindex">`)
	sb.WriteString(linkCardMeta(v.Origin, t.T("pub.p.gig")+" · "+v.Band+" · "+v.Day, t.T("pub.g.desc")))
	sb.WriteString(`<title>` + e(t.T("pub.p.gig")) + ` · ` + e(v.Band) + `</title><style>` + plotCSS + `
dl{display:grid;grid-template-columns:max-content 1fr;gap:4px 14px;margin:0 0 14px}dt{color:#6b645c}dd{margin:0}
ol{padding-left:1.4em}a{color:#141210}h2{font:700 18px Archivo,Inter,system-ui,sans-serif;margin:18px 0 6px}
.cal{display:inline-flex;align-items:center;min-height:44px;padding:0 14px;border:1px solid #d8d2ca;border-radius:8px;text-decoration:none;font-weight:650;margin:4px 0 8px}
` + changedCSS + langCSS + `</style></head><body>`)
	sb.WriteString(`<h1>` + e(t.T("pub.p.gig")) + ` · ` + e(v.Band) + `</h1><p class="sub">` + e(v.Day))
	if v.Place != "" {
		sb.WriteString(` · ` + e(v.Place))
	}
	sb.WriteString(`</p>` + changedHTML(t, v.Changed))
	d := v.Details
	if d.SetStart == "" {
		d.SetStart = v.Start
	}
	var times []string
	for _, x := range [][2]string{{t.T("pub.g.load"), d.LoadIn}, {t.T("pub.g.soundcheck"), d.Soundcheck}, {t.T("pub.g.doors"), d.Doors}, {t.T("pub.g.setStart"), d.SetStart}, {t.T("pub.g.curfew"), d.Curfew}} {
		if x[1] != "" {
			times = append(times, `<dt>`+x[0]+`</dt><dd>`+e(x[1])+`</dd>`)
		}
	}
	if len(times) > 0 {
		sb.WriteString(`<h2>` + t.T("pub.g.times") + `</h2><dl class="times">` + strings.Join(times, "") + `</dl>`)
	}
	var facts []string
	for _, x := range [][2]string{{t.T("pub.g.place"), v.Place}, {t.T("pub.g.address"), d.Address}, {t.T("pub.g.parking"), d.Parking}} {
		if x[1] != "" {
			facts = append(facts, `<dt>`+x[0]+`</dt><dd>`+e(x[1])+`</dd>`)
		}
	}
	if v.Contact != "" || v.Phone != "" {
		c := e(v.Contact)
		if v.Phone != "" {
			tel := strings.Map(func(r rune) rune {
				if r == '+' || r >= '0' && r <= '9' {
					return r
				}
				return -1
			}, v.Phone)
			c = strings.TrimSpace(c + ` <a href="tel:` + e(tel) + `">` + e(v.Phone) + `</a>`)
		}
		facts = append(facts, `<dt>`+t.T("pub.g.contact")+`</dt><dd class="contact">`+c+`</dd>`)
	}
	if v.Catering != "" {
		facts = append(facts, `<dt>`+t.T("pub.g.catering")+`</dt><dd class="catering">`+e(v.Catering)+`</dd>`)
	}
	if len(facts) > 0 {
		sb.WriteString(`<h2>` + t.T("pub.g.where") + `</h2><dl class="facts">` + strings.Join(facts, "") + `</dl>`)
	}
	if v.Path != "" {
		sb.WriteString(`<a class="cal" href="` + e(v.Path+"/agenda.ics") + `">` + t.T("pub.g.ics") + `</a>`)
	}
	if len(v.Titles) > 0 {
		sb.WriteString(`<h2>` + t.T("pub.g.setlist") + `</h2><ol class="set">`)
		for _, t := range v.Titles {
			sb.WriteString(`<li>` + e(t) + `</li>`)
		}
		sb.WriteString(`</ol>`)
	}
	if v.Plot != nil {
		sb.WriteString(`<h2>` + t.T("pub.g.plot") + `</h2>` + plotSection(t, *v.Plot))
	}
	if v.Needs != nil {
		sb.WriteString(needsHTML(t, *v.Needs))
	}
	sb.WriteString(`<p class="foot">` + e(t.T("pub.g.footBrief", "until", v.Until)) + `</p>` + langSwitchHTML(t, r) + `</body></html>`)
	return sb.String()
}

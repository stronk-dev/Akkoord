package server

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"html"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// One gig link for crew and the room (DESIGN §13). /optreden/{token} is the
// one address an outsider gets for a gig:
//
//	a brief link      (event_brief_links)  times, place, the ticked parts; or a personal brief
//	a task's link     (crew_jobs.invite_hash) the gig for one crew task, with a claim by name
//	a stage plot link (stage_plot_links)   the band's standing stage plan and input list
//
//	GET  /optreden/{token}             the page
//	POST /optreden/{token}             a task's link only: action=claim&name=… or action=withdraw
//	GET  /optreden/{token}/agenda.ics  the gig as one calendar entry (brief and task links)
//	GET  /podiumplan/{token}           old stage plot links: 308 to /optreden/{token}
//
// A task's link is made by "Gast uitnodigen" on the task (crew.go, action
// invite) and sent to one person. Before the task is taken it shows the
// day, the times, the place, the address and parking, and what the task
// is; the person types a name and has the task, without an account. Then
// it shows the handover the band picked for that task: the contact, the
// setlist's titles and, for sound, the stage plan. Never song text, member
// lists or contacts, fees, recordings or the draaiboek notes. Anyone with
// an account can still sign up in the app with the same token
// (/ik#crew=…, G05). The link stops working when the band frees the task,
// replaces or revokes the link, cancels the task, the gig is no longer a
// confirmed gig, or at noon on the day after it (store.CrewExpiry).

// crewLink: a task's link, resolved.
type crewLink struct {
	Job, Event, WS       int64
	Role, Brief, Contact string
	Band, Status         string
	Guest                string // the name the task was taken under, by this link
	Taken                bool   // a confirmed helper with an account has it
	Setlist              int64
	Ev                   store.Event
}

var crewRoleNames = map[string]string{
	"welcome": "Ontvangst", "door": "Deur", "merch": "Merch", "photo": "Fotografie",
	"sound": "Geluid", "house": "Huisband", "close": "Afbouw",
}

func crewRoleName(role string) string {
	if n, ok := crewRoleNames[role]; ok {
		return n
	}
	return "Taak"
}

// crewRole: the task's name in the page's language.
func (t pubText) crewRole(role string) string {
	if _, ok := crewRoleNames[role]; ok {
		return t.T("pub.crew." + role)
	}
	return t.T("pub.crew.task")
}

// crewLinkByToken resolves a task's invite token to an open task: the gig
// is a confirmed gig and not yet over (store.CrewExpiry).
func crewLinkByToken(ctx context.Context, db crewQuery, token string) (crewLink, error) {
	var c crewLink
	var details string
	err := db.QueryRowContext(ctx, `SELECT j.id,j.role,j.brief,j.contact,e.id,e.workspace_id,w.name,w.status,coalesce(e.setlist_id,0),
  e.day,e.part,coalesce(e.start,''),e.place,coalesce(e.details,''),e.rev,e.updated_at,
  coalesce((SELECT name FROM crew_guests WHERE job_id=j.id),''),
  EXISTS(SELECT 1 FROM crew_active h WHERE h.job_id=j.id AND h.state='confirmed')
 FROM crew_jobs j JOIN events e ON e.id=j.event_id AND e.workspace_id=j.workspace_id JOIN workspaces w ON w.id=j.workspace_id
 WHERE j.invite_hash=? AND e.kind='optreden' AND e.state='bevestigd'`, store.HashToken(token)).Scan(
		&c.Job, &c.Role, &c.Brief, &c.Contact, &c.Event, &c.WS, &c.Band, &c.Status, &c.Setlist,
		&c.Ev.Day, &c.Ev.Part, &c.Ev.Start, &c.Ev.Place, &details, &c.Ev.Rev, &c.Ev.UpdatedAt, &c.Guest, &c.Taken)
	if errors.Is(err, sql.ErrNoRows) {
		return c, store.ErrNotFound
	}
	if err != nil {
		return c, err
	}
	if store.CrewExpiry(c.Ev.Day) <= time.Now().Unix() {
		return c, store.ErrNotFound
	}
	c.Ev.ID, c.Ev.Kind, c.Ev.State = c.Event, "optreden", "bevestigd"
	var d store.GigDetails
	if details != "" && json.Unmarshal([]byte(details), &d) == nil && !d.Empty() {
		p := d.Public()
		c.Ev.Details = &p
	}
	return c, nil
}

// gigLink serves /optreden/{token}: a task's link, an old stage plot link
// or a brief link (publicBrief, which also answers a dead link).
func (s *server) gigLink(w http.ResponseWriter, r *http.Request) {
	tok := r.PathValue("token")
	if tok != "" && len(tok) <= 64 {
		// A camera link (camera.go), also one riding on a personal brief.
		if s.cameraPage(w, r, tok) {
			return
		}
		ctx := r.Context()
		c, err := crewLinkByToken(ctx, s.st.DB, tok)
		if err == nil {
			s.crewLinkPage(w, r, c, r.URL.Query().Get("m"))
			return
		}
		if !errors.Is(err, store.ErrNotFound) {
			briefHeaders(w)
			serverErr(w, err)
			return
		}
		ws, p, err := s.st.PlotByToken(ctx, tok)
		if err == nil {
			briefHeaders(w)
			b, _, err := s.stageBody(ctx, ws.ID, 0, p)
			if err != nil {
				serverErr(w, err)
				return
			}
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			io.WriteString(w, plotPage(s.publicText(w, r), r, ws.Name, b, p.UpdatedAt))
			return
		}
		if !errors.Is(err, store.ErrNotFound) {
			briefHeaders(w)
			serverErr(w, err)
			return
		}
		if s.billVenue(w, r, tok) {
			return
		}
	}
	s.publicBrief(w, r)
}

// gigLinkICS: the calendar entry of a task's link or a brief link.
func (s *server) gigLinkICS(w http.ResponseWriter, r *http.Request) {
	tok := r.PathValue("token")
	if tok != "" && len(tok) <= 64 {
		c, err := crewLinkByToken(r.Context(), s.st.DB, tok)
		if err == nil {
			briefHeaders(w)
			h := w.Header()
			h.Set("Content-Type", "text/calendar; charset=utf-8")
			h.Set("Content-Disposition", `attachment; filename="optreden.ics"`)
			io.WriteString(w, icsCalendar(c.Band, r.Host, []store.FeedBand{{Name: c.Band, UID: "crew", Events: []store.Event{c.Ev}}}, nil))
			return
		}
		if !errors.Is(err, store.ErrNotFound) {
			briefHeaders(w)
			serverErr(w, err)
			return
		}
		if s.billVenueICS(w, r, tok) {
			return
		}
	}
	s.publicBriefICS(w, r)
}

// oldPlotLink keeps a /podiumplan/{token} link from before the merge working.
func (s *server) oldPlotLink(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	h.Set("Cache-Control", "no-store")
	h.Set("X-Robots-Tag", "noindex")
	tok := r.PathValue("token")
	if tok == "" || len(tok) > 64 {
		briefHeaders(w)
		briefGonePage(w, r)
		return
	}
	http.Redirect(w, r, "/optreden/"+url.PathEscape(tok), http.StatusPermanentRedirect)
}

// claimCrewLink takes or returns a task by its link: a plain form post
// from the page, without an account or script. The token is the
// credential; a post from another site is refused.
func (s *server) claimCrewLink(w http.ResponseWriter, r *http.Request) {
	briefHeaders(w)
	tok := r.PathValue("token")
	back := "/optreden/" + url.PathEscape(tok)
	if o := r.Header.Get("Origin"); o != "" && o != "null" {
		if u, err := url.Parse(o); err != nil || u.Host != r.Host {
			http.Error(w, "cross-site form", http.StatusForbidden)
			return
		}
	}
	if r.Header.Get("Sec-Fetch-Site") == "cross-site" {
		http.Error(w, "cross-site form", http.StatusForbidden)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 4<<10)
	if tok == "" || len(tok) > 64 || r.ParseForm() != nil {
		briefGonePage(w, r)
		return
	}
	action, name := r.PostForm.Get("action"), cleanName(r.PostForm.Get("name"), 60)
	if action != "claim" && action != "withdraw" || action == "claim" && name == "" {
		http.Redirect(w, r, back+"?m=naam", http.StatusSeeOther)
		return
	}
	ctx := r.Context()
	tx, err := s.st.DB.BeginTx(ctx, nil)
	if err != nil {
		serverErr(w, err)
		return
	}
	defer tx.Rollback()
	c, err := crewLinkByToken(ctx, tx, tok)
	if errors.Is(err, store.ErrNotFound) {
		briefGonePage(w, r)
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	if c.Status == store.BandReadonly {
		http.Redirect(w, r, back+"?m=dicht", http.StatusSeeOther)
		return
	}
	msg := ""
	switch {
	case action == "claim" && c.Guest != "":
		msg = "al"
	case action == "claim" && c.Taken:
		msg = "bezet"
	case action == "claim":
		_, err = tx.ExecContext(ctx, `INSERT INTO crew_guests(job_id,name) VALUES(?,?)`, c.Job, name)
		msg = "ja"
	case c.Guest == "":
		msg = ""
	default:
		_, err = tx.ExecContext(ctx, `DELETE FROM crew_guests WHERE job_id=?`, c.Job)
		msg = "af"
	}
	changed := msg == "ja" || msg == "af"
	if err == nil && changed {
		_, err = tx.ExecContext(ctx, `UPDATE crew_jobs SET rev=rev+1 WHERE id=?`, c.Job)
	}
	if err == nil && changed {
		_, err = tx.ExecContext(ctx, `INSERT INTO notices(member_id,kind,event_id,day,what,created_at)
       SELECT member_id,'crew',?,?,?,? FROM crew_candidates WHERE host=? AND workspace_id=host AND tier='lid'`,
			c.Event, c.Ev.Day, "host:"+strconv.FormatInt(c.Job, 10), time.Now().UnixMilli(), c.WS)
	}
	var audience []int64
	if err == nil && changed {
		audience, err = crewIDs(ctx, tx, `SELECT id FROM members WHERE workspace_id=? AND removed_at IS NULL AND tier IN ('lid','invaller','aanhang')`, c.WS)
	}
	if err == nil {
		err = tx.Commit()
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	if changed {
		s.hub.publishMembers(audience, liveEvent{Type: "changed", Topic: "crew"})
		s.pingNotices(r, audience)
	}
	if msg != "" {
		back += "?m=" + msg
	}
	http.Redirect(w, r, back, http.StatusSeeOther)
}

// crewLinkPage: the gig for one crew task, built from a fixed list of
// fields (the allowlist in the comment at the top).
func (s *server) crewLinkPage(w http.ResponseWriter, r *http.Request, c crewLink, msg string) {
	briefHeaders(w)
	h := w.Header()
	h.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self'")
	tok := r.PathValue("token")
	base := "/optreden/" + url.PathEscape(tok)
	e := html.EscapeString
	t := s.publicText(w, r)
	role := t.crewRole(c.Role)
	day := t.Long(c.Ev.Day)
	mine := c.Guest != ""
	var plot *plotBody
	var titles []string
	if mine {
		ctx := r.Context()
		if c.Role == "sound" {
			p, err := s.st.GigPlot(ctx, c.WS, c.Event)
			if err != nil {
				serverErr(w, err)
				return
			}
			if b, _, err := s.stageBody(ctx, c.WS, c.Event, p); err == nil && (len(b.Items) > 0 || len(b.Inputs) > 0 || b.Note != "") {
				plot = &b
			}
		}
		if c.Setlist != 0 {
			if sl, err := s.st.Setlist(ctx, c.WS, c.Setlist); err == nil {
				for _, x := range s.setlistSongs(ctx, c.WS, sl) {
					titles = append(titles, x.Title)
				}
			}
		}
	}
	var sb strings.Builder
	title := t.T("pub.p.gig") + " · " + c.Band + " · " + day
	desc := t.T("pub.crew.desc", "task", role)
	sb.WriteString(`<!doctype html><html lang="` + t.Lang + `"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><meta name="robots" content="noindex">`)
	sb.WriteString(linkCardMeta(s.baseURL(r), title, desc))
	sb.WriteString(`<title>` + e(title) + `</title><style>` + plotCSS + `
dl{display:grid;grid-template-columns:max-content 1fr;gap:4px 14px;margin:0 0 14px}dt{color:#6b645c}dd{margin:0;overflow-wrap:anywhere}
a{color:#141210}h2{font:700 18px Archivo,Inter,system-ui,sans-serif;margin:18px 0 6px}ol{padding-left:1.4em}
.task{font-size:17px;margin:6px 0 2px}.brief{white-space:pre-wrap;background:#f6f3ef;border-radius:8px;padding:8px 12px;margin:6px 0;overflow-wrap:anywhere}
.msg{background:#eef6ee;border-left:3px solid #2f7d32;padding:8px 10px;border-radius:0 6px 6px 0}.msg.warn{background:#fdf1ee;border-left-color:#e2462c}
.claim{display:grid;gap:8px;max-width:420px;margin:8px 0}.claim label{display:grid;gap:4px;font-weight:650}
.claim input{font:inherit;min-height:44px;padding:0 10px;border:1px solid #bdb8b1;border-radius:8px;box-sizing:border-box;width:100%}
button,.cal{font:inherit;display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 14px;border:1px solid #d8d2ca;border-radius:8px;background:#fff;color:#141210;text-decoration:none;font-weight:650;cursor:pointer;box-sizing:border-box}
button.pri{background:#141210;color:#fff;border-color:#141210}.cal{margin:4px 0 8px}.app{color:#6b645c;font-size:14px}
` + langCSS + `</style></head><body>`)
	sb.WriteString(`<h1>` + e(t.T("pub.p.gig")) + ` · ` + e(c.Band) + `</h1><p class="sub">` + e(day))
	if c.Ev.Place != "" {
		sb.WriteString(` · ` + e(c.Ev.Place))
	}
	sb.WriteString(`</p><p class="task">` + e(t.T("pub.crew.yourTask")) + ` <b class="role">` + e(role) + `</b>`)
	if mine {
		sb.WriteString(` · <b class="who">` + e(c.Guest) + `</b>`)
	}
	sb.WriteString(`</p>`)
	if c.Brief != "" {
		sb.WriteString(`<p class="brief">` + e(c.Brief) + `</p>`)
	}
	switch msg {
	case "ja":
		if mine {
			sb.WriteString(`<p class="msg" role="status">` + e(t.T("pub.crew.msgYes")) + `</p>`)
		}
	case "af":
		if !mine {
			sb.WriteString(`<p class="msg" role="status">` + e(t.T("pub.crew.msgOff")) + `</p>`)
		}
	case "bezet":
		sb.WriteString(`<p class="msg warn" role="alert">` + e(t.T("pub.crew.msgTaken")) + `</p>`)
	case "naam":
		sb.WriteString(`<p class="msg warn" role="alert">` + e(t.T("pub.ask.name")) + `</p>`)
	case "dicht":
		sb.WriteString(`<p class="msg warn" role="alert">` + e(t.T("pub.crew.msgClosed")) + `</p>`)
	}
	d := store.GigDetails{}
	if c.Ev.Details != nil {
		d = *c.Ev.Details
	}
	if d.SetStart == "" {
		d.SetStart = c.Ev.Start
	}
	var times []string
	for _, x := range [][2]string{{t.T("pub.g.load"), d.LoadIn}, {t.T("pub.g.soundcheck"), d.Soundcheck}, {t.T("pub.g.doors"), d.Doors}, {t.T("pub.g.setStart"), d.SetStart}, {t.T("pub.g.setEnd"), d.SetEnd}, {t.T("pub.g.curfew"), d.Curfew}} {
		if x[1] != "" {
			times = append(times, `<dt>`+x[0]+`</dt><dd>`+e(x[1])+`</dd>`)
		}
	}
	if len(times) > 0 {
		sb.WriteString(`<h2>` + t.T("pub.g.times") + `</h2><dl class="times">` + strings.Join(times, "") + `</dl>`)
	}
	var facts []string
	for _, x := range [][2]string{{t.T("pub.g.place"), c.Ev.Place}, {t.T("pub.g.address"), d.Address}, {t.T("pub.g.parking"), d.Parking}} {
		if x[1] != "" {
			facts = append(facts, `<dt>`+x[0]+`</dt><dd>`+e(x[1])+`</dd>`)
		}
	}
	if mine && c.Contact != "" {
		facts = append(facts, `<dt>`+t.T("pub.g.contact")+`</dt><dd class="contact">`+e(c.Contact)+`</dd>`)
	}
	if len(facts) > 0 {
		sb.WriteString(`<h2>` + t.T("pub.g.where") + `</h2><dl class="facts">` + strings.Join(facts, "") + `</dl>`)
	}
	sb.WriteString(`<a class="cal" href="` + e(base+"/agenda.ics") + `">` + t.T("pub.g.ics") + `</a>`)
	switch {
	case mine:
		if len(titles) > 0 {
			sb.WriteString(`<h2>` + t.T("pub.g.setlist") + `</h2><ol class="set">`)
			for _, x := range titles {
				sb.WriteString(`<li>` + e(x) + `</li>`)
			}
			sb.WriteString(`</ol>`)
		}
		if plot != nil {
			sb.WriteString(`<h2>` + t.T("pub.g.plot") + `</h2>` + plotSection(t, *plot))
		}
		sb.WriteString(`<h2>` + e(t.T("pub.crew.withdrawH")) + `</h2><form method="post" action="` + e(base) + `" class="claim"><input type="hidden" name="action" value="withdraw"><button>` + e(t.T("pub.crew.withdraw")) + `</button></form>`)
	case c.Taken:
		sb.WriteString(`<p class="msg warn">` + e(t.T("pub.crew.given")) + `</p>`)
	default:
		sb.WriteString(`<h2>` + e(t.T("pub.crew.joinH")) + `</h2><form method="post" action="` + e(base) + `" class="claim" id="claim"><input type="hidden" name="action" value="claim">
<label for="name">` + e(t.T("pub.p.askName")) + `<input id="name" name="name" maxlength="60" autocomplete="name" required></label>
<button class="pri">` + e(t.T("pub.crew.claim")) + `</button></form>
<p class="app">` + e(t.T("pub.crew.noAccount")) + ` <a href="/ik#crew=` + e(tok) + `">` + e(t.T("pub.crew.inApp")) + `</a>.</p>`)
	}
	until := time.Unix(store.CrewExpiry(c.Ev.Day), 0).Format("2006-01-02")
	sb.WriteString(`<p class="foot">` + e(t.T("pub.crew.foot", "until", t.Long(until))) + `</p>` + langSwitchHTML(t, r) + `</body></html>`)
	h.Set("Content-Type", "text/html; charset=utf-8")
	io.WriteString(w, sb.String())
}

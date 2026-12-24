package server

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"log/slog"
	"mime/multipart"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/stronk-dev/akkoord/internal/store"
)

// A pupil sends a take to the teacher through the lesbrief (S98, DESIGN
// §13a). The teacher who made a link switches Opnames van leerlingen
// ontvangen on; the lesbrief then links to a send page. A pupil has no
// account: on the first send from a device they type the name the teacher
// knows them by, say whether they are 16 or older, and consent; under 16 a
// parent ticks it on that device. The consent record's receipt token lives
// in an HttpOnly cookie for this one link and in the pupil's own receipt
// link (Jouw opnames), which shows their takes and the teacher's remarks,
// and where they withdraw. Only the link's maker hears a take (the privacy
// wall below, and store.VisibleTo). Every page here works without script.
//
//	GET  /lesbrief/{token}/stuur[?taak=n]            the send page (steps, then the file form)
//	POST /lesbrief/{token}/stuur/stap                 name and age → the consent step
//	POST /lesbrief/{token}/stuur/toestemming          the consent → cookie, back to the file form
//	POST /lesbrief/{token}/stuur                      multipart file (and taak) → the receipt page
//	GET  /lesbrief/{token}/jij/{receipt}              Jouw opnames
//	GET  /lesbrief/{token}/jij/{receipt}/opname/{n}   a take's listening copy
//	POST /lesbrief/{token}/jij/{receipt}/wis/{n}      the pupil erases one take
//	GET  /lesbrief/{token}/jij/{receipt}/intrekken    confirm withdrawal
//	POST /lesbrief/{token}/jij/{receipt}/intrekken    withdraw: everything of this pupil is erased
//
// The maker (signed in):
//
//	PUT    /api/setlists/{id}/lesbrief/{ref}/inbox               {on, erase}
//	GET    /api/setlists/{id}/lesbrief/{ref}/inbox               {on, takes: [...]} (Ingeleverd)
//	DELETE /api/setlists/{id}/lesbrief/{ref}/inbox/pupils/{pupil} Alles van deze leerling wissen
//	POST   /api/setlists/{id}/lesbrief/{ref}/inbox/pupils/{pupil}/block

const (
	lessonCookie      = "ak_lb"  // the receipt token of this device's pupil on this link
	lessonNonceCookie = "ak_lbn" // before consent: binds the step forms to this browser
	lessonMaxUpload   = 64 << 20 // one request, under the proxy's cap
	lessonMaxSeconds  = 15 * 60
)

func (s *server) lessonInboxRoutes(mux *http.ServeMux) {
	l := s.limits.limit
	mux.HandleFunc("GET /lesbrief/{token}/stuur", l(s.lessonSendPage))
	mux.HandleFunc("POST /lesbrief/{token}/stuur/stap", l(s.lessonSendStep))
	mux.HandleFunc("POST /lesbrief/{token}/stuur/toestemming", l(s.lessonSendConsent))
	mux.HandleFunc("POST /lesbrief/{token}/stuur", l(s.lessonSendTake))
	mux.HandleFunc("GET /lesbrief/{token}/jij/{receipt}", l(s.lessonReceipt))
	mux.HandleFunc("GET /lesbrief/{token}/jij/{receipt}/opname/{n}", l(s.lessonReceiptAudio))
	mux.HandleFunc("POST /lesbrief/{token}/jij/{receipt}/wis/{n}", l(s.lessonReceiptErase))
	mux.HandleFunc("GET /lesbrief/{token}/jij/{receipt}/intrekken", l(s.lessonWithdrawPage))
	mux.HandleFunc("POST /lesbrief/{token}/jij/{receipt}/intrekken", l(s.lessonWithdraw))
	mux.Handle("PUT /api/setlists/{id}/lesbrief/{ref}/inbox", s.auth(s.putLessonInbox))
	mux.Handle("GET /api/setlists/{id}/lesbrief/{ref}/inbox", s.auth(s.getLessonInbox))
	mux.Handle("DELETE /api/setlists/{id}/lesbrief/{ref}/inbox/pupils/{pupil}", s.auth(s.eraseLessonPupil))
	mux.Handle("POST /api/setlists/{id}/lesbrief/{ref}/inbox/pupils/{pupil}/block", s.auth(s.blockLessonPupil))
}

// ---------- the privacy wall (P2) ----------

// pupilTakeRoutes: the only recordings routes that reach a pupil's take,
// and only for its uploader (the link's maker): open, hear, its waveform,
// the remarks, seen, and deleting it. Everything else (share, helpers,
// publish, Partijen, renders, release, recut, move, tracks, edits, jobs,
// a share link) answers 403: the take never becomes the band's.
var pupilTakeRoutes = map[string]bool{
	"GET /api/recordings/{id}":                    true,
	"DELETE /api/recordings/{id}":                 true,
	"GET /api/recordings/{id}/audio":              true,
	"GET /api/recordings/{id}/peaks":              true,
	"GET /api/recordings/{id}/comments":           true,
	"POST /api/recordings/{id}/comments":          true,
	"PUT /api/recordings/{id}/comments/{cid}":     true,
	"DELETE /api/recordings/{id}/comments/{cid}":  true,
	"POST /api/recordings/{id}/seen":              true,
	"GET /api/recordings/{id}/changes":            true,
	"POST /api/recordings/{id}/changes/seen":      true,
	"GET /api/recordings/{id}/files":              true,
	"POST /api/recordings/{id}/jobs/{kind}/retry": true,
}

// pupilWall answers 403 when rec is a pupil's take and the route is not one
// of pupilTakeRoutes (s.recording calls it after the visibility check).
func pupilWall(w http.ResponseWriter, r *http.Request, rec store.Recording) bool {
	if !rec.Pupil || pupilTakeRoutes[r.Pattern] {
		return true
	}
	writeErr(w, http.StatusForbidden, "a pupil's take stays with the teacher")
	return false
}

// pupilRecording: rec is a pupil's take (also the parent of anything).
func (s *server) pupilRecording(ctx context.Context, ws, id int64) bool {
	rec, err := s.st.Recording(ctx, ws, id)
	return err == nil && rec.Pupil
}

// servePupilAudio plays a pupil's take: the listening copy without tags;
// without ffmpeg, an mp3 or wav with its tags cut out. The original is
// served to nobody (a phone memo can carry a place in its title).
func (s *server) servePupilAudio(w http.ResponseWriter, r *http.Request, rec store.Recording) {
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("Content-Disposition", "inline")
	if rec.State == "uploading" {
		writeErr(w, http.StatusNotFound, "upload not complete")
		return
	}
	if rec.Proxy != "" {
		if f, err := os.Open(s.derivedPath(rec.ID, "proxy."+rec.Proxy)); err == nil {
			defer f.Close()
			w.Header().Set("Content-Type", "audio/webm")
			http.ServeContent(w, r, "", time.Unix(rec.CreatedAt, 0), f)
			return
		}
	}
	if rec.Ext != "mp3" && rec.Ext != "wav" {
		writeErr(w, http.StatusNotFound, "listening copy not ready")
		return
	}
	f, err := s.original(r.Context(), rec.ID, rec.Ext)
	if err != nil {
		audioReadError(w, err)
		return
	}
	defer f.Close()
	rs, err := strippedAudio(f, rec.Ext, rec.Size)
	if err != nil {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	w.Header().Set("Content-Type", rec.Mime)
	http.ServeContent(w, r, "", time.Unix(rec.CreatedAt, 0), rs)
}

// ---------- the maker's side ----------

func (s *server) lessonInboxLink(w http.ResponseWriter, r *http.Request) (store.LessonBrief, bool) {
	id, ok := pathID(w, r)
	if !ok {
		return store.LessonBrief{}, false
	}
	m := member(r)
	b, err := s.lessonLink(r.Context(), m.Workspace.ID, id, r.PathValue("ref"))
	if err != nil {
		setlistErr(w, err)
		return b, false
	}
	if b.ByMember != m.ID {
		writeErr(w, http.StatusForbidden, "only the maker of the link receives takes")
		return b, false
	}
	return b, true
}

func (s *server) putLessonInbox(w http.ResponseWriter, r *http.Request) {
	var q struct {
		On    *bool `json:"on"`
		Erase bool  `json:"erase"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	if q.On == nil {
		writeErr(w, http.StatusBadRequest, "on required")
		return
	}
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	m := member(r)
	err := s.st.SetLessonInbox(r.Context(), m.Workspace.ID, id, r.PathValue("ref"), m.ID, *q.On, q.Erase)
	switch {
	case errors.Is(err, store.ErrNotLinkMaker):
		writeErr(w, http.StatusForbidden, "only the maker of the link receives takes")
	case err != nil:
		setlistErr(w, err)
	default:
		s.getLessonInbox(w, r)
	}
}

func (s *server) getLessonInbox(w http.ResponseWriter, r *http.Request) {
	b, ok := s.lessonInboxLink(w, r)
	if !ok {
		return
	}
	ws := member(r).Workspace.ID
	takes, err := s.st.LinkPupilTakes(r.Context(), ws, b.Ref)
	if err != nil {
		serverErr(w, err)
		return
	}
	var items []lessonItem
	for i := range takes {
		_, takes[i].TaskTitle = s.lessonTaskOf(r.Context(), ws, b, takes[i].Task, &items)
	}
	writeJSON(w, http.StatusOK, map[string]any{"on": b.InboxAt != 0, "takes": takes})
}

func (s *server) lessonPupilAction(w http.ResponseWriter, r *http.Request, act func(ctx context.Context, pupil int64, ref string) error) {
	b, ok := s.lessonInboxLink(w, r)
	if !ok {
		return
	}
	pupil, err := strconv.ParseInt(r.PathValue("pupil"), 10, 64)
	if err != nil || pupil <= 0 {
		writeErr(w, http.StatusBadRequest, "bad pupil")
		return
	}
	if err := act(r.Context(), pupil, b.Ref); err != nil {
		setlistErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) eraseLessonPupil(w http.ResponseWriter, r *http.Request) {
	s.lessonPupilAction(w, r, s.st.ErasePupil)
}

func (s *server) blockLessonPupil(w http.ResponseWriter, r *http.Request) {
	s.lessonPupilAction(w, r, s.st.BlockPupil)
}

// sweepLessonInbox runs with the hourly file maintenance.
func (s *server) sweepLessonInbox(ctx context.Context) {
	if n, err := s.st.SweepLessonInbox(ctx, time.Now()); err != nil {
		if ctx.Err() == nil {
			slog.Warn("lesson inbox sweep deferred", "err", err)
		}
	} else if n > 0 {
		s.sweepDeletedRecordings(ctx)
	}
}

// ---------- the pupil's side ----------

// lessonSend is one request on the send or receipt pages: the link, and the
// device's pupil when its cookie (or the receipt in the path) names one.
type lessonSend struct {
	ws    store.Workspace
	b     store.LessonBrief
	tok   string
	pupil *store.LessonPupil
	rcpt  string // the pupil's receipt token
	t     pubText
	base  string // /lesbrief/{token}
	// The file form only (S98 P4): the recorder bundle and its words.
	script string // hashed /assets/ path of lessonsend.js
	words  string // JSON of the recorder's words, for data-text
}

func lessonSendHeaders(w http.ResponseWriter) {
	h := w.Header()
	h.Set("Cache-Control", "no-store")
	h.Set("X-Robots-Tag", "noindex")
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; media-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'")
}

// lessonOpen resolves the link; with open, its inbox must be on and its
// maker still able to receive, else the calm page that says so.
func (s *server) lessonOpen(w http.ResponseWriter, r *http.Request, open bool) (*lessonSend, bool) {
	lessonSendHeaders(w)
	ws, b, tok, ok := s.lessonByToken(w, r)
	if !ok {
		return nil, false
	}
	x := &lessonSend{ws: ws, b: b, tok: tok, t: s.publicText(w, r), base: "/lesbrief/" + tok}
	if c, err := r.Cookie(lessonCookie); err == nil {
		if p, err := s.st.LessonPupilByReceipt(r.Context(), b.Ref, c.Value); err == nil {
			x.pupil, x.rcpt = &p, c.Value
		}
	}
	if open && (s.recDir == "" || !s.st.LessonInboxOpen(r.Context(), b.Ref)) {
		x.page(w, http.StatusNotFound, x.t.T("pub.ls.offH"), `<p>`+x.e(x.t.T("pub.ls.off"))+`</p>`+x.back())
		return nil, false
	}
	return x, true
}

func (x *lessonSend) e(s string) string { return html.EscapeString(s) }

func (x *lessonSend) back() string {
	return `<p class="links"><a href="` + x.e(x.base) + `">` + x.e(x.t.T("pub.ls.back")) + `</a></p>`
}

// formToken binds a form to this browser and link: a hash of the device's
// cookie (receipt or nonce) that a page on another site cannot read.
func lessonFormToken(ref, cookie string) string {
	h := sha256.Sum256([]byte("lbform\x00" + ref + "\x00" + cookie))
	return base64.RawURLEncoding.EncodeToString(h[:18])
}

func (s *server) setLessonCookie(w http.ResponseWriter, r *http.Request, base, name, value string, maxAge int) {
	http.SetCookie(w, &http.Cookie{Name: name, Value: value, Path: base, MaxAge: maxAge, HttpOnly: true, Secure: secure(r), SameSite: http.SameSiteLaxMode})
}

// nonce: the pre-consent cookie, made when missing.
func (x *lessonSend) nonce(s *server, w http.ResponseWriter, r *http.Request) string {
	if c, err := r.Cookie(lessonNonceCookie); err == nil && len(c.Value) >= 16 && len(c.Value) <= 64 {
		return c.Value
	}
	b := make([]byte, 16)
	rand.Read(b)
	v := base64.RawURLEncoding.EncodeToString(b)
	s.setLessonCookie(w, r, x.base, lessonNonceCookie, v, 0)
	return v
}

// formOK checks the posted form token against the cookie it was made from.
func (x *lessonSend) formOK(r *http.Request, cookie string) bool {
	got := r.FormValue("f")
	if cookie == "" || got == "" {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(got), []byte(lessonFormToken(x.b.Ref, cookie))) == 1
}

func (x *lessonSend) nonceOK(r *http.Request) bool {
	c, err := r.Cookie(lessonNonceCookie)
	return err == nil && x.formOK(r, c.Value)
}

// task: the assignment n of the practice list (1-based), its title for the page.
func (s *server) lessonTask(ctx context.Context, x *lessonSend, n int) (int, string) {
	return s.lessonTaskOf(ctx, x.ws.ID, x.b, n, nil)
}

// lessonTaskOf: assignment n of link b and its title; items, when not nil,
// caches the setlist's items across calls.
func (s *server) lessonTaskOf(ctx context.Context, ws int64, b store.LessonBrief, n int, cache *[]lessonItem) (int, string) {
	if n <= 0 || n > len(b.Practice) {
		return 0, ""
	}
	var items []lessonItem
	if cache != nil && *cache != nil {
		items = *cache
	} else {
		sl, err := s.st.Setlist(ctx, ws, b.Setlist)
		if err != nil {
			return 0, ""
		}
		items = s.lessonItems(ctx, ws, sl)
		if items == nil {
			items = []lessonItem{}
		}
		if cache != nil {
			*cache = items
		}
	}
	t := b.Practice[n-1]
	it := lessonTaskItem(t, items)
	if it == nil {
		return 0, ""
	}
	title := it.Title
	if t.Section != "" {
		title += " · " + t.Section
	}
	return n, title
}

func lessonTaskParam(r *http.Request) int {
	n, _ := strconv.Atoi(r.FormValue("taak"))
	if n < 0 || n > 200 {
		return 0
	}
	return n
}

// lessonSendPage: the first step, or with a consented device the file form.
func (s *server) lessonSendPage(w http.ResponseWriter, r *http.Request) {
	x, ok := s.lessonOpen(w, r, true)
	if !ok {
		return
	}
	task := lessonTaskParam(r)
	if x.pupil == nil {
		x.stepName(s, w, r, task, "", "", "", http.StatusOK)
		return
	}
	s.sendForm(w, r, x, task, "", http.StatusOK)
}

// stepName: Hoe noemt je docent je? and Ben je 16 jaar of ouder?
func (x *lessonSend) stepName(s *server, w http.ResponseWriter, r *http.Request, task int, label, age, msg string, code int) {
	t := x.t
	var sb strings.Builder
	sb.WriteString(`<p class="lead">` + x.e(t.T("pub.ls.lead")) + `</p>`)
	if msg != "" {
		sb.WriteString(`<p class="err" role="alert">` + x.e(msg) + `</p>`)
	}
	sb.WriteString(`<form method="post" action="` + x.e(x.base) + `/stuur/stap" class="card">`)
	sb.WriteString(`<input type="hidden" name="f" value="` + lessonFormToken(x.b.Ref, x.nonce(s, w, r)) + `"><input type="hidden" name="taak" value="` + strconv.Itoa(task) + `">`)
	sb.WriteString(`<label for="lbName">` + x.e(t.T("pub.ls.name")) + `</label><input id="lbName" name="naam" maxlength="30" required autocomplete="off" value="` + x.e(label) + `">`)
	sb.WriteString(`<p class="hint">` + x.e(t.T("pub.ls.nameHint")) + `</p>`)
	sb.WriteString(`<fieldset><legend>` + x.e(t.T("pub.ls.age")) + `</legend>`)
	for _, o := range [][2]string{{"16+", t.T("pub.ls.ageYes")}, {"under16", t.T("pub.ls.ageNo")}} {
		chk := ""
		if age == o[0] {
			chk = " checked"
		}
		sb.WriteString(`<label class="opt"><input type="radio" name="leeftijd" value="` + o[0] + `" required` + chk + `> ` + x.e(o[1]) + `</label>`)
	}
	sb.WriteString(`</fieldset><button type="submit">` + x.e(t.T("pub.ls.next")) + `</button></form>`)
	sb.WriteString(x.back())
	x.page(w, code, t.T("pub.ls.title"), sb.String())
}

func lessonLabel(s string) string {
	s = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return -1
		}
		return r
	}, strings.TrimSpace(s))
	if rs := []rune(s); len(rs) > 30 {
		s = string(rs[:30])
	}
	return strings.TrimSpace(s)
}

func (s *server) lessonSendStep(w http.ResponseWriter, r *http.Request) {
	x, ok := s.lessonOpen(w, r, true)
	if !ok {
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 4<<10)
	if err := r.ParseForm(); err != nil || !x.nonceOK(r) {
		x.stepName(s, w, r, 0, "", "", x.t.T("pub.ls.again"), http.StatusForbidden)
		return
	}
	task, label, age := lessonTaskParam(r), lessonLabel(r.PostFormValue("naam")), r.PostFormValue("leeftijd")
	if label == "" || (age != "16+" && age != "under16") {
		x.stepName(s, w, r, task, label, age, x.t.T("pub.ls.fill"), http.StatusBadRequest)
		return
	}
	x.stepConsent(s, w, r, task, label, age, "", http.StatusOK)
}

// stepConsent: the pupil's own tick (16+) or the parent screen (under 16).
func (x *lessonSend) stepConsent(s *server, w http.ResponseWriter, r *http.Request, task int, label, age, msg string, code int) {
	t := x.t
	var sb strings.Builder
	head := t.T("pub.ls.selfH")
	if age == "under16" {
		head = t.T("pub.ls.parentH")
	}
	if msg != "" {
		sb.WriteString(`<p class="err" role="alert">` + x.e(msg) + `</p>`)
	}
	sb.WriteString(`<form method="post" action="` + x.e(x.base) + `/stuur/toestemming" class="card" id="lbConsent">`)
	sb.WriteString(`<input type="hidden" name="f" value="` + lessonFormToken(x.b.Ref, x.nonce(s, w, r)) + `"><input type="hidden" name="taak" value="` + strconv.Itoa(task) + `">`)
	sb.WriteString(`<input type="hidden" name="naam" value="` + x.e(label) + `"><input type="hidden" name="leeftijd" value="` + x.e(age) + `">`)
	if age == "under16" {
		sb.WriteString(`<p>` + x.e(t.T("pub.ls.parentLead")) + `</p><ul class="facts">`)
		for _, k := range []string{"pub.ls.parent1", "pub.ls.parent2", "pub.ls.parent3", "pub.ls.parent4"} {
			sb.WriteString(`<li>` + x.e(t.T(k)) + `</li>`)
		}
		sb.WriteString(`</ul><p><a href="/privacy">` + x.e(t.T("pub.ls.privacy")) + `</a></p>`)
		sb.WriteString(`<label class="tick"><input type="checkbox" name="ja" value="1" required> ` + x.e(t.T("pub.ls.parentTick")) + `</label>`)
		sb.WriteString(`<button type="submit">` + x.e(t.T("pub.ls.parentGo")) + `</button>`)
	} else {
		sb.WriteString(`<label class="tick"><input type="checkbox" name="ja" value="1" required> ` + x.e(t.T("pub.ls.selfTick")) + `</label>`)
		sb.WriteString(`<p class="hint"><a href="/privacy">` + x.e(t.T("pub.ls.privacy")) + `</a></p>`)
		sb.WriteString(`<button type="submit">` + x.e(t.T("pub.ls.next")) + `</button>`)
	}
	sb.WriteString(`</form><p class="links"><a href="` + x.e(x.base) + `">` + x.e(t.T("pub.ls.notNow")) + `</a></p>`)
	x.page(w, code, head, sb.String())
}

func (s *server) lessonSendConsent(w http.ResponseWriter, r *http.Request) {
	x, ok := s.lessonOpen(w, r, true)
	if !ok {
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 4<<10)
	if err := r.ParseForm(); err != nil || !x.nonceOK(r) {
		x.stepName(s, w, r, 0, "", "", x.t.T("pub.ls.again"), http.StatusForbidden)
		return
	}
	task, label, age := lessonTaskParam(r), lessonLabel(r.PostFormValue("naam")), r.PostFormValue("leeftijd")
	if label == "" || (age != "16+" && age != "under16") {
		x.stepName(s, w, r, task, label, age, x.t.T("pub.ls.fill"), http.StatusBadRequest)
		return
	}
	if r.PostFormValue("ja") != "1" {
		x.stepConsent(s, w, r, task, label, age, x.t.T("pub.ls.tickFirst"), http.StatusBadRequest)
		return
	}
	by := "self"
	if age == "under16" {
		by = "parent"
	}
	_, rcpt, err := s.st.NewLessonPupil(r.Context(), x.ws.ID, x.b.Ref, label, age, by)
	switch {
	case errors.Is(err, store.ErrTooManyPupils):
		x.page(w, http.StatusTooManyRequests, x.t.T("pub.ls.title"), `<p class="err" role="alert">`+x.e(x.t.T("pub.ls.full"))+`</p>`+x.back())
		return
	case errors.Is(err, store.ErrBadPupilFields):
		x.stepName(s, w, r, task, label, age, x.t.T("pub.ls.fill"), http.StatusBadRequest)
		return
	case err != nil:
		serverErr(w, err)
		return
	}
	s.setLessonCookie(w, r, x.base, lessonCookie, rcpt, 400*24*3600)
	s.setLessonCookie(w, r, x.base, lessonNonceCookie, "", -1)
	to := x.base + "/stuur"
	if task > 0 {
		to += "?taak=" + strconv.Itoa(task)
	}
	http.Redirect(w, r, to, http.StatusSeeOther)
}

// sendForm: the file form (with a consented device).
func (s *server) sendForm(w http.ResponseWriter, r *http.Request, x *lessonSend, task int, msg string, code int) {
	t := x.t
	s.withRecorder(w, x)
	n, title := s.lessonTask(r.Context(), x, task)
	var sb strings.Builder
	if title != "" {
		sb.WriteString(`<p class="task">` + x.e(t.T("pub.ls.forTask", "n", n, "title", title)) + `</p>`)
	}
	if msg != "" {
		sb.WriteString(`<p class="err" role="alert">` + x.e(msg) + `</p>`)
	}
	sb.WriteString(`<form method="post" action="` + x.e(x.base) + `/stuur" enctype="multipart/form-data" class="card" id="lbSend">`)
	sb.WriteString(`<input type="hidden" name="f" value="` + lessonFormToken(x.b.Ref, x.rcpt) + `"><input type="hidden" name="taak" value="` + strconv.Itoa(n) + `">`)
	sb.WriteString(`<label for="lbFile">` + x.e(t.T("pub.ls.file")) + `</label><input id="lbFile" type="file" name="opname" accept="audio/*" required>`)
	sb.WriteString(`<p class="hint">` + x.e(t.T("pub.ls.fileHint")) + `</p>`)
	sb.WriteString(`<button type="submit">` + x.e(t.T("pub.ls.send")) + `</button></form>`)
	sb.WriteString(`<p class="hint">` + x.e(t.T("pub.ls.onlyTeacher", "name", x.pupil.Label)) + `</p>`)
	sb.WriteString(`<p class="links"><a href="` + x.e(x.base+"/jij/"+x.rcpt) + `">` + x.e(t.T("pub.ls.mine")) + `</a><a href="` + x.e(x.base) + `">` + x.e(t.T("pub.ls.back")) + `</a></p>`)
	x.page(w, code, t.T("pub.ls.title"), sb.String())
}

// lessonSendTake receives one take: every check of S98 §2.3 before it is kept.
func (s *server) lessonSendTake(w http.ResponseWriter, r *http.Request) {
	x, ok := s.lessonOpen(w, r, true)
	if !ok {
		return
	}
	t := x.t
	if x.pupil == nil {
		x.stepName(s, w, r, 0, "", "", t.T("pub.ls.again"), http.StatusForbidden)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, lessonMaxUpload+64<<10)
	mr, err := r.MultipartReader()
	if err != nil {
		s.sendForm(w, r, x, 0, t.T("pub.ls.noFile"), http.StatusBadRequest)
		return
	}
	var form = map[string]string{}
	var part *multipart.Part
	for {
		p, err := mr.NextPart()
		if err != nil {
			var big *http.MaxBytesError
			if errors.As(err, &big) {
				s.sendForm(w, r, x, 0, t.T("pub.ls.tooBig"), http.StatusRequestEntityTooLarge)
				return
			}
			break
		}
		if p.FormName() == "opname" {
			part = p
			break
		}
		v, _ := io.ReadAll(io.LimitReader(p, 256))
		form[p.FormName()] = string(v)
	}
	task, _ := strconv.Atoi(form["taak"])
	if task < 0 || task > len(x.b.Practice) {
		task = 0
	}
	if subtle.ConstantTimeCompare([]byte(form["f"]), []byte(lessonFormToken(x.b.Ref, x.rcpt))) != 1 {
		s.sendForm(w, r, x, task, t.T("pub.ls.again"), http.StatusForbidden)
		return
	}
	if part == nil {
		s.sendForm(w, r, x, task, t.T("pub.ls.noFile"), http.StatusBadRequest)
		return
	}
	// The first bytes decide; the name and declared type are ignored.
	head := make([]byte, 512)
	hn, _ := io.ReadFull(part, head)
	head = head[:hn]
	ext, mimeType := sniffAudio(head)
	if hn == 0 {
		s.sendForm(w, r, x, task, t.T("pub.ls.noFile"), http.StatusBadRequest)
		return
	}
	if ext == "" {
		s.sendForm(w, r, x, task, t.T("pub.ls.notAudio"), http.StatusUnsupportedMediaType)
		return
	}
	// Into a scratch file first: the size is known only at the end.
	if err := os.MkdirAll(s.recDir, 0o700); err != nil {
		serverErr(w, err)
		return
	}
	tmp, err := os.CreateTemp(s.recDir, ".lesson-*.tmp")
	if err != nil {
		serverErr(w, err)
		return
	}
	defer os.Remove(tmp.Name())
	defer tmp.Close()
	size, err := io.Copy(tmp, io.MultiReader(bytesReader(head), io.LimitReader(part, lessonMaxUpload+1-int64(hn))))
	if err != nil {
		var big *http.MaxBytesError
		if errors.As(err, &big) {
			s.sendForm(w, r, x, task, t.T("pub.ls.tooBig"), http.StatusRequestEntityTooLarge)
			return
		}
		s.sendForm(w, r, x, task, t.T("pub.ls.failed"), http.StatusBadRequest)
		return
	}
	if size > lessonMaxUpload {
		s.sendForm(w, r, x, task, t.T("pub.ls.tooBig"), http.StatusRequestEntityTooLarge)
		return
	}
	if err := tmp.Sync(); err != nil {
		serverErr(w, err)
		return
	}
	if err := s.st.CheckPupilSend(r.Context(), *x.pupil, size); err != nil {
		switch {
		case errors.Is(err, store.ErrPupilDaily):
			s.sendForm(w, r, x, task, t.T("pub.ls.daily"), http.StatusTooManyRequests)
		case errors.Is(err, store.ErrPupilKept):
			s.sendForm(w, r, x, task, t.T("pub.ls.kept"), http.StatusTooManyRequests)
		case errors.Is(err, store.ErrInboxFull):
			if errors.Is(err, store.ErrLinkFull) { // once to the maker; a blocked device makes none
				s.st.LessonFullNotice(context.WithoutCancel(r.Context()), x.b.ByMember, x.b.Ref)
			}
			s.sendForm(w, r, x, task, t.T("pub.ls.full"), http.StatusTooManyRequests)
		default:
			serverErr(w, err)
		}
		return
	}
	if free, ok := s.recFree(s.recDir); ok && free < uint64(size)*2+s.recReserve {
		s.sendForm(w, r, x, task, t.T("pub.ls.full"), http.StatusInsufficientStorage)
		return
	}
	// The length: measured with ffprobe here. A take recorded in the page
	// (P4) may carry no length in its container (a browser's webm), and
	// without ffprobe nothing is measured: then the browser's own reading
	// (len) counts, and the size cap holds; the waveform job measures it later.
	var duration float64
	told, _ := strconv.ParseFloat(form["len"], 64)
	if told != told || told < 0 { // NaN or negative: not a reading
		told = 0
	}
	if s.ff.ffprobe != "" {
		ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
		d, _, err := s.ff.probe(ctx, tmp.Name())
		cancel()
		if err != nil {
			s.sendForm(w, r, x, task, t.T("pub.ls.notAudio"), http.StatusUnsupportedMediaType)
			return
		}
		if d > 0 {
			told = d
		} else if told == 0 && !strings.EqualFold(ext, "webm") {
			s.sendForm(w, r, x, task, t.T("pub.ls.notAudio"), http.StatusUnsupportedMediaType)
			return
		}
	}
	if told > lessonMaxSeconds {
		s.sendForm(w, r, x, task, t.T("pub.ls.tooLong"), http.StatusBadRequest)
		return
	}
	if s.ff.ffprobe != "" {
		duration = roundMS(told)
	}
	rec, n, err := s.st.AddPupilTake(r.Context(), x.b, x.ws.ID, *x.pupil, task, size, store.SessionDay(time.Now()))
	if err != nil {
		serverErr(w, err)
		return
	}
	if err := s.installPupilTake(r.Context(), x.ws.ID, rec, tmp, ext, mimeType, size, duration); err != nil {
		s.st.ErasePupilTake(context.WithoutCancel(r.Context()), x.pupil.ID, n)
		s.sweepDeletedRecordings(s.jobs.ctx)
		slog.Warn("pupil take not installed", "err", err)
		s.sendForm(w, r, x, task, t.T("pub.ls.failed"), http.StatusInternalServerError)
		return
	}
	s.st.LessonTakeNotice(context.WithoutCancel(r.Context()), x.b.ByMember, rec.ID) // the maker's bell (teacher only)
	http.Redirect(w, r, x.base+"/jij/"+x.rcpt+"?verstuurd="+strconv.Itoa(n), http.StatusSeeOther)
}

// installPupilTake puts the scratch file where an upload of rec would be and
// completes it like any upload; the listening copy and waveform follow.
func (s *server) installPupilTake(ctx context.Context, ws int64, rec store.Recording, tmp *os.File, ext, mimeType string, size int64, duration float64) error {
	if err := os.Link(tmp.Name(), s.partPath(rec.ID)); err != nil {
		return err
	}
	if err := s.st.SetRecordingType(ctx, rec.ID, ext, mimeType); err != nil {
		return err
	}
	if err := s.st.SetReceived(ctx, rec.ID, size); err != nil {
		return err
	}
	rec.Ext, rec.Mime, rec.Received, rec.Size = ext, mimeType, size, size
	unlock := s.recLocks.lock(rec.ID)
	defer unlock()
	if err := s.installUpload(rec); err != nil {
		return err
	}
	if err := s.st.CompleteRecording(ctx, ws, rec.ID, duration); err != nil {
		return err
	}
	s.derive(ws, rec.ID)
	return nil
}

// lessonReceiptOf resolves the receipt in the path; it also becomes this
// device's cookie (a second device of the same pupil).
func (s *server) lessonReceiptOf(w http.ResponseWriter, r *http.Request) (*lessonSend, bool) {
	x, ok := s.lessonOpen(w, r, false)
	if !ok {
		return nil, false
	}
	rc := r.PathValue("receipt")
	p, err := s.st.LessonPupilByReceipt(r.Context(), x.b.Ref, rc)
	if err != nil {
		x.page(w, http.StatusNotFound, x.t.T("pub.ls.mineH"), `<p>`+x.e(x.t.T("pub.ls.goneAll"))+`</p>`+x.back())
		return nil, false
	}
	x.pupil, x.rcpt = &p, rc
	if c, err := r.Cookie(lessonCookie); err != nil || c.Value != rc {
		s.setLessonCookie(w, r, x.base, lessonCookie, rc, 400*24*3600)
	}
	return x, true
}

func fmtClock(sec float64) string {
	n := int(sec + 0.5)
	return fmt.Sprintf("%d:%02d", n/60, n%60)
}

// lessonRemark is one of the teacher's timed remarks on a take, as the
// pupil reads it.
type lessonRemark struct {
	At, End float64
	Timed   bool // false: a remark on the whole take (W58), listed after the timed ones
	Body    string
}

func (s *server) lessonReceipt(w http.ResponseWriter, r *http.Request) {
	x, ok := s.lessonReceiptOf(w, r)
	if !ok {
		return
	}
	t, e := x.t, x.e
	takes, err := s.st.PupilTakes(r.Context(), x.pupil.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	var sb strings.Builder
	sent, _ := strconv.Atoi(r.URL.Query().Get("verstuurd"))
	for _, tk := range takes {
		if sent > 0 && tk.N == sent {
			sb.WriteString(`<div class="ok" role="status" id="lbSent"><b>` + e(t.T("pub.ls.sentH")) + `</b><p>` + e(t.T("pub.ls.sent", "date", t.Date(time.Unix(tk.DeleteAt, 0).Format("2006-01-02")))) + `</p></div>`)
		}
	}
	sb.WriteString(`<p class="hint">` + e(t.T("pub.ls.keepLink")) + `</p><input class="url" readonly aria-label="` + e(t.T("pub.ls.keepLink")) + `" value="` + e(s.baseURL(r)+x.base+"/jij/"+x.rcpt) + `">`)
	if len(takes) == 0 {
		sb.WriteString(`<p>` + e(t.T("pub.ls.none")) + `</p>`)
	}
	open := s.st.LessonInboxOpen(r.Context(), x.b.Ref)
	sb.WriteString(`<ul class="takes">`)
	for _, tk := range takes {
		sb.WriteString(`<li class="take" id="take-` + strconv.Itoa(tk.N) + `">`)
		label := t.T("pub.ls.takeN", "n", tk.N)
		if _, title := s.lessonTask(r.Context(), x, tk.Task); title != "" {
			label = title
		}
		day := t.Date(time.Unix(tk.CreatedAt, 0).Format("2006-01-02"))
		meta := []string{day}
		if tk.Duration > 0 {
			meta = append(meta, fmtClock(tk.Duration))
		}
		sb.WriteString(`<b>` + e(label) + `</b><p class="meta">` + e(strings.Join(meta, " · ")) + `</p>`)
		src := x.base + "/jij/" + x.rcpt + "/opname/" + strconv.Itoa(tk.N)
		if tk.State == "uploading" {
			sb.WriteString(`<p class="meta">` + e(t.T("pub.ls.preparing")) + `</p>`)
		} else {
			sb.WriteString(`<audio controls preload="none" src="` + e(src) + `"></audio>`)
		}
		remarks := s.lessonRemarks(r.Context(), x.ws.ID, tk.Recording)
		if len(remarks) == 0 {
			sb.WriteString(`<p class="meta">` + e(t.T("pub.ls.waiting")) + `</p>`)
		} else {
			sb.WriteString(`<ul class="remarks">`)
			for _, m := range remarks {
				if !m.Timed {
					sb.WriteString(`<li>` + e(m.Body) + `</li>`)
					continue
				}
				at := fmtClock(m.At)
				frag := strconv.FormatFloat(m.At, 'f', 0, 64)
				if m.End > m.At {
					at += "–" + fmtClock(m.End)
					frag += "," + strconv.FormatFloat(m.End, 'f', 0, 64)
				}
				sb.WriteString(`<li><a href="` + e(src) + `#t=` + frag + `">` + e(at) + `</a> ` + e(m.Body) + `</li>`)
			}
			sb.WriteString(`</ul>`)
		}
		sb.WriteString(`<p class="meta">` + e(t.T("pub.ls.goneOn", "date", t.Date(time.Unix(tk.DeleteAt, 0).Format("2006-01-02")))) + `</p>`)
		sb.WriteString(`<form method="post" action="` + e(src[:strings.LastIndex(src, "/opname/")]) + `/wis/` + strconv.Itoa(tk.N) + `"><input type="hidden" name="f" value="` + lessonFormToken(x.b.Ref, x.rcpt) + `"><button class="alt" type="submit">` + e(t.T("pub.ls.erase")) + `</button></form>`)
		sb.WriteString(`</li>`)
	}
	sb.WriteString(`</ul>`)
	if open {
		sb.WriteString(`<p><a class="btn" href="` + e(x.base) + `/stuur">` + e(t.T("pub.ls.another")) + `</a></p>`)
	}
	sb.WriteString(`<p class="links"><a href="` + e(x.base+"/jij/"+x.rcpt) + `/intrekken">` + e(t.T("pub.ls.withdraw")) + `</a><a href="` + e(x.base) + `">` + e(t.T("pub.ls.back")) + `</a></p>`)
	x.page(w, http.StatusOK, t.T("pub.ls.mineOf", "name", x.pupil.Label), sb.String())
}

// lessonRemarks: the teacher's own open remarks on rec: the timed ones by
// time, then those on the whole take (W58: the comment bar's general
// remarks, which say Leerling ziet dit too). Never a reply.
func (s *server) lessonRemarks(ctx context.Context, ws, rec int64) []lessonRemark {
	rows, err := s.st.DB.QueryContext(ctx, `SELECT coalesce(m.at, 0), coalesce(m.at_end, 0), m.at IS NOT NULL, m.body FROM messages m JOIN conversations c ON c.id = m.conversation_id
		JOIN recordings r ON r.id = c.recording_id
		WHERE c.recording_id = ? AND r.workspace_id = ? AND m.deleted = 0 AND m.parent_id IS NULL AND m.author_id = r.uploaded_by AND m.hidden_at IS NULL
		ORDER BY m.at IS NULL, m.at, m.id`, rec, ws)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []lessonRemark
	for rows.Next() {
		var m lessonRemark
		if rows.Scan(&m.At, &m.End, &m.Timed, &m.Body) == nil {
			out = append(out, m)
		}
	}
	return out
}

func (s *server) lessonReceiptAudio(w http.ResponseWriter, r *http.Request) {
	x, ok := s.lessonReceiptOf(w, r)
	if !ok {
		return
	}
	n, _ := strconv.Atoi(r.PathValue("n"))
	takes, err := s.st.PupilTakes(r.Context(), x.pupil.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	for _, tk := range takes {
		if tk.N == n && n > 0 {
			rec, err := s.st.Recording(r.Context(), x.ws.ID, tk.Recording)
			if err == nil && rec.Pupil {
				s.servePupilAudio(w, r, rec)
				return
			}
		}
	}
	writeErr(w, http.StatusNotFound, "not found")
}

func (s *server) lessonReceiptErase(w http.ResponseWriter, r *http.Request) {
	x, ok := s.lessonReceiptOf(w, r)
	if !ok {
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 4<<10)
	n, _ := strconv.Atoi(r.PathValue("n"))
	if err := r.ParseForm(); err != nil || !x.formOK(r, x.rcpt) {
		x.page(w, http.StatusForbidden, x.t.T("pub.ls.mineH"), `<p class="err">`+x.e(x.t.T("pub.ls.again"))+`</p>`+x.back())
		return
	}
	if err := s.st.ErasePupilTake(r.Context(), x.pupil.ID, n); err != nil && !errors.Is(err, store.ErrNotFound) {
		serverErr(w, err)
		return
	}
	s.sweepDeletedRecordings(s.jobs.ctx)
	http.Redirect(w, r, x.base+"/jij/"+x.rcpt, http.StatusSeeOther)
}

func (s *server) lessonWithdrawPage(w http.ResponseWriter, r *http.Request) {
	x, ok := s.lessonReceiptOf(w, r)
	if !ok {
		return
	}
	t, e := x.t, x.e
	body := `<p>` + e(t.T("pub.ls.withdrawLead")) + `</p><form method="post" class="card"><input type="hidden" name="f" value="` + lessonFormToken(x.b.Ref, x.rcpt) + `">` +
		`<button type="submit" class="danger">` + e(t.T("pub.ls.withdrawGo", "name", x.pupil.Label)) + `</button></form>` +
		`<p class="links"><a href="` + e(x.base+"/jij/"+x.rcpt) + `">` + e(t.T("pub.ls.cancel")) + `</a></p>`
	x.page(w, http.StatusOK, t.T("pub.ls.withdrawH", "name", x.pupil.Label), body)
}

func (s *server) lessonWithdraw(w http.ResponseWriter, r *http.Request) {
	x, ok := s.lessonReceiptOf(w, r)
	if !ok {
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 4<<10)
	if err := r.ParseForm(); err != nil || !x.formOK(r, x.rcpt) {
		x.page(w, http.StatusForbidden, x.t.T("pub.ls.mineH"), `<p class="err">`+x.e(x.t.T("pub.ls.again"))+`</p>`+x.back())
		return
	}
	if err := s.st.ErasePupil(r.Context(), x.pupil.ID, x.b.Ref); err != nil && !errors.Is(err, store.ErrNotFound) {
		serverErr(w, err)
		return
	}
	s.sweepDeletedRecordings(s.jobs.ctx)
	s.setLessonCookie(w, r, x.base, lessonCookie, "", -1)
	x.page(w, http.StatusOK, x.t.T("pub.ls.erasedH"), `<p id="lbErased">`+x.e(x.t.T("pub.ls.erased"))+`</p>`+x.back())
}

// ---------- the page ----------

const lessonSendCSS = `:root{--bg:#fff;--ink:#141210;--soft:#6b645c;--line:#d8d2ca;--card:#f6f3ef;--acc:#e2462c;--okbg:#e9f6ec;--ok:#1f6b35;--errbg:#fdf1ee;--err:#b8321c}
@media(prefers-color-scheme:dark){:root{--bg:#15100c;--ink:#f3e7d9;--soft:#bba996;--line:#3a2e25;--card:#221a14;--acc:#f0943d;--okbg:#1f3a28;--ok:#7fd39a;--errbg:#3d211b;--err:#f39a85}}
body{font:16px/1.45 Inter,system-ui,sans-serif;color:var(--ink);background:var(--bg);margin:0 auto;max-width:560px;padding:16px}
h1{font:800 24px/1.2 Archivo,Inter,system-ui,sans-serif;margin:4px 0 12px}.sub{color:var(--soft);margin:0 0 4px;font-size:14px}
a{color:var(--ink);font-weight:650}.lead{margin:0 0 14px}.hint,.meta{color:var(--soft);font-size:14px;margin:6px 0}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px;margin:0 0 14px;display:grid;gap:8px}
label{font-weight:700}input:not([type]),input[type=file],.url{font:inherit;color:var(--ink);background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:10px;min-height:44px;box-sizing:border-box;width:100%}
fieldset{border:0;padding:0;margin:6px 0 0;display:grid;gap:4px}legend{font-weight:700;padding:0;margin-bottom:4px}
.opt,.tick{font-weight:500;display:flex;gap:10px;align-items:center;min-height:44px}.tick{align-items:flex-start;padding-top:10px}.opt input,.tick input{width:22px;height:22px;flex:none;margin:0}
button,.btn{font:700 16px Inter,system-ui,sans-serif;min-height:48px;border-radius:10px;border:0;background:var(--ink);color:var(--bg);padding:0 18px;display:inline-flex;align-items:center;justify-content:center;text-decoration:none}
button.alt{background:transparent;color:var(--ink);border:1px solid var(--line);min-height:44px;font-size:14px}button.danger{background:var(--err);color:var(--bg)}
.facts{margin:0;padding-left:20px;display:grid;gap:6px}.links{margin:16px 0;display:flex;flex-wrap:wrap;gap:0 24px}.links a,.card a{display:inline-flex;align-items:center;min-height:44px}
.err{background:var(--errbg);color:var(--err);border-radius:10px;padding:10px 12px;font-weight:650}
.ok{background:var(--okbg);color:var(--ok);border-radius:10px;padding:10px 12px;margin:0 0 14px}.ok p{margin:4px 0 0}
.task{font-weight:700;margin:0 0 10px}.takes{list-style:none;padding:0;margin:14px 0;display:grid;gap:12px}
.take{border:1px solid var(--line);border-radius:12px;padding:12px;display:grid;gap:4px}.take audio{width:100%;margin:4px 0}.take form{margin:6px 0 0}
.remarks{margin:4px 0;padding-left:18px}.remarks li{margin:2px 0}
.rec{gap:10px}.recrow{display:flex;align-items:center;gap:16px}.recside{flex:1;min-width:0;display:grid;gap:8px}
.rec{--recbg:#c8381f;--recfg:#fff}@media(prefers-color-scheme:dark){.rec{--recbg:#f0943d;--recfg:#15100c}}
.recbtn{flex:none;width:88px;height:88px;border-radius:50%;background:var(--recbg);color:var(--recfg);padding:0;display:grid;place-items:center;align-content:center;gap:2px;box-shadow:0 0 0 4px color-mix(in srgb,var(--recbg) 22%,transparent)}
.recbtn .dot{width:26px;height:26px;border-radius:50%;background:currentColor}.recbtn.on .dot{border-radius:4px;width:22px;height:22px}.recbtn .lbl{font-size:13px;font-weight:700}
.recbtn.on{animation:recpulse 1.6s ease-in-out infinite}@keyframes recpulse{50%{box-shadow:0 0 0 10px color-mix(in srgb,var(--recbg) 18%,transparent)}}
@media(prefers-reduced-motion:reduce){.recbtn.on{animation:none}}
.clock{font:700 22px/1 Inter,system-ui,sans-serif;font-variant-numeric:tabular-nums}
.meter{display:flex;align-items:flex-end;gap:2px;height:40px}.meter i{flex:1;min-width:2px;border-radius:2px;background:var(--acc);height:8%;opacity:.85}
.rec[data-state=idle] .meter i,.rec[data-state=asking] .meter i{background:var(--line)}
.recgot{margin:0;display:flex;gap:10px;align-items:baseline}.rec audio{width:100%}
.recacts{display:flex;gap:10px;flex-wrap:wrap}.recacts button{flex:1 1 140px}
.up{display:grid;gap:4px}.up progress{width:100%;height:12px;accent-color:var(--acc)}
.or{font-weight:700;margin:4px 0 8px}.rec :focus:not(:focus-visible){outline:none}.rec .err,.rec .hint{margin:0}`

// page writes the send pages' frame: the band, the heading and the body.
func (x *lessonSend) page(w http.ResponseWriter, code int, head, body string) {
	t, e := x.t, x.e
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(code)
	io.WriteString(w, `<!doctype html><html lang="`+t.Lang+`"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><meta name="robots" content="noindex"><meta name="color-scheme" content="light dark">`+
		`<title>`+e(head)+` · `+e(t.T("pub.l.title"))+`</title><style>`+lessonSendCSS+tapCSS+`</style>`+x.scriptTag()+`</head><body><main id="lessonSend"`+x.textAttr()+`>`+
		`<p class="sub">`+e(t.T("pub.l.title"))+` · `+e(x.ws.Name)+`</p><h1>`+e(head)+`</h1>`+body+`</main></body></html>`)
}

func (x *lessonSend) scriptTag() string {
	if x.script == "" {
		return ""
	}
	return `<script src="/assets/` + x.e(x.script) + `" defer></script>`
}

func (x *lessonSend) textAttr() string {
	if x.script == "" {
		return ""
	}
	return ` data-text="` + x.e(x.words) + `"`
}

// lessonRecorderWords: the recorder's words in the page's language, by the
// short names lessonsend.js asks for.
var lessonRecorderWords = map[string]string{"rec": "pub.ls.rec.rec", "stop": "pub.ls.rec.stop", "recHint": "pub.ls.rec.recHint", "asking": "pub.ls.rec.asking",
	"recording": "pub.ls.rec.recording", "level": "pub.ls.rec.level", "listen": "pub.ls.rec.listen", "again": "pub.ls.rec.again", "sending": "pub.ls.rec.sending",
	"failed": "pub.ls.rec.failed", "micDenied": "pub.ls.rec.micDenied", "noRecorder": "pub.ls.rec.noRecorder", "maxReached": "pub.ls.rec.maxReached", "or": "pub.ls.rec.or",
	"send": "pub.ls.send"}

// withRecorder lets the file form load the recorder (S98 P4): its own
// script, its upload to this route, blob: audio of the take just made and
// this page's microphone; nothing beyond this server.
func (s *server) withRecorder(w http.ResponseWriter, x *lessonSend) {
	name := s.assets.hashed["lessonsend.js"]
	if name == "" {
		return
	}
	words := map[string]string{}
	for k, key := range lessonRecorderWords {
		words[k] = x.t.T(key)
	}
	b, _ := json.Marshal(words)
	x.script, x.words = name, string(b)
	h := w.Header()
	h.Set("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; media-src 'self' blob:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'")
	h.Set("Permissions-Policy", "microphone=(self), camera=(), geolocation=()")
}

func bytesReader(b []byte) io.Reader { return strings.NewReader(string(b)) }

// pupilHead is a pupil's take as the teacher's take page shows it (S98 P5):
// the label, the assignment, the consent, when it goes, and the link it
// came through (back to Ingeleverd). Only for the take's uploader, who alone
// reaches GET /api/recordings/{id} for it.
func (s *server) pupilHead(ctx context.Context, ws int64, rec store.Recording) *store.PupilTake {
	tk, ok := s.st.PupilTakeOf(ctx, rec.ID)
	if !ok {
		return nil
	}
	if tk.Setlist != 0 {
		if b, err := s.lessonLink(ctx, ws, tk.Setlist, tk.Ref); err == nil {
			_, tk.TaskTitle = s.lessonTaskOf(ctx, ws, b, tk.Task, nil)
		}
	}
	return &tk
}

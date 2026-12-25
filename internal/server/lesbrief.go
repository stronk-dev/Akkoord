package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/instruments"
	"github.com/stronk-dev/akkoord/internal/scat"
	"github.com/stronk-dev/akkoord/internal/store"
)

// Lesbrief links (docs/DESIGN.md §13a, docs/UX.md Lesbrief): a teacher who
// runs a lesson band shares one setlist with pupils and parents who have no
// account. Akkoord stays 16+; the pupils never get an account.
//
//	GET    /api/setlists/{id}/lesbrief        the setlist's links and the teacher's own recordings (lid)
//	POST   /api/setlists/{id}/lesbrief        {times, place, scat, days, takes:[{recording, kind}], consent} → {ref, path, url, expires}
//	PUT    /api/setlists/{id}/lesbrief/{ref}  {grips} Lesbrief bijwerken: lesson-key grips
//	PUT    /api/setlists/{id}/lesbrief/{ref}/oefenen  {for, rev, practice, takes?, consent} the practice list (H21)
//	POST   /api/setlists/{id}/lesbrief/voorbeeld      {…as POST, ref?} → {html}: Zo zien leerlingen het
//	DELETE /api/setlists/{id}/lesbrief/{ref}  revoke
//	GET    /lesbrief/{token}                  public page, rate limited
//	GET    /lesbrief/{token}/opname/{n}       the n-th recording on it
//
// The page is built from a fixed list: the band name, the teacher's "when"
// and "where", the confirmed planner dates of this setlist, and per song the
// title, artist, key, capo, tempo, the chord chart (no sung line; the scat
// sheet when ticked) and the grips per instrument. Then the recordings the
// teacher uploaded, labelled by kind and day only. Never lyrics, member or
// pupil names, the setlist's name or notes, recording names or photos.
// Recordings of the lesson need the teacher's confirmation of the parents'
// consent, kept with who ticked it and when.
//
// The practice list (H21, design H20): for the next lesson, assignments of
// fixed choices (a position of the setlist, a section the chart shows, an
// instrument, repetitions, a practice tempo) and one of the link's own
// recordings to play along with. Never free text, pupil data or attendance.
// When the setlist no longer has an assignment's song, version or key at its
// position, or its section, the page hides it and the panel asks the teacher
// to check the list; a list for a lesson day that has passed is shown as that
// day's, never as the next lesson's.

const (
	lessonDaysDefault = 90
	lessonDaysMax     = 366
)

type lessonReq struct {
	Times   string             `json:"times"`
	Place   string             `json:"place"`
	Scat    bool               `json:"scat"`
	Days    int                `json:"days"`
	Takes   []store.LessonTake `json:"takes"`
	Consent bool               `json:"consent"`
	Grips   []lessonGripSet    `json:"grips"` // lesson-key grips of transposed songs
	// The practice list (H21): the lesson day ("" for the next lesson), the
	// setlist revision the teacher looked at, and the assignments.
	For       string          `json:"for"`
	Rev       int64           `json:"rev"`
	Practice  []lessonTaskReq `json:"practice"`
	Ref       string          `json:"ref,omitempty"` // preview of an existing link
	KeepTakes bool            `json:"keep_takes,omitempty"`
}

// lessonTaskReq: one assignment as the panel sends it; the server adds the
// song, version and transpose of the setlist's item at that position.
type lessonTaskReq struct {
	Item       int    `json:"item"`
	Section    string `json:"section"`
	Instrument string `json:"instrument"`
	Reps       int    `json:"reps"`
	BPM        int    `json:"bpm"`
	Take       int64  `json:"take"` // a recording on the link
}

const lessonMaxTasks = 12

// lessonItem: a song position of the setlist as the page shows it.
type lessonItem struct {
	Item      int      `json:"item"` // index in the setlist's items
	N         int      `json:"n"`    // its number on the page
	Song      int64    `json:"song"`
	Version   int64    `json:"version,omitempty"`
	Transpose int      `json:"transpose,omitempty"`
	Title     string   `json:"title"`
	Key       string   `json:"key,omitempty"`
	Tempo     int      `json:"tempo,omitempty"`
	Sections  []string `json:"sections"` // the chart's section names
	doc       store.SongDoc
	set       SetItem
}

// lessonItems: the setlist's songs in order, as the page builds them.
func (s *server) lessonItems(ctx context.Context, ws int64, sl store.Setlist) []lessonItem {
	var body setBody
	json.Unmarshal(sl.Body, &body)
	var out []lessonItem
	for i, it := range body.Items {
		if it.Song == 0 {
			continue
		}
		d, err := s.st.Song(ctx, ws, it.Song)
		if err != nil || d.VersionOf != 0 {
			continue
		}
		if it.Version != 0 {
			if x, err := s.st.Song(ctx, ws, it.Version); err == nil && x.VersionOf == it.Song {
				d = x
			}
		}
		x := lessonItem{Item: i, N: len(out) + 1, Song: it.Song, Version: it.Version, Transpose: it.Transpose, Title: d.Title,
			Key: scat.TransposeKey(d.Key, it.Transpose), Tempo: songTempo(d.Body), Sections: chartSections(scat.Chart(d.Body)), doc: d, set: it}
		if it.BPM != nil {
			x.Tempo = *it.BPM
		}
		out = append(out, x)
	}
	return out
}

// chartSections: the section names of a chart, once each, in order.
func chartSections(chart string) []string {
	out, seen := []string{}, map[string]bool{}
	for _, l := range strings.Split(chart, "\n") {
		t := strings.TrimSpace(l)
		if strings.HasPrefix(t, "[") && strings.HasSuffix(t, "]") {
			if n := strings.Trim(t, "[]"); n != "" && !seen[n] {
				seen[n] = true
				out = append(out, n)
			}
		}
	}
	return out
}

// lessonTaskItem: the setlist item an assignment still fits, or nil when the
// setlist changed under it (another song, version or key at that position,
// or the section is gone).
func lessonTaskItem(t store.LessonTask, items []lessonItem) *lessonItem {
	for i := range items {
		x := &items[i]
		if x.Item != t.Item {
			continue
		}
		if x.Song != t.Song || x.Version != t.Version || x.Transpose != t.Transpose {
			return nil
		}
		if t.Section != "" && !slices.Contains(x.Sections, t.Section) {
			return nil
		}
		return x
	}
	return nil
}

// lessonTasks checks the panel's assignments against the setlist as it is
// now and takes the song, version and transpose from it.
func lessonTasks(req []lessonTaskReq, items []lessonItem) ([]store.LessonTask, string) {
	if len(req) > lessonMaxTasks {
		return nil, "too many assignments (max 12)"
	}
	out := []store.LessonTask{}
	for _, t := range req {
		var x *lessonItem
		for i := range items {
			if items[i].Item == t.Item {
				x = &items[i]
			}
		}
		if x == nil {
			return nil, "no song at that position"
		}
		if t.Section != "" && !slices.Contains(x.Sections, t.Section) {
			return nil, "no such section"
		}
		if _, ok := instruments.ByID(t.Instrument); t.Instrument != "" && !ok {
			return nil, "unknown instrument"
		}
		if t.Reps < 0 || t.Reps > 20 || t.BPM != 0 && (t.BPM < 30 || t.BPM > 300) {
			return nil, "repetitions or tempo out of range"
		}
		out = append(out, store.LessonTask{Item: x.Item, Song: x.Song, Version: x.Version, Transpose: x.Transpose, Section: t.Section,
			Instrument: t.Instrument, Reps: t.Reps, BPM: t.BPM, Take: t.Take})
	}
	return out, ""
}

// lessonDays: the confirmed planner dates of the setlist from today on, at
// most until the link's end (until: "" for no end).
func (s *server) lessonDays(ctx context.Context, ws, setlist int64, until string) []lessonDate {
	today := time.Now().Format("2006-01-02")
	var out []lessonDate
	evs, err := s.st.AllEvents(ctx, ws, today)
	if err != nil {
		return nil
	}
	for _, e := range evs {
		if e.Setlist == setlist && e.State == "bevestigd" && e.Day >= today && (until == "" || e.Day <= until) && len(out) < 12 {
			out = append(out, lessonDate{ISO: e.Day, Day: nlDate(e.Day), Kind: e.Kind, Start: e.Start, Place: e.Place})
		}
	}
	return out
}

// lessonFor checks the lesson day of a practice list: "" (the next lesson)
// or one of the setlist's confirmed dates.
func lessonFor(day string, days []lessonDate) bool {
	if day == "" {
		return true
	}
	for _, d := range days {
		if d.ISO == day {
			return true
		}
	}
	return false
}

// lessonTakeOut: a recording the teacher may put on a Lesbrief (own, complete).
type lessonTakeOut struct {
	Lesson   bool    `json:"lesson,omitempty"`
	ID       int64   `json:"id"`
	Name     string  `json:"name"`
	Day      string  `json:"day"`
	Duration float64 `json:"duration"`
}

func (s *server) lessonBriefs(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	m := member(r)
	sl, err := s.st.Setlist(r.Context(), m.Workspace.ID, id)
	if err != nil {
		setlistErr(w, err)
		return
	}
	ls, err := s.st.LessonBriefs(r.Context(), m.Workspace.ID, id)
	if err != nil {
		serverErr(w, err)
		return
	}
	items := s.lessonItems(r.Context(), m.Workspace.ID, sl)
	for i := range ls {
		ls[i].Own = ls[i].ByMember == m.ID // a coach changes and withdraws only these (lessonOwner)
		ls[i].Mine = ls[i].Own             // only the maker adds recordings
		for _, t := range ls[i].Practice {
			if lessonTaskItem(t, items) == nil {
				ls[i].Check = true
			}
		}
	}
	takes := []lessonTakeOut{}
	if s.recDir != "" {
		recs, err := s.st.Recordings(r.Context(), m.Workspace.ID, m.ID)
		if err != nil {
			serverErr(w, err)
			return
		}
		for _, x := range recs {
			if x.Uploader == m.ID && x.State != "uploading" {
				takes = append(takes, lessonTakeOut{ID: x.ID, Name: x.Name, Day: x.Day, Duration: x.Duration, Lesson: x.Origin == store.OriginLes})
			}
		}
	}
	type dayOut struct {
		Day   string `json:"day"`
		Kind  string `json:"kind"`
		Start string `json:"start,omitempty"`
	}
	days := []dayOut{}
	for _, d := range s.lessonDays(r.Context(), m.Workspace.ID, id, "") {
		days = append(days, dayOut{d.ISO, d.Kind, d.Start})
	}
	if items == nil {
		items = []lessonItem{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"links": ls, "takes": takes, "now": time.Now().Unix(), "me": m.ID,
		"rev": sl.Rev, "items": items, "days": days})
}

// lessonOwner: a coach changes and withdraws only the Lesbrief links they
// made (DESIGN §10.2 "Coach"); a lid any of the band's (0).
func lessonOwner(m store.Member) int64 {
	if isCoach(m) {
		return m.ID
	}
	return 0
}

func setlistErr(w http.ResponseWriter, err error) {
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	serverErr(w, err)
}

func (s *server) createLessonBrief(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req lessonReq
	if !readJSON(w, r, &req) {
		return
	}
	if req.Days == 0 {
		req.Days = lessonDaysDefault
	}
	if req.Days < 1 || req.Days > lessonDaysMax {
		writeErr(w, http.StatusBadRequest, "days out of range (1-366)")
		return
	}
	if len(req.Takes) > 20 || len(req.Takes) > 0 && s.recDir == "" {
		writeErr(w, http.StatusBadRequest, "too many recordings (max 20)")
		return
	}
	grips, msg := lessonGripsJSON(req.Grips)
	if msg != "" {
		writeErr(w, http.StatusBadRequest, msg)
		return
	}
	m := member(r)
	exp := lessonExpiry(time.Now(), req.Days)
	b := store.LessonBrief{Setlist: id, Times: cleanName(req.Times, 120), Place: cleanName(req.Place, 120), Scat: req.Scat, Expires: exp.Unix(), Takes: req.Takes, Grips: grips}
	if len(req.Practice) > 0 || req.For != "" {
		var ok bool
		if b.Practice, b.For, b.PracticeRev, ok = s.lessonPractice(w, r, id, req, b.Expires); !ok {
			return
		}
	}
	tok, ref, err := s.st.NewLessonBrief(r.Context(), m, b, req.Consent)
	switch {
	case errors.Is(err, store.ErrBadTask):
		writeErr(w, http.StatusBadRequest, "the practice take is not on this link")
		return
	case errors.Is(err, store.ErrNotOwnTake):
		writeErr(w, http.StatusBadRequest, "only your own complete recordings")
		return
	case errors.Is(err, store.ErrNoConsent):
		writeErr(w, http.StatusConflict, "lesson recordings need the parents' consent")
		return
	case err != nil:
		setlistErr(w, err)
		return
	}
	scheme := "http"
	if secure(r) {
		scheme = "https"
	}
	path := "/lesbrief/" + tok
	writeJSON(w, http.StatusCreated, map[string]any{"ref": ref, "path": path, "url": scheme + "://" + r.Host + path, "expires": b.Expires})
}

// lessonPractice checks a practice list against the setlist as it is now;
// false after answering. A list made on an older revision of the setlist
// must be looked at again (409).
func (s *server) lessonPractice(w http.ResponseWriter, r *http.Request, setlist int64, req lessonReq, expires int64) ([]store.LessonTask, string, int64, bool) {
	ws := member(r).Workspace.ID
	sl, err := s.st.Setlist(r.Context(), ws, setlist)
	if err != nil {
		setlistErr(w, err)
		return nil, "", 0, false
	}
	if req.Rev != sl.Rev {
		writeErr(w, http.StatusConflict, "the setlist changed: check the practice list again")
		return nil, "", 0, false
	}
	tasks, msg := lessonTasks(req.Practice, s.lessonItems(r.Context(), ws, sl))
	if msg == "" && !lessonFor(req.For, s.lessonDays(r.Context(), ws, setlist, time.Unix(expires, 0).Format("2006-01-02"))) {
		msg = "the lesson day is not a confirmed date of this setlist"
	}
	if msg != "" {
		writeErr(w, http.StatusBadRequest, msg)
		return nil, "", 0, false
	}
	return tasks, req.For, sl.Rev, true
}

// putLessonPractice changes an existing link's practice list and, when
// takes are sent, its recordings (H21). Only after the teacher chose to:
// links keep what they carried until then.
func (s *server) putLessonPractice(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		lessonReq
		Takes *[]store.LessonTake `json:"takes"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	m := member(r)
	ref := r.PathValue("ref")
	l, err := s.lessonLink(r.Context(), m.Workspace.ID, id, ref)
	if o := lessonOwner(m); err == nil && o != 0 && l.ByMember != o {
		err = store.ErrNotFound // a coach changes only the links they made
	}
	if err != nil {
		setlistErr(w, err)
		return
	}
	exp := l.Expires
	u := store.LessonUpdate{SetTakes: req.Takes != nil}
	if req.Takes != nil {
		if len(*req.Takes) > 0 && s.recDir == "" {
			writeErr(w, http.StatusBadRequest, "too many recordings (max 20)")
			return
		}
		u.Takes = *req.Takes
	}
	var ok2 bool
	if u.Practice, u.For, u.Rev, ok2 = s.lessonPractice(w, r, id, req.lessonReq, exp); !ok2 {
		return
	}
	switch err := s.st.UpdateLessonBrief(r.Context(), m, id, ref, u, req.Consent); {
	case errors.Is(err, store.ErrBadTask):
		writeErr(w, http.StatusBadRequest, "the practice take is not on this link")
	case errors.Is(err, store.ErrNotOwnTake):
		writeErr(w, http.StatusBadRequest, "only your own complete recordings")
	case errors.Is(err, store.ErrNoConsent):
		writeErr(w, http.StatusConflict, "lesson recordings need the parents' consent")
	case err != nil:
		setlistErr(w, err)
	default:
		w.WriteHeader(http.StatusNoContent)
	}
}

// previewLesson renders the page as pupils will see it (Zo zien leerlingen
// het), from the panel's choices before they are shared. The players use
// the member's own audio route.
func (s *server) previewLesson(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req lessonReq
	if !readJSON(w, r, &req) {
		return
	}
	m := member(r)
	sl, err := s.st.Setlist(r.Context(), m.Workspace.ID, id)
	if err != nil {
		setlistErr(w, err)
		return
	}
	if req.Days < 1 || req.Days > lessonDaysMax {
		req.Days = lessonDaysDefault
	}
	b := store.LessonBrief{Ref: "voorbeeld", Setlist: id, Times: cleanName(req.Times, 120), Place: cleanName(req.Place, 120), Scat: req.Scat,
		Expires: lessonExpiry(time.Now(), req.Days).Unix(), For: req.For, PracticeAt: time.Now().Unix()}
	if req.Ref != "" {
		l, err := s.lessonLink(r.Context(), m.Workspace.ID, id, req.Ref)
		if err != nil {
			setlistErr(w, err)
			return
		}
		l.For, l.PracticeAt = req.For, b.PracticeAt
		b = l
	} else if grips, msg := lessonGripsJSON(req.Grips); msg == "" {
		b.Grips = grips
	}
	if !req.KeepTakes {
		if len(req.Takes) > 20 {
			writeErr(w, http.StatusBadRequest, "too many recordings (max 20)")
			return
		}
		b.Takes = nil
		for i, t := range req.Takes {
			rec, err := s.st.Recording(r.Context(), m.Workspace.ID, t.Recording)
			if err != nil || rec.Uploader != m.ID || t.Kind != "docent" && t.Kind != "les" {
				writeErr(w, http.StatusBadRequest, "only your own complete recordings")
				return
			}
			if t.Kind == "les" && req.Consent {
				t.ConsentAt = 1
			}
			t.Position = i
			b.Takes = append(b.Takes, t)
		}
	}
	items := s.lessonItems(r.Context(), m.Workspace.ID, sl)
	tasks, msg := lessonTasks(req.Practice, items)
	if msg != "" {
		writeErr(w, http.StatusBadRequest, msg)
		return
	}
	b.Practice = tasks
	for i := range b.Practice {
		b.Practice[i].Slot = -1
		for _, t := range b.Takes {
			if t.Recording == b.Practice[i].Take {
				b.Practice[i].Slot = t.Position
			}
		}
	}
	lt := s.pageText(r)
	v := s.lessonView(r.Context(), lt, m.Workspace, b, sl, func(t store.LessonTake) string {
		return "/api/recordings/" + strconv.FormatInt(t.Recording, 10) + "/audio"
	})
	v.Report = ""
	writeJSON(w, http.StatusOK, map[string]string{"html": lessonPage(lt, nil, v, "")})
}

// lessonLink: one link of the setlist, by ref.
func (s *server) lessonLink(ctx context.Context, ws, setlist int64, ref string) (store.LessonBrief, error) {
	ls, err := s.st.LessonBriefs(ctx, ws, setlist)
	if err != nil {
		return store.LessonBrief{}, err
	}
	for _, l := range ls {
		if l.Ref == ref {
			return l, nil
		}
	}
	return store.LessonBrief{}, store.ErrNotFound
}

// lessonExpiry: the end of the last day the link works, days from now.
func lessonExpiry(now time.Time, days int) time.Time {
	d := now.AddDate(0, 0, days)
	return time.Date(d.Year(), d.Month(), d.Day(), 23, 59, 59, 0, d.Location())
}

func (s *server) revokeLessonBrief(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	if err := s.st.RevokeLessonBrief(r.Context(), member(r).Workspace.ID, id, r.PathValue("ref"), lessonOwner(member(r))); err != nil {
		setlistErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func lessonHeaders(w http.ResponseWriter) {
	h := w.Header()
	h.Set("Cache-Control", "no-store")
	h.Set("X-Robots-Tag", "noindex")
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; media-src 'self'; base-uri 'none'; form-action 'none'")
}

func lessonGonePage(w http.ResponseWriter, r *http.Request) {
	t := textFor(requestLang(r))
	langHeaders(w, r, t.Lang)
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(http.StatusNotFound)
	io.WriteString(w, goneHTML(t, t.T("pub.l.title"), t.T("pub.g.goneH"), t.T("pub.l.gone")))
}

// lessonByToken resolves the path's token; false after answering 404.
func (s *server) lessonByToken(w http.ResponseWriter, r *http.Request) (store.Workspace, store.LessonBrief, string, bool) {
	tok := r.PathValue("token")
	if tok == "" || len(tok) > 64 {
		lessonGonePage(w, r)
		return store.Workspace{}, store.LessonBrief{}, "", false
	}
	ws, b, err := s.st.LessonBriefByToken(r.Context(), tok, time.Now())
	if errors.Is(err, store.ErrNotFound) {
		lessonGonePage(w, r)
		return ws, b, "", false
	}
	if err != nil {
		serverErr(w, err)
		return ws, b, "", false
	}
	return ws, b, tok, true
}

// publicLesson serves a Lesbrief as a self-contained page without script.
func (s *server) publicLesson(w http.ResponseWriter, r *http.Request) {
	lessonHeaders(w)
	ws, b, tok, ok := s.lessonByToken(w, r)
	if !ok {
		return
	}
	sl, err := s.st.Setlist(r.Context(), ws.ID, b.Setlist)
	if err != nil {
		setlistErr(w, err)
		return
	}
	lt := s.publicText(w, r)
	v := s.lessonView(r.Context(), lt, ws, b, sl, func(t store.LessonTake) string {
		return "/lesbrief/" + tok + "/opname/" + strconv.Itoa(t.Position+1)
	})
	if s.reportForm && !s.publicOff { // /melden answers 404 while public pages are off
		v.Report = "/melden?lesbrief=" + b.ReportID
	}
	// Opnames van leerlingen ontvangen (S98): the send buttons while the inbox
	// is on, and this device's own Jouw opnames (never anything of another pupil).
	v.Inbox = s.recDir != "" && s.st.LessonInboxOpen(r.Context(), b.Ref)
	if c, err := r.Cookie(lessonCookie); err == nil {
		if p, err := s.st.LessonPupilByReceipt(r.Context(), b.Ref, c.Value); err == nil {
			v.Mine = "/lesbrief/" + tok + "/jij/" + c.Value
			if takes, err := s.st.PupilTakes(r.Context(), p.ID); err == nil {
				v.MineTakes = len(takes)
				for _, tk := range takes {
					if len(s.lessonRemarks(r.Context(), ws.ID, tk.Recording)) > 0 {
						v.MineAnswered++
					}
				}
			}
		}
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	io.WriteString(w, lessonPage(lt, r, v, "/lesbrief/"+tok))
}

// lessonView builds what the page may show from a link; src gives a
// recording's player address (the link's slot, or the member's own route in
// the preview).
func (s *server) lessonView(ctx context.Context, lt pubText, ws store.Workspace, b store.LessonBrief, sl store.Setlist, src func(store.LessonTake) string) lessonView {
	until := time.Unix(b.Expires, 0).Format("2006-01-02")
	v := lessonView{Band: ws.Name, Until: lt.Long(until), Times: b.Times, Place: b.Place}
	v.Dates = s.lessonDays(ctx, ws.ID, sl.ID, until)
	for i := range v.Dates {
		v.Dates[i].Day = lt.Long(v.Dates[i].ISO)
	}
	items := s.lessonItems(ctx, ws.ID, sl)
	for _, x := range items {
		sv := s.lessonSong(x.doc, x.set, b, false) // an open link: singers numbered (M31)
		sv.Anchor = "lied-" + strconv.Itoa(x.Item)
		v.Songs = append(v.Songs, sv)
	}
	takes := map[int]lessonTakeView{}
	var order []int
	if s.recDir != "" {
		for _, t := range b.Takes {
			rec, err := s.st.Recording(ctx, ws.ID, t.Recording)
			if err != nil || !lessonPlayable(b, t, rec) {
				continue
			}
			takes[t.Position] = lessonTakeView{N: t.Position + 1, Kind: t.Kind, Day: lt.Long(rec.Day), Duration: rec.Duration, Src: src(t)}
			order = append(order, t.Position)
		}
	}
	attached := map[int]bool{}
	if len(b.Practice) > 0 {
		p := &lessonPracticeView{}
		today := time.Now().Format("2006-01-02")
		switch {
		case b.For != "" && b.For >= today:
			p.Heading = lt.T("pub.l.practiceFor", "day", lt.When(b.For))
		case b.For != "":
			// Nobody set a list for the next lesson: say whose list this is.
			p.Heading = lt.T("pub.l.practiceWas", "day", lt.When(b.For))
			p.Note = lt.T("pub.l.practiceWasNote")
		default:
			p.Heading = lt.T("pub.l.practiceNext")
			if b.PracticeAt > 0 {
				p.Note = lt.T("pub.l.practiceSet", "day", lt.When(time.Unix(b.PracticeAt, 0).Format("2006-01-02")))
			}
		}
		for _, t := range b.Practice {
			x := lessonTaskItem(t, items)
			if x == nil {
				p.Hidden++
				continue
			}
			tv := lessonTaskView{N: x.N, Title: x.Title, Anchor: "lied-" + strconv.Itoa(x.Item)}
			if in, ok := instruments.ByID(t.Instrument); ok && t.Instrument != "" {
				tv.Bits = append(tv.Bits, lt.instrumentName(t.Instrument, in.Name))
			}
			if t.Section != "" {
				tv.Bits = append(tv.Bits, t.Section)
			}
			if t.Reps > 0 {
				tv.Bits = append(tv.Bits, lt.T("pub.l.reps", "n", t.Reps))
			}
			if t.BPM > 0 {
				tv.Bits = append(tv.Bits, lt.T("pub.l.bpm", "n", t.BPM))
			}
			if tk, ok := takes[t.Slot]; ok && t.Slot >= 0 {
				tv.Take, attached[t.Slot] = &tk, true
				tv.KeyNote = x.Transpose != 0
			}
			p.Tasks = append(p.Tasks, tv)
		}
		v.Practice = p
	}
	for _, n := range order {
		if !attached[n] {
			v.Takes = append(v.Takes, takes[n])
		}
	}
	if b.ConsentAt != 0 {
		v.Consent = lt.Long(time.Unix(b.ConsentAt, 0).Format("2006-01-02"))
	}
	return v
}

// lessonSong: one song of the setlist as it may leave the band. named keeps
// the singers' names in the scat sheet's part cues, only for a personal link
// (M31); every open link numbers them (zanger 1, zanger 2).
func (s *server) lessonSong(d store.SongDoc, it SetItem, b store.LessonBrief, named bool) lessonSongView {
	key := scat.TransposeKey(d.Key, it.Transpose)
	flat := scat.FlatKey(key)
	var sheet string
	if b.Scat {
		seed := scatSeed(b.Ref + ":" + strconv.FormatInt(d.ID, 10))
		if named {
			sheet = scat.SheetNamed(d.Body, seed)
		} else {
			sheet = scat.Sheet(d.Body, seed)
		}
	} else {
		sheet = scat.Chart(d.Body)
	}
	sv := lessonSongView{Title: d.Title, Artist: d.Artist, Key: key, Capo: d.Capo, Tempo: songTempo(d.Body), Sheet: scat.TransposeChart(strings.TrimRight(sheet, "\n"), it.Transpose, flat)}
	if it.Capo != nil {
		sv.Capo = *it.Capo
	}
	if it.BPM != nil {
		sv.Tempo = *it.BPM
	}
	sv.Transposed = it.Transpose != 0
	var c []Grip
	switch {
	case !sv.Transposed && d.Sheet != nil:
		c, _ = sheetOut(*d.Sheet)["chords"].([]Grip)
	case sv.Transposed:
		// Lesson-key grips, computed in the teacher's browser (lessonGripSet).
		var sets []lessonGripSet
		json.Unmarshal(b.Grips, &sets)
		for _, x := range sets {
			if x.Song == d.ID && x.Transpose == it.Transpose {
				c, sv.Moved = x.Chords, true
			}
		}
	}
	by := map[string]*lessonGrips{}
	for _, g := range c {
		if !scat.IsChord(g.N) {
			continue
		}
		x := g.N + " " + fretText(g.F)
		sec := ""
		if g.S != "" && strings.Contains(sheet, "["+g.S+"]") { // only a section the chart shows
			sec = g.S
			x += " (" + g.S + ")"
		}
		if by[g.I] == nil {
			id := g.I
			if id == "" {
				id = "guitar"
			}
			by[g.I] = &lessonGrips{Instrument: instrumentNames[g.I], ID: id}
		}
		by[g.I].Grips = append(by[g.I].Grips, x)
		by[g.I].Shapes = append(by[g.I].Shapes, lessonShape{Grip: g, Section: sec})
	}
	for _, inst := range instrumentOrder {
		if gs := by[inst]; gs != nil {
			sv.Grips = append(sv.Grips, *gs)
		}
	}
	return sv
}

// lessonGripSet: the grips of one transposed song in the lesson key, as the
// teacher's browser computed them with the music modules.
type lessonGripSet struct {
	Song      int64  `json:"song"`
	Transpose int    `json:"transpose"`
	Chords    []Grip `json:"chords"`
}

// lessonGripsJSON checks the shape and size of lesson-key grips: chord
// symbols, frets and fingers in range, at most 200 songs of 200 grips.
func lessonGripsJSON(sets []lessonGripSet) ([]byte, string) {
	if len(sets) > 200 {
		return nil, "too many songs (max 200)"
	}
	out := make([]lessonGripSet, 0, len(sets))
	for _, x := range sets {
		if x.Song <= 0 || x.Transpose == 0 || x.Transpose < -11 || x.Transpose > 11 {
			return nil, "bad song or transpose"
		}
		q := sheetReq{Chords: x.Chords}
		_, body, msg := q.validate()
		if msg != "" {
			return nil, msg
		}
		var sb sheetBody
		json.Unmarshal(body, &sb)
		for _, g := range sb.Chords {
			if !scat.IsChord(g.N) {
				return nil, "grip name is not a chord"
			}
		}
		x.Chords = sb.Chords
		out = append(out, x)
	}
	b, _ := json.Marshal(out)
	return b, ""
}

// putLessonGrips replaces a link's lesson-key grips (Lesbrief bijwerken).
func (s *server) putLessonGrips(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Grips []lessonGripSet `json:"grips"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	grips, msg := lessonGripsJSON(req.Grips)
	if msg != "" {
		writeErr(w, http.StatusBadRequest, msg)
		return
	}
	if err := s.st.SetLessonGrips(r.Context(), member(r).Workspace.ID, id, r.PathValue("ref"), grips, lessonOwner(member(r))); err != nil {
		setlistErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// The grip instruments of the one list (internal/instruments; "" is the guitar).
var instrumentOrder, instrumentNames = func() ([]string, map[string]string) {
	order, names := []string{}, map[string]string{}
	for _, in := range instruments.Grips() {
		id := in.ID
		if id == "guitar" {
			id = ""
		}
		order, names[id] = append(order, id), in.Name
	}
	return order, names
}()

// fretText: "x32010", or "x 10 12 12 10 x" when a fret has two digits.
func fretText(f []int) string {
	wide := false
	for _, x := range f {
		wide = wide || x > 9
	}
	parts := make([]string, len(f))
	for i, x := range f {
		if x < 0 {
			parts[i] = "x"
		} else {
			parts[i] = strconv.Itoa(x)
		}
	}
	if wide {
		return strings.Join(parts, " ")
	}
	return strings.Join(parts, "")
}

// Recheck on each page and audio request, including links created before
// the uploader corrected the origin of a recording.
func lessonPlayable(b store.LessonBrief, t store.LessonTake, rec store.Recording) bool {
	if rec.State == "uploading" {
		return false
	}
	if t.Kind == "les" {
		return t.ConsentAt != 0 || b.ConsentAt != 0
	}
	return t.Kind == "docent" && rec.Origin != store.OriginLes
}

// A removed recording leaves a gap in the original slot numbers.
func (s *server) publicLessonTake(w http.ResponseWriter, r *http.Request) {
	lessonHeaders(w)
	ws, b, _, ok := s.lessonByToken(w, r)
	if !ok {
		return
	}
	n, err := strconv.Atoi(r.PathValue("n"))
	if err == nil && n > 0 && s.recDir != "" {
		for _, t := range b.Takes {
			if t.Position+1 != n {
				continue
			}
			rec, err := s.st.Recording(r.Context(), ws.ID, t.Recording)
			if err == nil && lessonPlayable(b, t, rec) {
				s.serveTakeFile(w, r, rec)
				return
			}
			break
		}
	}
	lessonGonePage(w, r)
}

// hasLessonTake: a recording of the lesson is on the page.
func (v lessonView) hasLessonTake() bool {
	for _, t := range v.Takes {
		if t.Kind == "les" {
			return true
		}
	}
	if v.Practice != nil {
		for _, t := range v.Practice.Tasks {
			if t.Take != nil && t.Take.Kind == "les" {
				return true
			}
		}
	}
	return false
}

// lessonView is everything the page may show: the allowlist.
type lessonView struct {
	Band, Until, Times, Place string
	Dates                     []lessonDate
	Practice                  *lessonPracticeView // the practice list, when the link has one
	Songs                     []lessonSongView
	Takes                     []lessonTakeView // the recordings no assignment plays
	Consent                   string           // the day the teacher confirmed the parents' consent
	Report                    string           // Probleem melden: the signed-out report form, when this server has one
	// S98: the teacher receives takes (Stuur je opname), and this device's
	// own receipt page with how many takes and how many have remarks.
	Inbox                   bool
	Mine                    string
	MineTakes, MineAnswered int
}

type lessonDate struct{ ISO, Day, Kind, Start, Place string }

// lessonPracticeView: the practice list for the next lesson.
type lessonPracticeView struct {
	Heading, Note string
	Tasks         []lessonTaskView
	Hidden        int // assignments the changed setlist no longer fits
}

type lessonTaskView struct {
	N             int
	Title, Anchor string
	Bits          []string // instrument, section, repetitions, tempo
	Take          *lessonTakeView
	KeyNote       bool // the song is transposed on the setlist: the take may be in another key
}

type lessonSongView struct {
	Anchor             string // the page anchor of its position in the setlist
	Title, Artist, Key string
	Capo, Tempo        int
	Transposed         bool
	Moved              bool   // grips in the lesson key, from the teacher's browser
	Sheet              string // chord chart or scat sheet: never lyrics
	Grips              []lessonGrips
}

type lessonGrips struct {
	Instrument string
	ID         string        // the instrument's id (instrument.<id> in the catalogues)
	Grips      []string      // "C x32010 (Refrein)": the text of each grip
	Shapes     []lessonShape // the same grips, drawn
}

type lessonShape struct {
	Grip
	Section string // the chart's section this grip is for, "" for the whole song
}

type lessonTakeView struct {
	N        int
	Kind     string
	Day      string
	Duration float64
	Src      string
}

func lessonPage(t pubText, r *http.Request, v lessonView, base string) string {
	e := html.EscapeString
	var sb strings.Builder
	sb.WriteString(`<!doctype html><html lang="` + t.Lang + `"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><meta name="robots" content="noindex">`)
	sb.WriteString(`<title>` + e(t.T("pub.l.title")) + ` · ` + e(v.Band) + `</title><style>` + plotCSS + `
dl{display:grid;grid-template-columns:max-content 1fr;gap:4px 14px;margin:0 0 14px}dt{color:#6b645c}dd{margin:0}
h2{font:700 18px Archivo,Inter,system-ui,sans-serif;margin:18px 0 6px}h3{font:700 16px Archivo,Inter,system-ui,sans-serif;margin:0}
.song{border-top:1px solid #d8d2ca;padding:14px 0}.meta{color:#6b645c;margin:2px 0 8px}
pre{font:13px/1.35 ui-monospace,Menlo,Consolas,monospace;background:#f6f3ef;border-radius:6px;padding:8px 10px;margin:6px 0;overflow-x:auto;white-space:pre}
.facts-k{display:inline-block;font-size:12px;font-weight:700;background:#f6f3ef;border-radius:6px;padding:1px 7px;margin-right:4px}
.dates{list-style:none;padding:0;margin:0 0 12px;display:grid;gap:8px}.dates li{display:flex;gap:12px;align-items:center}
.tile{flex:none;width:52px;border:1px solid #d8d2ca;border-radius:10px;text-align:center;line-height:1.1;padding:4px 0;background:#fff}
.tile small{display:block;font-size:11px;color:#6b645c;text-transform:uppercase;letter-spacing:.04em}.tile b{display:block;font:800 20px Archivo,Inter,system-ui,sans-serif}
.dates .gig .tile{border-color:#e2462c;background:#fdf1ee}.dates .what{font-weight:700}.dates .gig .what{color:#b8321c}
.sec{margin:8px 0}.sec h4{font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:#6b645c;margin:0 0 3px}
.bars{display:flex;flex-wrap:wrap;gap:4px;margin:0 0 4px}.bar{min-width:64px;flex:0 1 auto;border-left:2px solid #141210;padding:4px 10px 4px 8px;background:#f6f3ef;border-radius:0 6px 6px 0;font-weight:650;white-space:nowrap}
.bar+.bar{border-left-color:#d8d2ca}.rep{align-self:center;font-size:12px;font-weight:700;color:#6b645c;padding:0 4px}.cue{margin:4px 0 2px;font-size:13px;font-style:italic;color:#6b645c}.ln{font:13px/1.35 ui-monospace,Menlo,Consolas,monospace;white-space:pre;overflow-x:auto;margin:2px 0;color:#6b645c}
.grips{margin:10px 0 0}.grips h4{font-size:13px;margin:6px 0 4px}.dgs{display:flex;flex-wrap:wrap;gap:6px 10px;margin:0;padding:0;list-style:none}
.dgs li{width:64px;text-align:center;font-size:12px;color:#6b645c}.dgs li b{display:block;font-size:14px;color:#141210}.dgs svg{display:block;width:64px;height:auto}
.take{margin:8px 0}.take audio{display:block;width:100%;margin-top:4px}
.practice{border:2px solid #141210;border-radius:10px;padding:2px 14px 10px;margin:14px 0}.practice h2{margin-top:12px}
.tasks{list-style:none;padding:0;margin:0}.task{border-top:1px solid #d8d2ca;padding:10px 0}.task:first-child{border-top:0}
.task>b{display:block;font-size:17px}.task a.send{margin-left:12px}.sendbtn{display:inline-flex;align-items:center;min-height:48px;padding:0 18px;border-radius:10px;background:#141210;color:#fff;font-weight:700;text-decoration:none;margin:4px 0 0}
.inbox{border-top:1px solid #d8d2ca;margin-top:14px}.task .meta{margin:2px 0 4px}.task a{display:inline-block;min-height:44px;line-height:44px;font-weight:700}
` + langCSS + `</style></head><body>`)
	sb.WriteString(`<h1>` + e(t.T("pub.l.title")) + ` · ` + e(v.Band) + `</h1><p class="sub">` + e(t.T("pub.l.sub", "until", v.Until)) + `</p>`)
	var facts []string
	for _, x := range [][2]string{{t.T("pub.p.askWhen"), v.Times}, {t.T("pub.g.where"), v.Place}} {
		if x[1] != "" {
			facts = append(facts, `<dt>`+x[0]+`</dt><dd>`+e(x[1])+`</dd>`)
		}
	}
	// With a practice list, the dates follow it: when and where, then what to
	// practise, on the first screen of a phone however many dates there are.
	dates := func() {
		sb.WriteString(`<ul class="dates">`)
		for _, d := range v.Dates {
			sb.WriteString(lessonDateHTML(t, d))
		}
		sb.WriteString(`</ul>`)
	}
	if len(facts) > 0 || len(v.Dates) > 0 && v.Practice == nil {
		sb.WriteString(`<h2>` + e(t.T("pub.l.timesPlace")) + `</h2>`)
		if len(facts) > 0 {
			sb.WriteString(`<dl class="facts">` + strings.Join(facts, "") + `</dl>`)
		}
		if len(v.Dates) > 0 && v.Practice == nil {
			dates()
		}
	}
	takeHTML := func(tk lessonTakeView) {
		label := t.T("pub.l.takeTeacher")
		if tk.Kind == "les" {
			label = t.T("pub.l.takeLesson")
		}
		sb.WriteString(`<div class="take"><b>` + e(label) + `</b> · ` + e(tk.Day))
		if tk.Duration > 0 {
			sec := int(tk.Duration + 0.5)
			sb.WriteString(fmt.Sprintf(" · %d:%02d", sec/60, sec%60))
		}
		src := tk.Src
		if src == "" {
			src = base + "/opname/" + strconv.Itoa(tk.N)
		}
		sb.WriteString(`<audio controls preload="none" src="` + e(src) + `"></audio></div>`)
	}
	if p := v.Practice; p != nil {
		sb.WriteString(`<section class="practice" id="oefenen"><h2>` + e(p.Heading) + `</h2>`)
		if p.Note != "" {
			sb.WriteString(`<p class="meta">` + e(p.Note) + `</p>`)
		}
		if len(p.Tasks) > 0 {
			sb.WriteString(`<ol class="tasks">`)
			for _, tk := range p.Tasks {
				sb.WriteString(`<li class="task"><b>` + strconv.Itoa(tk.N) + `. ` + e(tk.Title) + `</b>`)
				if len(tk.Bits) > 0 {
					sb.WriteString(`<p class="meta">` + e(strings.Join(tk.Bits, " · ")) + `</p>`)
				}
				if tk.Take != nil {
					takeHTML(*tk.Take)
					if tk.KeyNote {
						sb.WriteString(`<p class="meta">` + e(t.T("pub.l.keyNote")) + `</p>`)
					}
				}
				sb.WriteString(`<a href="#` + e(tk.Anchor) + `">` + e(t.T("pub.l.seeChords")) + `</a>`)
				if v.Inbox {
					sb.WriteString(` <a class="send" href="` + e(base) + `/stuur?taak=` + strconv.Itoa(tk.N) + `">` + e(t.T("pub.ls.sendTask")) + `</a>`)
				}
				sb.WriteString(`</li>`)
			}
			sb.WriteString(`</ol>`)
		}
		switch {
		case p.Hidden > 0:
			sb.WriteString(`<p class="meta">` + e(t.N("pub.l.hidden", p.Hidden)) + `</p>`)
		}
		sb.WriteString(`</section>`)
		if len(v.Dates) > 0 {
			sb.WriteString(`<h2>` + e(t.T("pub.l.comingDates")) + `</h2>`)
			dates()
		}
	}
	if len(v.Songs) > 0 {
		sb.WriteString(`<h2>` + e(t.T("pub.g.setlist")) + `</h2><p class="meta">` + e(t.T("pub.l.chordsNote")) + `</p>`)
		for i, x := range v.Songs {
			sb.WriteString(`<section class="song" id="` + e(x.Anchor) + `"><h3>` + strconv.Itoa(i+1) + `. ` + e(x.Title) + `</h3>`)
			var meta []string
			if x.Artist != "" {
				meta = append(meta, e(x.Artist))
			}
			if x.Key != "" {
				meta = append(meta, e(t.T("pub.g.key", "key", x.Key)))
			}
			if x.Capo > 0 {
				meta = append(meta, e(t.T("pub.g.capo", "n", x.Capo)))
			}
			if x.Tempo > 0 {
				meta = append(meta, e(t.T("pub.g.tempo", "n", x.Tempo)))
			}
			if len(meta) > 0 {
				sb.WriteString(`<p class="meta">` + strings.Join(meta, " · ") + `</p>`)
			}
			if strings.TrimSpace(x.Sheet) != "" {
				sb.WriteString(chartHTML(x.Sheet))
			}
			if len(x.Grips) > 0 {
				sb.WriteString(`<div class="grips">`)
				for _, g := range x.Grips {
					sb.WriteString(`<h4>` + e(t.instrumentName(g.ID, g.Instrument)) + `</h4><ul class="dgs">`)
					for i, sh := range g.Shapes {
						sb.WriteString(`<li>` + gripSVG(sh.Grip, g.Grips[i]) + `<b>` + e(sh.N) + `</b>`)
						if sh.Section != "" {
							sb.WriteString(e(sh.Section))
						}
						sb.WriteString(`</li>`)
					}
					sb.WriteString(`</ul>`)
				}
				sb.WriteString(`</div>`)
			} else if x.Transposed && !x.Moved {
				sb.WriteString(`<p class="meta">` + e(t.T("pub.l.transposed")) + `</p>`)
			}
			sb.WriteString(`</section>`)
		}
	}
	if len(v.Takes) > 0 {
		sb.WriteString(`<h2>` + e(t.T("pub.l.takes")) + `</h2>`)
		for _, tk := range v.Takes {
			takeHTML(tk)
		}
	}
	if les := v.hasLessonTake(); les {
		if v.Consent != "" {
			sb.WriteString(`<p class="meta">` + e(t.T("pub.l.consent", "date", v.Consent)) + `</p>`)
		}
	}
	if v.Inbox || v.Mine != "" {
		sb.WriteString(`<section class="inbox" id="stuur">`)
		if v.Inbox {
			sb.WriteString(`<h2>` + e(t.T("pub.ls.title")) + `</h2><p class="meta">` + e(t.T("pub.ls.pageLine")) + `</p><a class="sendbtn" href="` + e(base) + `/stuur">` + e(t.T("pub.ls.sendTask")) + `</a>`)
		}
		if v.Mine != "" {
			line := t.N("pub.ls.mineCount", v.MineTakes)
			if v.MineAnswered > 0 {
				line += " · " + t.N("pub.ls.answered", v.MineAnswered)
			}
			sb.WriteString(`<p><a href="` + e(v.Mine) + `">` + e(t.T("pub.ls.mine")) + `</a> <span class="meta">` + e(line) + `</span></p>`)
		}
		sb.WriteString(`</section>`)
	}
	sb.WriteString(`<p class="foot">` + e(t.T("pub.l.foot", "band", v.Band, "until", v.Until)) + `</p>`)
	if v.Report != "" {
		sb.WriteString(`<p class="foot"><a href="` + e(v.Report) + `">` + e(t.T("pub.l.report")) + `</a> ` + e(t.T("pub.l.reportTail")) + `</p>`)
	}
	if r != nil {
		sb.WriteString(langSwitchHTML(t, r))
	}
	sb.WriteString(`</body></html>`)
	return sb.String()
}

// lessonDateHTML: a date tile (weekday, day, month) and what happens, in words.
func lessonDateHTML(t pubText, d lessonDate) string {
	e := html.EscapeString
	what := t.T("pub.l.appointment")
	switch d.Kind {
	case "repetitie":
		what = t.T("pub.l.lesson")
	case "optreden":
		what = t.T("pub.p.gig")
	}
	what = e(what)
	tile := e(d.Day)
	if x, err := time.Parse("2006-01-02", d.ISO); err == nil {
		tile = `<small>` + e(t.Weekday(d.ISO)) + `</small><b>` + strconv.Itoa(x.Day()) + `</b><small>` + e(t.MonthShort(d.ISO)) + `</small>`
	}
	var rest []string
	for _, y := range []string{d.Start, d.Place} {
		if y != "" {
			rest = append(rest, e(y))
		}
	}
	cls := ""
	if d.Kind == "optreden" {
		cls = ` class="gig"`
	}
	return `<li` + cls + `><span class="tile" aria-hidden="true">` + tile + `</span><span><span class="what">` + what + `</span> · ` + e(d.Day) +
		`<br><span class="meta">` + strings.Join(rest, " · ") + `</span></span></li>`
}

// chartHTML draws a chord chart (scat.Chart's output, or the scat sheet) as
// sections of bars: a bar per "| … |" on a chord line, else a cell per chord,
// with repeat marks ("x2") beside them. Other lines (the scat syllables, tab)
// stay as they are, monospaced.
func chartHTML(sheet string) string { return chartPartHTML(pubText{}, sheet, nil) }

// chartPartHTML is chartHTML that, given a part (the personal brief, W81),
// draws each lane as a fold of its own: open for the reader's part, closed
// for the others, a tap opens it (no script). A lane's lines stay as they are.
func chartPartHTML(pt pubText, sheet string, p *briefPart) string {
	e := html.EscapeString
	var sb strings.Builder
	open := false
	lanes := map[int]scat.Lane{}
	if p != nil {
		for _, l := range scat.SheetLanes(sheet) {
			lanes[l.Row] = l
		}
	}
	laneEnd := -1
	var voice []string // who sings from the last vocal cue of this section
	for i, l := range strings.Split(sheet, "\n") {
		if i == laneEnd {
			sb.WriteString(`</details>`)
			laneEnd = -1
		}
		if ln, ok := lanes[i]; ok {
			if !open {
				sb.WriteString(`<div class="sec">`)
				open = true
			}
			switch {
			case len(p.Roles) == 0 && !p.Out:
				sb.WriteString(`<details class="lane" open><summary>` + e(ln.Name) + `</summary>`)
			case p.own(ln.Name):
				sb.WriteString(`<details class="lane mine" open><summary>` + e(ln.Name) + ` <span>· ` + e(pt.T("pub.g.laneMine")) + `</span></summary>`)
			default:
				sb.WriteString(`<details class="lane"><summary>` + e(ln.Name) + `</summary>`)
			}
			laneEnd = ln.End
			continue
		}
		t := strings.TrimSpace(l)
		if laneEnd >= 0 {
			if t != "" {
				sb.WriteString(`<div class="ln">` + e(l) + `</div>`)
			}
			continue
		}
		if t == "" {
			continue
		}
		if name, _, ok := scat.HeaderName(t); ok && strings.HasPrefix(t, "[") { // the band's own sheet may carry "[Intro] x2"
			if open {
				sb.WriteString(`</div>`)
			}
			sb.WriteString(`<div class="sec"><h4>` + e(name) + `</h4>`)
			open = true
			voice = nil
			continue
		}
		if !open {
			sb.WriteString(`<div class="sec">`)
			open = true
		}
		if cue, ok := strings.CutPrefix(t, ">"); ok { // a part cue: the band's own words (W85)
			if cue = strings.TrimSpace(cue); cue != "" {
				// The reader's own cue stands out, as on the signed-in sheet (W79): a vocal
				// cue naming their voice or name, the keys cue for a keys player.
				cls := "cue"
				if part, voices, ok := scat.CueOf(cue); ok && p != nil {
					if part == "vocals" {
						voice = voices
					}
					if (part == "vocals" && sings(voices, p.Voices)) || (part == "keys" && p.Keys) {
						cls = "cue mine"
					}
				}
				sb.WriteString(`<div class="` + cls + `">` + e(cue) + `</div>`)
			}
			continue
		}
		bars, rep, ok := chordBars(t)
		if !ok {
			// A sung line under a cue that names the reader's voice is theirs (W79).
			own := ""
			if p != nil && !strings.Contains(t, "|") && sings(voice, p.Voices) {
				own = " mine"
			}
			if p != nil && p.Lyrics && !strings.Contains(t, "|") { // a sung line on a ticked personal link
				sb.WriteString(`<div class="ly` + own + `">` + e(t) + `</div>`)
				continue
			}
			sb.WriteString(`<div class="ln` + own + `">` + e(l) + `</div>`)
			continue
		}
		sb.WriteString(`<div class="bars">`)
		for _, b := range bars {
			sb.WriteString(`<span class="bar">` + e(strings.Join(b, "  ")) + `</span>`)
		}
		if rep != "" {
			sb.WriteString(`<span class="rep">` + e(rep) + `</span>`)
		}
		sb.WriteString(`</div>`)
	}
	if laneEnd >= 0 {
		sb.WriteString(`</details>`)
	}
	if open {
		sb.WriteString(`</div>`)
	}
	return sb.String()
}

// sings is cues.ts sings: a line with these voices is one the reader sings.
func sings(voices []string, mine map[string]bool) bool {
	return slices.ContainsFunc(voices, func(v string) bool { return mine[v] })
}

// chordBars splits a chord line into bars. ok is false for anything that is
// not only chords, bar marks and a repeat mark.
func chordBars(line string) (bars [][]string, rep string, ok bool) {
	barred := strings.Contains(line, "|")
	var cur []string
	flush := func() {
		if len(cur) > 0 {
			bars = append(bars, cur)
			cur = nil
		}
	}
	for _, tok := range strings.Fields(line) {
		if isRepeat(tok) {
			rep = strings.Replace(strings.ToLower(tok), "x", "×", 1)
			continue
		}
		core := strings.Trim(tok, "|:")
		lead, trail := len(tok)-len(strings.TrimLeft(tok, "|:")) > 0, len(tok)-len(strings.TrimRight(tok, "|:")) > 0
		if lead {
			flush()
		}
		if core != "" {
			// Beat dots and rhythm directions belong in a bar too ("| G . . . |", "| HIT |").
			if !scat.IsChord(strings.TrimRight(core, "*")) && core != "%" && core != "-" && !(barred && (strings.Trim(core, ".") == "" || scat.RhythmMark(core) != "")) {
				return nil, "", false
			}
			cur = append(cur, core)
			if !barred {
				flush()
			}
		}
		if trail {
			flush()
		}
	}
	flush()
	return bars, rep, len(bars) > 0
}

func isRepeat(tok string) bool {
	t := strings.ToLower(strings.Trim(tok, "()"))
	if len(t) < 2 || (t[0] != 'x' && !strings.HasPrefix(t, "×")) {
		return false
	}
	_, err := strconv.Atoi(strings.TrimPrefix(strings.TrimPrefix(t, "x"), "×"))
	return err == nil
}

// gripSVG draws one grip as a small chord box (strings low to high, five
// frets from the grip's base fret), without script or external parts. label
// is its text, for screen readers.
func gripSVG(g Grip, label string) string {
	n := len(g.F)
	if n == 0 {
		return ""
	}
	base := g.B
	if base < 1 {
		base = 1
	}
	const ml, sx, top, sy = 12.0, 10.0, 14.0, 12.0
	w := ml*2 + sx*float64(n-1)
	h := top + sy*5 + 4
	x := func(s int) float64 { return ml + float64(s)*sx }
	var b strings.Builder
	fmt.Fprintf(&b, `<svg viewBox="0 0 %g %g" role="img" aria-label="%s" fill="none" stroke="#141210">`, w, h, html.EscapeString(label))
	for s := 0; s < n; s++ {
		fmt.Fprintf(&b, `<line x1="%g" y1="%g" x2="%g" y2="%g"/>`, x(s), top, x(s), top+sy*5)
	}
	for r := 0; r <= 5; r++ {
		sw := 1.0
		if r == 0 && base == 1 {
			sw = 3.5
		}
		fmt.Fprintf(&b, `<line x1="%g" y1="%g" x2="%g" y2="%g" stroke-width="%g"/>`, ml, top+float64(r)*sy, x(n-1), top+float64(r)*sy, sw)
	}
	if base > 1 {
		fmt.Fprintf(&b, `<text x="%g" y="%g" font-size="9" text-anchor="end" fill="#6b645c" stroke="none">%d</text>`, ml-4, top+sy/2+3, base)
	}
	for s, f := range g.F {
		cx := x(s)
		switch {
		case f < 0:
			fmt.Fprintf(&b, `<path d="M%g %gL%g %gM%g %gL%g %g" stroke-width="1.3"/>`, cx-3, top-9, cx+3, top-3, cx+3, top-9, cx-3, top-3)
		case f == 0:
			fmt.Fprintf(&b, `<circle cx="%g" cy="%g" r="3" stroke-width="1.3"/>`, cx, top-6)
		default:
			if row := f - base; row >= 0 && row < 5 {
				fmt.Fprintf(&b, `<circle cx="%g" cy="%g" r="4.2" fill="#141210" stroke="none"/>`, cx, top+float64(row)*sy+sy/2)
			}
		}
	}
	b.WriteString(`</svg>`)
	return b.String()
}

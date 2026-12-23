package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"net/http"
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
	if _, err := s.st.Setlist(r.Context(), m.Workspace.ID, id); err != nil {
		setlistErr(w, err)
		return
	}
	ls, err := s.st.LessonBriefs(r.Context(), m.Workspace.ID, id)
	if err != nil {
		serverErr(w, err)
		return
	}
	for i := range ls {
		ls[i].Own = ls[i].ByMember == m.ID // a coach changes and withdraws only these (lessonOwner)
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
	writeJSON(w, http.StatusOK, map[string]any{"links": ls, "takes": takes, "now": time.Now().Unix()})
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
	tok, ref, err := s.st.NewLessonBrief(r.Context(), m, b, req.Consent)
	switch {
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
	ctx := r.Context()
	sl, err := s.st.Setlist(ctx, ws.ID, b.Setlist)
	if err != nil {
		setlistErr(w, err)
		return
	}
	lt := s.publicText(w, r)
	v := lessonView{Band: ws.Name, Until: lt.Long(time.Unix(b.Expires, 0).Format("2006-01-02")), Times: b.Times, Place: b.Place}
	today := time.Now().Format("2006-01-02")
	until := time.Unix(b.Expires, 0).Format("2006-01-02")
	if evs, err := s.st.AllEvents(ctx, ws.ID, today); err == nil {
		for _, e := range evs {
			if e.Setlist == sl.ID && e.State == "bevestigd" && e.Day >= today && e.Day <= until && len(v.Dates) < 12 {
				v.Dates = append(v.Dates, lessonDate{ISO: e.Day, Day: lt.Long(e.Day), Kind: e.Kind, Start: e.Start, Place: e.Place})
			}
		}
	}
	var body setBody
	json.Unmarshal(sl.Body, &body)
	for _, it := range body.Items {
		if it.Song == 0 {
			continue
		}
		d, err := s.st.Song(ctx, ws.ID, it.Song)
		if err != nil || d.VersionOf != 0 {
			continue
		}
		if it.Version != 0 {
			if x, err := s.st.Song(ctx, ws.ID, it.Version); err == nil && x.VersionOf == it.Song {
				d = x
			}
		}
		v.Songs = append(v.Songs, s.lessonSong(d, it, b))
	}
	for _, t := range b.Takes {
		rec, err := s.st.Recording(ctx, ws.ID, t.Recording)
		if err != nil || !lessonPlayable(b, t, rec) || s.recDir == "" {
			continue
		}
		v.Takes = append(v.Takes, lessonTakeView{N: t.Position + 1, Kind: t.Kind, Day: lt.Long(rec.Day), Duration: rec.Duration})
	}
	if s.reportForm && !s.publicOff { // /melden answers 404 while public pages are off
		v.Report = "/melden?lesbrief=" + b.ReportID
	}
	if b.ConsentAt != 0 {
		v.Consent = lt.Long(time.Unix(b.ConsentAt, 0).Format("2006-01-02"))
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	io.WriteString(w, lessonPage(lt, r, v, "/lesbrief/"+tok))
}

// lessonSong: one song of the setlist as it may leave the band.
func (s *server) lessonSong(d store.SongDoc, it SetItem, b store.LessonBrief) lessonSongView {
	key := scat.TransposeKey(d.Key, it.Transpose)
	flat := scat.FlatKey(key)
	var sheet string
	if b.Scat {
		sheet = scat.Sheet(d.Body, scatSeed(b.Ref+":"+strconv.FormatInt(d.ID, 10)))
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
		return b.ConsentAt != 0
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

// lessonView is everything the page may show: the allowlist.
type lessonView struct {
	Band, Until, Times, Place string
	Dates                     []lessonDate
	Songs                     []lessonSongView
	Takes                     []lessonTakeView
	Consent                   string // the day the teacher confirmed the parents' consent
	Report                    string // Probleem melden: the signed-out report form, when this server has one
}

type lessonDate struct{ ISO, Day, Kind, Start, Place string }

type lessonSongView struct {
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
.bar+.bar{border-left-color:#d8d2ca}.rep{align-self:center;font-size:12px;font-weight:700;color:#6b645c;padding:0 4px}.ln{font:13px/1.35 ui-monospace,Menlo,Consolas,monospace;white-space:pre;overflow-x:auto;margin:2px 0;color:#6b645c}
.grips{margin:10px 0 0}.grips h4{font-size:13px;margin:6px 0 4px}.dgs{display:flex;flex-wrap:wrap;gap:6px 10px;margin:0;padding:0;list-style:none}
.dgs li{width:64px;text-align:center;font-size:12px;color:#6b645c}.dgs li b{display:block;font-size:14px;color:#141210}.dgs svg{display:block;width:64px;height:auto}
.take{margin:8px 0}.take audio{display:block;width:100%;margin-top:4px}
` + langCSS + `</style></head><body>`)
	sb.WriteString(`<h1>` + e(t.T("pub.l.title")) + ` · ` + e(v.Band) + `</h1><p class="sub">` + e(t.T("pub.l.sub", "until", v.Until)) + `</p>`)
	var facts []string
	for _, x := range [][2]string{{t.T("pub.p.askWhen"), v.Times}, {t.T("pub.g.where"), v.Place}} {
		if x[1] != "" {
			facts = append(facts, `<dt>`+x[0]+`</dt><dd>`+e(x[1])+`</dd>`)
		}
	}
	if len(facts) > 0 || len(v.Dates) > 0 {
		sb.WriteString(`<h2>` + e(t.T("pub.l.timesPlace")) + `</h2>`)
		if len(facts) > 0 {
			sb.WriteString(`<dl class="facts">` + strings.Join(facts, "") + `</dl>`)
		}
		if len(v.Dates) > 0 {
			sb.WriteString(`<ul class="dates">`)
			for _, d := range v.Dates {
				sb.WriteString(lessonDateHTML(t, d))
			}
			sb.WriteString(`</ul>`)
		}
	}
	if len(v.Songs) > 0 {
		sb.WriteString(`<h2>` + e(t.T("pub.g.setlist")) + `</h2><p class="meta">` + e(t.T("pub.l.chordsNote")) + `</p>`)
		for i, x := range v.Songs {
			sb.WriteString(`<section class="song"><h3>` + strconv.Itoa(i+1) + `. ` + e(x.Title) + `</h3>`)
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
			label := t.T("pub.l.takeTeacher")
			if tk.Kind == "les" {
				label = t.T("pub.l.takeLesson")
			}
			sb.WriteString(`<div class="take"><b>` + e(label) + `</b> · ` + e(tk.Day))
			if tk.Duration > 0 {
				sec := int(tk.Duration + 0.5)
				sb.WriteString(fmt.Sprintf(" · %d:%02d", sec/60, sec%60))
			}
			sb.WriteString(`<audio controls preload="none" src="` + e(base+"/opname/"+strconv.Itoa(tk.N)) + `"></audio></div>`)
		}
		if v.Consent != "" {
			sb.WriteString(`<p class="meta">` + e(t.T("pub.l.consent", "date", v.Consent)) + `</p>`)
		}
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
func chartHTML(sheet string) string {
	e := html.EscapeString
	var sb strings.Builder
	open := false
	for _, l := range strings.Split(sheet, "\n") {
		t := strings.TrimSpace(l)
		switch {
		case t == "":
			continue
		case strings.HasPrefix(t, "[") && strings.HasSuffix(t, "]"):
			if open {
				sb.WriteString(`</div>`)
			}
			sb.WriteString(`<div class="sec"><h4>` + e(strings.Trim(t, "[]")) + `</h4>`)
			open = true
			continue
		}
		if !open {
			sb.WriteString(`<div class="sec">`)
			open = true
		}
		bars, rep, ok := chordBars(t)
		if !ok {
			sb.WriteString(`<div class="ln">` + e(l) + `</div>`)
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
	if open {
		sb.WriteString(`</div>`)
	}
	return sb.String()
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
			if !scat.IsChord(strings.TrimRight(core, "*")) && core != "%" && core != "-" {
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

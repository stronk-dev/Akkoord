package server

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Gig-band gaps (docs/DESIGN.md §12):
//
//	events.details                      the draaiboek, via the planner's event API (planner.go)
//	GET    /api/songs/{id}/files         files attached to a song (PDF charts)
//	POST   /api/songs/{id}/files?name=   raw PDF body (max 25 MB)
//	GET    /api/songs/{id}/files/{fid}   the file, inline (frameable by the app only)
//	DELETE /api/songs/{id}/files/{fid}
//	GET    /api/stageplot                the band's stage plot {body, rev, links}
//	PUT    /api/stageplot {body, rev}    rev-checked (0: the first save); 409 + current
//	POST   /api/stageplot/links          a read-only link for the sound engineer {url, ref}
//	DELETE /api/stageplot/links/{ref}    revoke it
//	GET    /optreden/{token}             public, read-only page: the plot and the input list,
//	                                     never lyrics or member contacts (crewlink.go; the
//	                                     old /podiumplan/{token} redirects there)
//
// None of these is on aanhangRoutes (tiers.go): aanhang gets none of it.

// ---------- draaiboek ----------

func cleanDetails(d *store.GigDetails) (*store.GigDetails, string) {
	if d == nil {
		return nil, ""
	}
	for _, t := range []string{d.LoadIn, d.Soundcheck, d.Doors, d.SetStart, d.Curfew} {
		if t != "" && !startRe.MatchString(t) {
			return nil, "draaiboek times must be HH:MM"
		}
	}
	text := func(s string, max int) string {
		return strings.TrimSpace(strings.Map(func(r rune) rune {
			if (r < 0x20 && r != '\n') || r == 0x7f {
				return -1
			}
			return r
		}, cutRunes(s, max)))
	}
	out := store.GigDetails{LoadIn: d.LoadIn, Soundcheck: d.Soundcheck, Doors: d.Doors, SetStart: d.SetStart, Curfew: d.Curfew,
		Contact: cleanName(d.Contact, 80), Phone: cleanName(d.Phone, 40), Address: text(d.Address, 300), Parking: text(d.Parking, 300),
		Catering: text(d.Catering, 300), Notes: text(d.Notes, 2000)}
	return &out, ""
}

// cutRunes cuts s to at most max runes.
func cutRunes(s string, max int) string {
	r := []rune(s)
	if len(r) > max {
		r = r[:max]
	}
	return string(r)
}

// detailsText: the draaiboek as lines for a calendar description.
func detailsText(d store.GigDetails) string {
	var l []string
	for _, x := range [][2]string{{"Laden", d.LoadIn}, {"Soundcheck", d.Soundcheck}, {"Deuren", d.Doors}, {"Aanvang set", d.SetStart}, {"Einde afgesproken set", d.SetEnd}, {"Einde (uiterlijk)", d.Curfew}} {
		if x[1] != "" {
			l = append(l, x[0]+" "+x[1])
		}
	}
	if d.Address != "" {
		l = append(l, "Adres: "+d.Address)
	}
	if d.Parking != "" {
		l = append(l, "Parkeren: "+d.Parking)
	}
	if d.Contact != "" || d.Phone != "" {
		l = append(l, "Contact: "+strings.TrimSpace(d.Contact+" "+d.Phone))
	}
	return strings.Join(l, "\n")
}

// ---------- files on a song ----------

const maxSongFile = 25 << 20

func fileID(w http.ResponseWriter, r *http.Request) (int64, int64, bool) {
	id, ok := pathID(w, r)
	if !ok {
		return 0, 0, false
	}
	fid, err := strconv.ParseInt(r.PathValue("fid"), 10, 64)
	if err != nil || fid <= 0 {
		writeErr(w, http.StatusNotFound, "not found")
		return 0, 0, false
	}
	return id, fid, true
}

func (s *server) listSongFiles(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	fs, err := s.st.SongFiles(r.Context(), member(r).Workspace.ID, id)
	if err != nil {
		storeErr(w, err) // not this band's song, or gone: 404
		return
	}
	writeJSON(w, http.StatusOK, fs)
}

func (s *server) addSongFile(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	name := cleanName(r.URL.Query().Get("name"), 120)
	if name == "" {
		name = "blad.pdf"
	}
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxSongFile))
	if err != nil {
		writeErr(w, http.StatusRequestEntityTooLarge, "file too large (max 25 MB)")
		return
	}
	mime := store.SongFileMime(name, data)
	if mime == "" {
		writeErr(w, http.StatusBadRequest, "only PDF, Word (.docx) or OpenDocument (.odt) files")
		return
	}
	f, err := s.st.AddSongFile(r.Context(), member(r), id, name, mime, data)
	switch {
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not found")
	case errors.Is(err, store.ErrConflict):
		writeErr(w, http.StatusConflict, fmt.Sprintf("at most %d files per song", store.MaxSongFiles))
	case err != nil:
		serverErr(w, err)
	default:
		writeJSON(w, http.StatusCreated, f)
	}
}

func (s *server) getSongFile(w http.ResponseWriter, r *http.Request) {
	id, fid, ok := fileID(w, r)
	if !ok {
		return
	}
	f, data, err := s.st.SongFileData(r.Context(), member(r).Workspace.ID, id, fid)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	h := w.Header()
	h.Set("Content-Type", f.Mime)
	h.Set("Cache-Control", "private, no-store")
	// The "overtypen" view shows a PDF in a frame of the app itself. A Word or
	// OpenDocument original (M48) is only ever a download.
	h.Set("X-Frame-Options", "SAMEORIGIN")
	disp := "inline"
	if f.Mime == store.MimePDF {
		h.Set("Content-Security-Policy", "frame-ancestors 'self'")
	} else {
		disp = "attachment"
		h.Set("Content-Security-Policy", "sandbox; default-src 'none'; frame-ancestors 'none'")
	}
	h.Set("Content-Disposition", disp+"; filename*=UTF-8''"+strings.ReplaceAll(url.PathEscape(f.Name), "'", "%27"))
	// No Last-Modified: Vervangen keeps the id and the date, so a date would lie.
	h.Set("X-Akkoord-Rev", strconv.FormatInt(f.Rev, 10))
	http.ServeContent(w, r, "", time.Time{}, bytes.NewReader(data))
}

// replaceSongFile: Vervangen, a corrected PDF in the attachment's place (M30).
func (s *server) replaceSongFile(w http.ResponseWriter, r *http.Request) {
	id, fid, ok := fileID(w, r)
	if !ok {
		return
	}
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxSongFile))
	if err != nil {
		writeErr(w, http.StatusRequestEntityTooLarge, "file too large (max 25 MB)")
		return
	}
	if !bytes.HasPrefix(data, []byte("%PDF-")) {
		writeErr(w, http.StatusBadRequest, "only PDF files")
		return
	}
	f, err := s.st.ReplaceSongFile(r.Context(), member(r).Workspace.ID, id, fid, cleanName(r.URL.Query().Get("name"), 120), data)
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, f)
}

// listReadings: the songs this member reads as a PDF (M29), for Podium, the
// set and the offline plan.
func (s *server) listReadings(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	out, err := s.st.SongReadings(r.Context(), m.Workspace.ID, m.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

// putReading: read this song as one of its PDFs ({"file": id}), or as the
// band's sheet again ({"file": 0}). Only this member's view changes.
func (s *server) putReading(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		File int64 `json:"file"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	m := member(r)
	if err := s.st.SetSongReading(r.Context(), m.Workspace.ID, m.ID, id, req.File); err != nil {
		storeErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) deleteSongFile(w http.ResponseWriter, r *http.Request) {
	id, fid, ok := fileID(w, r)
	if !ok {
		return
	}
	if err := s.st.DeleteSongFile(r.Context(), member(r).Workspace.ID, id, fid); err != nil {
		eventErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// ---------- stage plot ----------

// Kinds of positions on the plot, with their Dutch names (the public page).
var plotKinds = map[string]string{
	"persoon": "Muzikant",
	"zang":    "Zang", "gitaar": "Gitaar", "bas": "Bas", "drums": "Drums", "toetsen": "Toetsen", "blazers": "Blazers",
	"mic": "Microfoon", "monitor": "Monitor", "di": "DI", "stroom": "Stroom", "versterker": "Versterker", "overig": "Overig",
}

type plotItem struct {
	M       int64    `json:"m,omitempty"`
	Anchor  int64    `json:"anchor,omitempty"`
	Roles   []string `json:"roles,omitempty"`
	Omitted []string `json:"omitted,omitempty"`
	For     string   `json:"for,omitempty"`
	Out     bool     `json:"out,omitempty"`
	Monitor string   `json:"monitor,omitempty"`
	K       string   `json:"k"`
	L       string   `json:"l,omitempty"`
	X       float64  `json:"x"` // 0..100, % of the width
	Y       float64  `json:"y"` // 0..100, % of the depth (0 = back of the stage)
}

type plotInput struct {
	Who    string     `json:"who,omitempty"`
	Edited bool       `json:"edited,omitempty"`
	Ref    *sourceRef `json:"src_ref,omitempty"`
	Out    bool       `json:"out,omitempty"`
	Ch     int        `json:"ch"`
	Src    string     `json:"src,omitempty"`
	Mic    string     `json:"mic,omitempty"`
	Stand  string     `json:"stand,omitempty"`
	Note   string     `json:"note,omitempty"`
}

type plotBody struct {
	Auto    bool        `json:"auto,omitempty"`
	Removed []sourceRef `json:"removed,omitempty"`
	House   bool        `json:"house,omitempty"`
	Items   []plotItem  `json:"items"`
	Inputs  []plotInput `json:"inputs"`
	Note    string      `json:"note,omitempty"`
	// anon: drawn for a public press kit, people by role only (presskit.go).
	anon bool
}

func (b *plotBody) clean() string {
	if len(b.Items) > 120 || len(b.Inputs) > 128 || len(b.Removed) > 128 {
		return "too many positions or inputs"
	}
	if b.Items == nil {
		b.Items = []plotItem{}
	}
	if b.Inputs == nil {
		b.Inputs = []plotInput{}
	}
	for i := range b.Items {
		it := &b.Items[i]
		if _, ok := plotKinds[it.K]; !ok {
			return "unknown kind " + strconv.Quote(it.K)
		}
		if it.X < 0 || it.X > 100 || it.Y < 0 || it.Y > 100 || it.X != it.X || it.Y != it.Y {
			return "position out of range"
		}
		it.L = cleanName(it.L, 40)
		it.Monitor = cleanName(it.Monitor, 100)
		if it.K == "persoon" {
			if !b.Auto || len(it.Roles) > store.LineupMax || len(it.Omitted) > store.LineupMax {
				return "invalid person"
			}
			if it.Anchor == 0 {
				it.Anchor = it.M
			}
		}

	}
	for i := range b.Inputs {
		in := &b.Inputs[i]
		in.Who = cleanName(in.Who, 40)
		if in.Ref != nil {
			in.Ref.Role = cleanName(in.Ref.Role, 40)
		}

		if in.Ch < 0 || in.Ch > 256 {
			return "bad channel"
		}
		in.Src, in.Mic, in.Stand, in.Note = cleanName(in.Src, 60), cleanName(in.Mic, 60), cleanName(in.Stand, 40), cleanName(in.Note, 120)
	}
	b.Note = strings.TrimSpace(strings.Map(func(r rune) rune {
		if (r < 0x20 && r != '\n') || r == 0x7f {
			return -1
		}
		return r
	}, cutRunes(b.Note, 1000)))
	return ""
}

func (s *server) plotReply(w http.ResponseWriter, r *http.Request, event int64, p store.StagePlot, err error) {
	if errors.Is(err, store.ErrNotFound) {
		http.NotFound(w, r)
		return
	}
	stale := errors.Is(err, store.ErrStale)
	if err != nil && !stale {
		serverErr(w, err)
		return
	}
	ws := member(r).Workspace.ID
	body, fill, err := s.stageBody(r.Context(), ws, event, p)
	if err != nil {
		serverErr(w, err)
		return
	}
	out := map[string]any{"body": body, "fill": fill, "rev": p.Rev, "band_rev": p.BandRev, "own": p.Own, "day": p.Day, "by": p.By, "updated_at": p.UpdatedAt}
	if event == 0 {
		links, err := s.st.PlotLinks(r.Context(), ws)
		if err != nil {
			serverErr(w, err)
			return
		}
		out["links"] = links
	}
	if stale {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "stale", "current": out})
		return
	}
	writeJSON(w, http.StatusOK, out)
}

func plotEvent(w http.ResponseWriter, r *http.Request) (int64, bool) {
	q := r.URL.Query()
	if !q.Has("event") {
		return 0, true
	}
	id, err := strconv.ParseInt(q.Get("event"), 10, 64)
	if err != nil || id <= 0 {
		writeErr(w, 400, "bad event")
		return 0, false
	}
	return id, true
}

func (s *server) getStagePlot(w http.ResponseWriter, r *http.Request) {
	event, ok := plotEvent(w, r)
	if !ok {
		return
	}
	p, err := s.st.GigPlot(r.Context(), member(r).Workspace.ID, event)
	s.plotReply(w, r, event, p, err)
}

func (s *server) putStagePlot(w http.ResponseWriter, r *http.Request) {
	event, ok := plotEvent(w, r)
	if !ok {
		return
	}
	var req struct {
		Body    plotBody `json:"body"`
		Rev     int64    `json:"rev"`
		BandRev int64    `json:"band_rev"`
		Reset   bool     `json:"reset"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if msg := req.Body.clean(); msg != "" || req.Rev < 0 || (req.Reset && event == 0) {
		writeErr(w, http.StatusBadRequest, msg+" (or bad rev)")
		return
	}
	body, _ := json.Marshal(req.Body)
	p, err := s.st.SaveGigPlot(r.Context(), member(r), event, req.Rev, req.BandRev, body, req.Reset)
	s.plotReply(w, r, event, p, err)
}

func (s *server) createPlotLink(w http.ResponseWriter, r *http.Request) {
	tok, ref, err := s.st.NewPlotLink(r.Context(), member(r))
	if err != nil {
		serverErr(w, err)
		return
	}
	scheme := "http"
	if secure(r) {
		scheme = "https"
	}
	path := "/optreden/" + tok // one gig link (crewlink.go); /podiumplan/ redirects there
	writeJSON(w, http.StatusCreated, map[string]string{"ref": ref, "path": path, "url": scheme + "://" + r.Host + path})
}

func (s *server) revokePlotLink(w http.ResponseWriter, r *http.Request) {
	if err := s.st.RevokePlotLink(r.Context(), member(r).Workspace.ID, r.PathValue("ref")); err != nil {
		eventErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// plotCSS styles the public plot (the Podiumplan and the event brief).
const plotCSS = `body{font:15px/1.4 Inter,system-ui,sans-serif;color:#141210;background:#fff;margin:0 auto;max-width:960px;padding:16px}
h1{font:800 24px Archivo,Inter,system-ui,sans-serif;margin:0 0 4px}.sub{color:#6b645c;margin:0 0 14px}
.stage{position:relative;aspect-ratio:5/3;border:2px solid #141210;border-radius:6px;background:repeating-linear-gradient(0deg,#0000 0 19px,#0000000d 19px 20px),repeating-linear-gradient(90deg,#0000 0 19px,#0000000d 19px 20px)}
.front{text-align:center;font-weight:700;letter-spacing:.2em;color:#6b645c;margin:4px 0 18px;font-size:12px}
.it{position:absolute;transform:translate(-50%,-50%);border:1.5px solid #141210;border-radius:8px;background:#fff;padding:2px 6px;font-size:12px;text-align:center;white-space:nowrap}
.it b{display:block;font-size:10px;text-transform:uppercase;color:#6b645c;letter-spacing:.05em}
table{border-collapse:collapse;width:100%;margin-top:6px}th,td{border:1px solid #d8d2ca;padding:4px 8px;text-align:left}th{background:#f6f3ef}
.note{white-space:pre-wrap;border-left:3px solid #e2462c;padding-left:10px}.foot{color:#6b645c;font-size:12px;margin-top:18px}
.it.k-persoon{min-height:44px;display:grid;align-content:center;max-width:28%;white-space:normal;overflow-wrap:anywhere;box-sizing:border-box;line-height:1.15}
.it.k-persoon b{font-size:13px;color:inherit;text-transform:none}.out,del{color:#70685e;text-decoration:line-through}
.plotPeople{list-style:none;padding:0}.plotPeople li{padding:.35rem 0;border-bottom:1px solid #ddd}
@media screen and (max-width:680px){
.stage{aspect-ratio:4/3}.it.k-persoon{font-size:10px;padding:2px;max-height:22%;overflow:hidden}
.it.k-persoon b{font-size:12px}.it.k-persoon .parts{display:none}
.channels,.channels tbody{display:block}.channels thead{position:absolute;clip-path:inset(100%);height:1px;width:1px;overflow:hidden}
.channels tr{display:grid;grid-template-columns:2.2em minmax(0,1.3fr) minmax(0,1fr);margin:8px 0;border:1px solid #bdb8b1;border-radius:8px;padding:6px;break-inside:avoid}
.channels td{border:0;overflow-wrap:anywhere;padding:2px}.channels td:first-child{grid-row:span 3;font-weight:bold;font-size:18px}
.channels td:nth-child(2),.channels td:nth-child(3){font-weight:bold}.channels td:last-child{grid-column:2/-1}
}
@media print{body{padding:0}.foot{display:none}}
`

func plotPage(t pubText, r *http.Request, band string, b plotBody, updated int64) string {
	e := html.EscapeString
	var sb strings.Builder
	sb.WriteString(`<!doctype html><html lang="` + t.Lang + `"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer">`)
	sb.WriteString(`<title>` + e(t.T("pub.g.plot")) + ` · ` + e(band) + `</title><style>` + plotCSS + langCSS + `</style></head><body>`)
	sb.WriteString(`<h1>` + e(t.T("pub.g.plot")) + ` · ` + e(band) + `</h1><p class="sub">` + e(t.T("pub.g.readOnlyPrint")))
	if updated > 0 {
		sb.WriteString(` · ` + e(t.T("pub.g.updated", "date", t.Date(time.Unix(updated, 0).Format(time.DateOnly)))))
	}
	sb.WriteString(`</p>`)
	sb.WriteString(plotSection(t, b))
	sb.WriteString(`<p class="foot">` + e(t.T("pub.g.footPlot")) + `</p>`)
	if r != nil {
		sb.WriteString(langSwitchHTML(t, r))
	}
	sb.WriteString(`</body></html>`)
	return sb.String()
}

// plotSection: the grid, the input list and the note of a stage plot, built
// from the plot body only.
func plotSection(t pubText, b plotBody) string {
	e := html.EscapeString
	var sb strings.Builder
	var stage, people strings.Builder
	stage.WriteString(`<div class="stage" role="img" aria-label="` + e(t.T("pub.g.stageLabel")) + `">`)
	for _, it := range b.Items {
		if plotKinds[it.K] == "" {
			continue
		}
		name := t.T("pub.plot." + it.K)
		label := e(name)
		class := "it k-" + e(it.K)
		if it.K == "persoon" {
			var channels []string
			for _, in := range b.Inputs {
				if !in.Out && in.Ch > 0 && in.Ref != nil && in.Ref.M == it.Anchor && slices.Contains(it.Roles, in.Ref.Role) {
					channels = append(channels, strconv.Itoa(in.Ch))
				}
			}
			label = `<b>` + e(it.L) + `</b> <span class="parts">` + e(strings.Join(it.Roles, " · ")) + `</span>`
			if b.anon {
				label = `<b>` + e(it.L) + `</b>`
			}
			if len(channels) > 0 {
				label += ` <span>` + strings.Join(channels, ", ") + `</span>`
			}
			if it.Out {
				class += " out"
			}
			people.WriteString(`<li>`)
			if it.Out {
				people.WriteString(`<del>` + label + `</del> · ` + e(t.T("pub.g.notTonight")))
			} else {
				people.WriteString(label)
			}
			if it.For != "" {
				people.WriteString(" · " + e(t.T("pub.g.forName", "name", it.For)))
			}
			if len(it.Omitted) > 0 {
				people.WriteString(` · <del>` + e(strings.Join(it.Omitted, " · ")) + `</del> ` + e(t.T("pub.g.notTonight")))
			}
			if it.Monitor != "" {
				people.WriteString(" · " + e(t.T("pub.g.monitor", "name", it.Monitor)))
			}
			people.WriteString(`</li>`)
		} else if it.L != "" {
			label = `<b>` + e(name) + `</b>` + e(it.L)
		}
		stage.WriteString(fmt.Sprintf(`<div class="%s" style="left:%.2f%%;top:%.2f%%">%s</div>`, class, it.X, it.Y, label))
	}
	stage.WriteString(`</div><div class="front">` + e(t.T("pub.g.audience")) + `</div>`)
	if people.Len() > 0 {
		sb.WriteString(`<h2>` + e(t.T("pub.g.perPerson")) + `</h2><ul class="plotPeople">` + people.String() + `</ul>`)
	}
	sb.WriteString(stage.String())
	if b.House {
		sb.WriteString(`<p>` + e(t.T("pub.g.houseDrums")) + `</p>`)
	}
	if len(b.Inputs) > 0 {
		sb.WriteString(`<h2>` + e(t.T("pub.g.inputs")) + `</h2><table class="channels"><thead><tr><th>` + e(t.T("pub.g.channel")) + `</th><th>` + e(t.T("pub.g.source")) + `</th><th>` + e(t.T("pub.g.who")) + `</th><th>` + e(t.T("pub.g.mic")) + `</th><th>` + e(t.T("pub.g.stand")) + `</th><th>` + e(t.T("pub.g.remark")) + `</th></tr></thead><tbody>`)
		for _, in := range b.Inputs {
			class, ch := "", ""
			if in.Ch > 0 {
				ch = strconv.Itoa(in.Ch)
			}
			if in.Out {
				class = "out"
			}
			sb.WriteString(`<tr class="` + class + `"><td>` + ch + `</td><td>` + e(in.Src) + `</td><td>` + e(in.Who) + `</td><td>` + e(in.Mic) + `</td><td>` + e(in.Stand) + `</td><td>` + e(in.Note) + `</td></tr>`)
		}
		sb.WriteString(`</tbody></table>`)
	}
	if b.Note != "" {
		sb.WriteString(`<h2>` + e(t.T("pub.g.forTech")) + `</h2><p class="note">` + e(b.Note) + `</p>`)
	}
	return sb.String()
}

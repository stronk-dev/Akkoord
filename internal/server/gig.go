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
//	GET    /podiumplan/{token}           public, read-only page: the plot and the input list,
//	                                     never lyrics or member contacts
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
		serverErr(w, err)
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
	if !bytes.HasPrefix(data, []byte("%PDF-")) {
		writeErr(w, http.StatusBadRequest, "only PDF files")
		return
	}
	f, err := s.st.AddSongFile(r.Context(), member(r), id, name, "application/pdf", data)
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
	// The "overtypen" view shows it in a frame of the app itself.
	h.Set("X-Frame-Options", "SAMEORIGIN")
	h.Set("Content-Security-Policy", "frame-ancestors 'self'")
	h.Set("Content-Disposition", "inline; filename*=UTF-8''"+strings.ReplaceAll(url.PathEscape(f.Name), "'", "%27"))
	http.ServeContent(w, r, "", time.Unix(f.CreatedAt, 0), bytes.NewReader(data))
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
	"zang": "Zang", "gitaar": "Gitaar", "bas": "Bas", "drums": "Drums", "toetsen": "Toetsen", "blazers": "Blazers",
	"mic": "Microfoon", "monitor": "Monitor", "di": "DI", "stroom": "Stroom", "versterker": "Versterker", "overig": "Overig",
}

type plotItem struct {
	K string  `json:"k"`
	L string  `json:"l,omitempty"`
	X float64 `json:"x"` // 0..100, % of the width
	Y float64 `json:"y"` // 0..100, % of the depth (0 = back of the stage)
}

type plotInput struct {
	Ch    int    `json:"ch"`
	Src   string `json:"src,omitempty"`
	Mic   string `json:"mic,omitempty"`
	Stand string `json:"stand,omitempty"`
	Note  string `json:"note,omitempty"`
}

type plotBody struct {
	Items  []plotItem  `json:"items"`
	Inputs []plotInput `json:"inputs"`
	Note   string      `json:"note,omitempty"`
}

func (b *plotBody) clean() string {
	if len(b.Items) > 120 || len(b.Inputs) > 96 {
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
	}
	for i := range b.Inputs {
		in := &b.Inputs[i]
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

func (s *server) plotOut(r *http.Request, p store.StagePlot) map[string]any {
	links, _ := s.st.PlotLinks(r.Context(), member(r).Workspace.ID)
	return map[string]any{"body": p.Body, "rev": p.Rev, "by": p.By, "updated_at": p.UpdatedAt, "links": links}
}

func (s *server) getStagePlot(w http.ResponseWriter, r *http.Request) {
	p, err := s.st.StagePlot(r.Context(), member(r).Workspace.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, s.plotOut(r, p))
}

func (s *server) putStagePlot(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Body plotBody `json:"body"`
		Rev  int64    `json:"rev"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if msg := req.Body.clean(); msg != "" || req.Rev < 0 {
		writeErr(w, http.StatusBadRequest, msg+" (or bad rev)")
		return
	}
	body, _ := json.Marshal(req.Body)
	p, err := s.st.SaveStagePlot(r.Context(), member(r), req.Rev, body)
	switch {
	case errors.Is(err, store.ErrStale):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "stale", "current": s.plotOut(r, p)})
	case err != nil:
		serverErr(w, err)
	default:
		writeJSON(w, http.StatusOK, s.plotOut(r, p))
	}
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
	path := "/podiumplan/" + tok
	writeJSON(w, http.StatusCreated, map[string]string{"ref": ref, "path": path, "url": scheme + "://" + r.Host + path})
}

func (s *server) revokePlotLink(w http.ResponseWriter, r *http.Request) {
	if err := s.st.RevokePlotLink(r.Context(), member(r).Workspace.ID, r.PathValue("ref")); err != nil {
		eventErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// publicPlot serves the stage plot of a link as a self-contained page: the
// grid, the input list and the note. Built from the plot only, so lyrics and
// member contacts cannot be in it.
func (s *server) publicPlot(w http.ResponseWriter, r *http.Request) {
	tok := r.PathValue("token")
	h := w.Header()
	h.Set("Cache-Control", "no-store")
	h.Set("X-Robots-Tag", "noindex")
	h.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'")
	if tok == "" || len(tok) > 64 {
		http.NotFound(w, r)
		return
	}
	ws, p, err := s.st.PlotByToken(r.Context(), tok)
	if errors.Is(err, store.ErrNotFound) {
		h.Set("Content-Type", "text/html; charset=utf-8")
		w.WriteHeader(http.StatusNotFound)
		io.WriteString(w, `<!doctype html><html lang="nl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Podiumplan</title><body style="font:16px system-ui;margin:2em"><h1>Deze link werkt niet meer</h1><p>De band heeft dit podiumplan niet meer gedeeld. Vraag ze om een nieuwe link.</p></body></html>`)
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	var b plotBody
	json.Unmarshal(p.Body, &b)
	h.Set("Content-Type", "text/html; charset=utf-8")
	io.WriteString(w, plotPage(ws.Name, b, p.UpdatedAt))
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
@media print{body{padding:0}.foot{display:none}}
`

func plotPage(band string, b plotBody, updated int64) string {
	e := html.EscapeString
	var sb strings.Builder
	sb.WriteString(`<!doctype html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer">`)
	sb.WriteString(`<title>Podiumplan · ` + e(band) + `</title><style>` + plotCSS + `</style></head><body>`)
	sb.WriteString(`<h1>Podiumplan · ` + e(band) + `</h1><p class="sub">Alleen lezen · afdrukken met Ctrl/Cmd+P`)
	if updated > 0 {
		sb.WriteString(` · bijgewerkt ` + time.Unix(updated, 0).Format("02-01-2006"))
	}
	sb.WriteString(`</p>`)
	sb.WriteString(plotSection(b))
	sb.WriteString(`<p class="foot">Gedeeld met Akkoord. De band kan deze link intrekken.</p></body></html>`)
	return sb.String()
}

// plotSection: the grid, the input list and the note of a stage plot, built
// from the plot body only.
func plotSection(b plotBody) string {
	e := html.EscapeString
	var sb strings.Builder
	sb.WriteString(`<div class="stage" role="img" aria-label="Podium, publiek onderaan">`)
	for _, it := range b.Items {
		name := plotKinds[it.K]
		if name == "" {
			continue
		}
		label := e(name)
		if it.L != "" {
			label = `<b>` + e(name) + `</b>` + e(it.L)
		}
		sb.WriteString(fmt.Sprintf(`<div class="it k-%s" style="left:%.2f%%;top:%.2f%%">%s</div>`, e(it.K), it.X, it.Y, label))
	}
	sb.WriteString(`</div><div class="front">PUBLIEK</div>`)
	if len(b.Inputs) > 0 {
		sb.WriteString(`<h2>Inputlijst</h2><table><thead><tr><th>Kanaal</th><th>Bron</th><th>Mic / DI</th><th>Statief</th><th>Opmerking</th></tr></thead><tbody>`)
		for _, in := range b.Inputs {
			ch := ""
			if in.Ch > 0 {
				ch = strconv.Itoa(in.Ch)
			}
			sb.WriteString(`<tr><td>` + ch + `</td><td>` + e(in.Src) + `</td><td>` + e(in.Mic) + `</td><td>` + e(in.Stand) + `</td><td>` + e(in.Note) + `</td></tr>`)
		}
		sb.WriteString(`</tbody></table>`)
	}
	if b.Note != "" {
		sb.WriteString(`<h2>Voor de techniek</h2><p class="note">` + e(b.Note) + `</p>`)
	}
	return sb.String()
}

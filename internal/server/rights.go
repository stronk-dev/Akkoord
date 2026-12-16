package server

import (
	"bytes"
	"encoding/csv"
	"errors"
	"math"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/stronk-dev/akkoord/internal/invite"
	"github.com/stronk-dev/akkoord/internal/store"
)

// Band tools (DESIGN §9c): credits and splits per song with their
// acceptance, the registration checklist (Buma work, Sena/ISRC per take),
// a CSV of all credits, and the Buma setlist of a played gig as XLSX or CSV.
// Lid and invaller only: none of these routes is on aanhangRoutes, so the
// tier gate refuses them to aanhang (default deny). Nothing here is public.
//
//	GET  /api/rights                          every song's credits and checklist, due Buma setlists, what waits for me
//	GET  /api/rights/credits.csv              all credits
//	GET  /api/songs/{id}/credits              one song
//	POST /api/songs/{id}/credits {lines, note}  a new proposal (shares in percent)
//	POST /api/songs/{id}/credits/{set}/accept   a named member agrees
//	PUT  /api/songs/{id}/rights {own, buma_work, buma_at}
//	PUT  /api/songs/{id}/rights/takes/{rec} {isrc, sena_at}
//	GET  /api/played/{id}/buma[?format=xlsx|csv]
//	PUT  /api/played/{id}/buma {state: ingediend | niet_nodig | ""}

func (s *server) rightsRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/rights", s.auth(s.listRights))
	mux.Handle("GET /api/rights/credits.csv", s.auth(s.creditsCSV))
	mux.Handle("GET /api/songs/{id}/credits", s.auth(s.getCredits))
	mux.Handle("POST /api/songs/{id}/credits", s.auth(s.proposeCredits))
	mux.Handle("POST /api/songs/{id}/credits/{set}/accept", s.auth(s.acceptCredits))
	mux.Handle("PUT /api/songs/{id}/rights", s.auth(s.putSongRights))
	mux.Handle("PUT /api/songs/{id}/rights/takes/{rec}", s.auth(s.putTakeRights))
	mux.Handle("GET /api/played/{id}/buma", s.auth(s.bumaSetlist))
	mux.Handle("PUT /api/played/{id}/buma", s.auth(s.putBuma))
}

func rightsErr(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not found")
	case errors.Is(err, store.ErrCreditSum), errors.Is(err, store.ErrCreditLine):
		writeErr(w, http.StatusBadRequest, err.Error())
	case errors.Is(err, store.ErrNotNamed):
		writeErr(w, http.StatusForbidden, err.Error())
	case errors.Is(err, store.ErrNotOpen):
		writeErr(w, http.StatusConflict, err.Error())
	default:
		serverErr(w, err)
	}
}

func (s *server) listRights(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	songs, err := s.st.BandRights(r.Context(), m.Workspace.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	gigs, err := s.st.BumaOpenGigs(r.Context(), m.Workspace.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	mine, err := s.st.PendingCredits(r.Context(), m.Workspace.ID, m.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"songs": songs, "buma": gigs, "pending": mine})
}

func (s *server) getCredits(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	sr, err := s.st.RightsOf(r.Context(), member(r).Workspace.ID, id)
	if err != nil {
		rightsErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, sr)
}

type creditLineReq struct {
	Role   string  `json:"role"`
	Member int64   `json:"member"`
	Name   string  `json:"name"`
	Share  float64 `json:"share"` // percent, at most two decimals
}

func (s *server) proposeCredits(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Lines []creditLineReq `json:"lines"`
		Note  string          `json:"note"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if utf8.RuneCountInString(req.Note) > 500 {
		writeErr(w, http.StatusBadRequest, "note too long")
		return
	}
	lines := make([]store.CreditLine, 0, len(req.Lines))
	for _, l := range req.Lines {
		if l.Member < 0 || math.IsNaN(l.Share) || l.Share <= 0 || l.Share > 100 {
			writeErr(w, http.StatusBadRequest, store.ErrCreditLine.Error())
			return
		}
		bp := math.Round(l.Share * 100)
		if math.Abs(bp-l.Share*100) > 1e-6 {
			writeErr(w, http.StatusBadRequest, "shares have at most two decimals")
			return
		}
		name := ""
		if l.Member == 0 {
			name = cleanName(l.Name, 80)
		}
		lines = append(lines, store.CreditLine{Role: l.Role, Member: l.Member, Name: name, Share: int(bp)})
	}
	set, err := s.st.ProposeCredits(r.Context(), member(r), id, lines, cleanNote(req.Note))
	if err != nil {
		rightsErr(w, err)
		return
	}
	s.pingNotices(r, set.Pending) // the members it waits for: their bell
	writeJSON(w, http.StatusCreated, set)
}

func (s *server) acceptCredits(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	set, err := strconv.ParseInt(r.PathValue("set"), 10, 64)
	if err != nil || set <= 0 {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	c, err := s.st.AcceptCredits(r.Context(), member(r), id, set)
	if errors.Is(err, store.ErrNotOpen) || errors.Is(err, store.ErrNotNamed) {
		code := http.StatusConflict
		if errors.Is(err, store.ErrNotNamed) {
			code = http.StatusForbidden
		}
		writeJSON(w, code, map[string]any{"error": err.Error(), "current": c})
		return
	}
	if err != nil {
		rightsErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, c)
}

var reWork = regexp.MustCompile(`^[A-Za-z0-9 .\-/]{0,40}$`)

func (s *server) putSongRights(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Own      *bool  `json:"own"`
		BumaWork string `json:"buma_work"`
		BumaAt   string `json:"buma_at"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	req.BumaWork = strings.TrimSpace(req.BumaWork)
	if !reWork.MatchString(req.BumaWork) || (req.BumaAt != "" && !validDay(req.BumaAt)) {
		writeErr(w, http.StatusBadRequest, "bad work number or date")
		return
	}
	if err := s.st.SetSongRights(r.Context(), member(r), id, req.Own, req.BumaWork, req.BumaAt); err != nil {
		rightsErr(w, err)
		return
	}
	sr, err := s.st.RightsOf(r.Context(), member(r).Workspace.ID, id)
	if err != nil {
		rightsErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, sr)
}

// An ISRC: CC-XXX-YY-NNNNN (12 characters; dashes and spaces allowed).
var reISRC = regexp.MustCompile(`^[A-Z]{2}[A-Z0-9]{3}[0-9]{7}$`)

// CleanISRC normalises an ISRC (upper case, no dashes or spaces); ok false
// when it is not one. Empty is fine (no ISRC yet).
func CleanISRC(s string) (string, bool) {
	s = strings.ToUpper(strings.NewReplacer("-", "", " ", "").Replace(strings.TrimSpace(s)))
	return s, s == "" || reISRC.MatchString(s)
}

func (s *server) putTakeRights(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	rec, err := strconv.ParseInt(r.PathValue("rec"), 10, 64)
	if err != nil || rec <= 0 {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	var req struct {
		ISRC   string `json:"isrc"`
		SenaAt string `json:"sena_at"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	isrc, ok := CleanISRC(req.ISRC)
	if !ok || (req.SenaAt != "" && !validDay(req.SenaAt)) {
		writeErr(w, http.StatusBadRequest, "bad ISRC or date")
		return
	}
	if err := s.st.SetTakeRights(r.Context(), member(r), id, rec, isrc, req.SenaAt); err != nil {
		rightsErr(w, err)
		return
	}
	sr, err := s.st.RightsOf(r.Context(), member(r).Workspace.ID, id)
	if err != nil {
		rightsErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, sr)
}

func (s *server) putBuma(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		State string `json:"state"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.State != "" && req.State != "ingediend" && req.State != "niet_nodig" {
		writeErr(w, http.StatusBadRequest, "state must be ingediend, niet_nodig or empty")
		return
	}
	m := member(r)
	if err := s.st.SetBumaState(r.Context(), m, id, req.State); err != nil {
		rightsErr(w, err)
		return
	}
	b, err := s.st.BumaSetlist(r.Context(), m, id)
	if err != nil {
		rightsErr(w, err)
		return
	}
	// The other lids' reminder goes (or comes back).
	s.hub.publish(m.Workspace.ID, liveEvent{Type: "changed", Topic: "notices", Client: clientID(r)})
	writeJSON(w, http.StatusOK, b)
}

// ---------- files ----------

// nlDay: 2026-12-12 → 12-12-2026.
func nlDay(d string) string {
	if len(d) != 10 {
		return d
	}
	return d[8:10] + "-" + d[5:7] + "-" + d[0:4]
}

// clock: 245 → "4:05"; 0 → "".
func clock(sec int) string {
	if sec <= 0 {
		return ""
	}
	if sec >= 3600 {
		return strconv.Itoa(sec/3600) + ":" + pad2(sec/60%60) + ":" + pad2(sec%60)
	}
	return strconv.Itoa(sec/60) + ":" + pad2(sec%60)
}

func pad2(n int) string {
	if n < 10 {
		return "0" + strconv.Itoa(n)
	}
	return strconv.Itoa(n)
}

var ownNL = map[string]string{"eigen": "Eigen werk", "cover": "Cover", "": "Onbekend"}

// bumaColumns: the detail columns (CSV, and the third sheet of the XLSX).
var bumaColumns = []string{"Datum", "Locatie", "Plaats", "Uitvoerend artiest", "Nr", "Titel", "Componist(en)", "Tekstdichter(s)", "Arrangeur(s)",
	"Rechthebbenden", "Duur", "Duur (s)", "Eigen werk / cover", "Origineel van", "Credits"}

func bumaDetail(b store.BumaSheet, i int, r store.BumaRow) []string {
	state := map[string]string{"akkoord": "akkoord", "voorstel": "voorstel", "": "geen"}[r.CreditState]
	if r.Song == 0 {
		state = "los nummer"
	}
	dur := ""
	if r.Duration > 0 {
		dur = strconv.Itoa(r.Duration)
	}
	return []string{nlDay(b.Day), b.Venue, b.City, b.Band, strconv.Itoa(i + 1), r.Title, r.Composers, r.Lyricists, r.Arrangers,
		r.Rightholders(), clock(r.Duration), dur, ownNL[r.Own], r.Original, state}
}

// fileName: a safe ASCII download name.
func fileName(parts ...string) string {
	var out []string
	for _, p := range parts {
		if v := invite.Slug(p); v != "" {
			out = append(out, v)
		}
	}
	return strings.Join(out, "-")
}

func writeCSV(w http.ResponseWriter, name string, rows [][]string) {
	var buf bytes.Buffer
	buf.WriteString("\xef\xbb\xbf") // Excel reads UTF-8 with a BOM
	c := csv.NewWriter(&buf)
	c.Comma = ';' // Dutch Excel
	c.WriteAll(rows)
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="`+name+`.csv"`)
	w.Write(buf.Bytes())
}

func (s *server) bumaSetlist(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	b, err := s.st.BumaSetlist(r.Context(), member(r), id)
	if err != nil {
		rightsErr(w, err)
		return
	}
	name := fileName("buma-setlijst", b.Day, b.Venue)
	switch r.URL.Query().Get("format") {
	case "":
		writeJSON(w, http.StatusOK, b)
	case "csv":
		rows := [][]string{bumaColumns}
		for i, x := range b.Rows {
			rows = append(rows, bumaDetail(b, i, x))
		}
		writeCSV(w, name, rows)
	case "xlsx":
		var buf bytes.Buffer
		if err := writeXLSX(&buf, bumaSheets(b)); err != nil {
			serverErr(w, err)
			return
		}
		w.Header().Set("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
		w.Header().Set("Content-Disposition", `attachment; filename="`+name+`.xlsx"`)
		w.Write(buf.Bytes())
	default:
		writeErr(w, http.StatusBadRequest, "format must be xlsx or csv")
	}
}

// bumaSheets lays the setlist out like Buma's own form
// (Buma-opgave-live-uitvoeringen.xlsx: "Speellijst Nederland" with one line
// per performance pointing at a repertoire tab, "Repertoire A" with Titel
// and Rechthebbenden), plus a sheet with every detail.
func bumaSheets(b store.BumaSheet) []xsheet {
	perf := xsheet{Name: "Speellijst Nederland", Widths: []float64{12, 24, 22, 18, 18, 14, 18, 24, 30}, Rows: [][]xcell{
		xrow(xb("Buma rapportage live-uitvoeringen Nederland")),
		nil,
		xrow(xb("Naam uitvoerend artiest"), xs(b.Band)),
		xrow(xb("Buma / Stemra relatienummer"), xs("")),
		xrow(xb("Aantal optredens"), xn(1)),
		nil,
		xrow(xb("Datum"), xb("Naam festival"), xb("Locatie"), xb("Plaats"), xb("Ontvangen uitkoopsom / gage (ex BTW)"), xb("Repertoire A - B - C - D"),
			xb("Contractant"), xb("E-mailadres contractant"), xb("Extra info (optie)")),
		xrow(xs(nlDay(b.Day)), xs(""), xs(b.Venue), xs(b.City), xs(""), xs("A"), xs(""), xs(""), xs("Uit Akkoord (Gespeeld)")),
	}}
	rep := xsheet{Name: "Repertoire A", Widths: []float64{40, 60}, Rows: [][]xcell{
		xrow(xb("Setlist code:"), xs("A")),
		xrow(xb("Naam uitvoerend artiest"), xs(b.Band)),
		xrow(xb("Titel"), xb("Rechthebbenden")),
	}}
	det := xsheet{Name: "Details", Widths: []float64{11, 20, 14, 18, 4, 30, 24, 24, 24, 40, 7, 8, 14, 20, 10}}
	head := make([]xcell, len(bumaColumns))
	for i, c := range bumaColumns {
		head[i] = xb(c)
	}
	det.Rows = append(det.Rows, head)
	for i, x := range b.Rows {
		rep.Rows = append(rep.Rows, xrow(xs(x.Title), xs(x.Rightholders())))
		cells := []xcell{}
		for k, v := range bumaDetail(b, i, x) {
			if (k == 4 || k == 11) && v != "" { // Nr and Duur (s) as numbers
				n, _ := strconv.ParseFloat(v, 64)
				cells = append(cells, xn(n))
			} else {
				cells = append(cells, xs(v))
			}
		}
		det.Rows = append(det.Rows, cells)
	}
	return []xsheet{perf, rep, det}
}

// creditColumns: the credits export.
var creditColumns = []string{"Titel", "Artiest", "Eigen werk / cover", "Status", "Rol", "Naam", "Lid van de band", "Aandeel (%)",
	"Buma werknummer", "Buma geregistreerd", "Voorgesteld door", "Gekopieerd uit"}

var roleNL = map[string]string{"componist": "Muziek", "tekst": "Tekst", "arrangement": "Arrangement"}

// pct: 5000 → "50", 3333 → "33,33" (Dutch decimals, as the separator is ';').
func pct(bp int) string {
	s := strconv.FormatFloat(float64(bp)/100, 'f', -1, 64)
	return strings.Replace(s, ".", ",", 1)
}

func creditRows(songs []store.SongRights) [][]string {
	rows := [][]string{creditColumns}
	for _, sr := range songs {
		own := ownNL["cover"]
		if sr.IsOwn {
			own = ownNL["eigen"]
		}
		base := []string{sr.Title, sr.Artist, own}
		tail := []string{sr.BumaWork, nlDay(sr.BumaAt)}
		var sets []*store.CreditSet
		if sr.Current != nil {
			sets = append(sets, sr.Current)
		}
		if sr.Proposal != nil {
			sets = append(sets, sr.Proposal)
		}
		if len(sets) == 0 {
			rows = append(rows, append(append(append([]string{}, base...), "geen credits", "", "", "", ""), append(tail, "", "")...))
			continue
		}
		for _, c := range sets {
			for _, l := range c.Lines {
				lid := "nee"
				if l.Member != 0 {
					lid = "ja"
				}
				row := append(append([]string{}, base...), c.State, roleNL[l.Role], l.Name, lid, pct(l.Share))
				rows = append(rows, append(append(row, tail...), c.ProposedBy, c.Origin))
			}
		}
	}
	return rows
}

func (s *server) creditsCSV(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	songs, err := s.st.BandRights(r.Context(), m.Workspace.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeCSV(w, fileName("credits", m.Workspace.Name), creditRows(songs))
}

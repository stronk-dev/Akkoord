package server

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"

	"github.com/stronk-dev/akkoord/internal/instruments"
	"github.com/stronk-dev/akkoord/internal/store"
)

// Grip mirrors the app's chord object: name, base fret, frets, fingers, and
// the instrument it is for (web/src/music/instrument.ts; empty = 6-string guitar).
type Grip struct {
	N string `json:"n"`
	B int    `json:"b"`
	F []int  `json:"f"`
	G []int  `json:"g"`
	S string `json:"s,omitempty"` // section name: grip applies only there (song sheets)
	I string `json:"i,omitempty"` // instrument id; absent for guitar (all grips before instruments existed)
}

// instrumentStrings: string count per grip instrument id, from the one list
// (internal/instruments; "" is the 6-string guitar).
var instrumentStrings = instruments.GripStrings()

// fit pads (with zeros, as a fixed-size JSON array used to) or truncates to n entries.
func fit(a []int, n int) []int {
	out := make([]int, n)
	copy(out, a)
	return out
}

type sheetBody struct {
	Chords []Grip `json:"chords"`
}

type sheetReq struct {
	Name   string `json:"name"`
	Chords []Grip `json:"chords"`
	Rev    int64  `json:"rev,omitempty"`
	// Personal: on create, a collectie only the member sees; on save, false
	// moves the member's own personal collectie to the band ("Deel met de band").
	Personal *bool `json:"personal,omitempty"`
	// Source: where a snapshot came from ("Bewaar als collectie"), create only.
	Source *struct {
		Kind string `json:"kind"`
		ID   int64  `json:"id"`
	} `json:"source,omitempty"`
}

// validate applies the same limits as the app's clean().
func (q *sheetReq) validate() (name string, body []byte, msg string) {
	name = cleanName(q.Name, 60)
	if len(q.Chords) > 200 {
		return "", nil, "too many chords (max 200)"
	}
	chords := make([]Grip, len(q.Chords))
	for i, c := range q.Chords {
		c.N = cleanName(c.N, 30)
		c.S = cleanName(c.S, 60)
		if c.I == "guitar" {
			c.I = ""
		}
		n, ok := instrumentStrings[c.I]
		if !ok {
			return "", nil, "chord " + strconv.Itoa(i) + ": unknown instrument"
		}
		c.F, c.G = fit(c.F, n), fit(c.G, n)
		if c.B < 1 || c.B > 24 {
			return "", nil, "chord " + strconv.Itoa(i) + ": base fret out of range"
		}
		for s := range n {
			if c.F[s] < -1 || c.F[s] > 24 || c.G[s] < 0 || c.G[s] > 5 {
				return "", nil, "chord " + strconv.Itoa(i) + ": fret or finger out of range"
			}
		}
		chords[i] = c
	}
	body, _ = json.Marshal(sheetBody{Chords: chords})
	return name, body, ""
}

// sheetOut flattens the stored body for the client.
func sheetOut(sh store.Sheet) map[string]any {
	var b sheetBody
	json.Unmarshal(sh.Body, &b)
	if b.Chords == nil {
		b.Chords = []Grip{}
	}
	out := map[string]any{"id": sh.ID, "name": sh.Name, "rev": sh.Rev, "chords": b.Chords, "updated_at": sh.UpdatedAt, "personal": sh.Owner != 0}
	if sh.SongRev != 0 { // a song's grips: the "grips" revision it made, on top of song_base
		out["song_base"], out["song_rev"] = sh.SongBase, sh.SongRev
	}
	return out
}

func pathID(w http.ResponseWriter, r *http.Request) (int64, bool) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeErr(w, http.StatusNotFound, "not found")
		return 0, false
	}
	return id, true
}

func (s *server) listSheets(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	shs, err := s.st.Sheets(r.Context(), m.Workspace.ID, m.Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	out := make([]map[string]any, len(shs))
	for i, sh := range shs {
		out[i] = sheetOut(sh)
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *server) getSheet(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	m := member(r)
	sh, err := s.st.SheetFor(r.Context(), m.Workspace.ID, m.Account, id)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, sheetOut(sh))
}

func (s *server) createSheet(w http.ResponseWriter, r *http.Request) {
	var req sheetReq
	if !readJSON(w, r, &req) {
		return
	}
	name, body, msg := req.validate()
	if msg != "" {
		writeErr(w, http.StatusBadRequest, msg)
		return
	}
	m := member(r)
	var owner int64
	if req.Personal != nil && *req.Personal {
		owner = m.Account
	}
	source := ""
	if q := req.Source; q != nil {
		if (q.Kind != "song" && q.Kind != "setlist" && q.Kind != "gig") || q.ID < 0 {
			writeErr(w, http.StatusBadRequest, "bad source")
			return
		}
		b, _ := json.Marshal(q)
		source = string(b)
	}
	sh, err := s.st.CreateSheet(r.Context(), m.Workspace.ID, owner, name, body, source)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, sheetOut(sh))
}

// putSheet requires the rev the client last saw. On a stale rev it answers 409
// with the current sheet so the client can decide what to keep.
func (s *server) putSheet(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req sheetReq
	if !readJSON(w, r, &req) {
		return
	}
	if req.Rev <= 0 {
		writeErr(w, http.StatusBadRequest, "rev required")
		return
	}
	name, body, msg := req.validate()
	if msg != "" {
		writeErr(w, http.StatusBadRequest, msg)
		return
	}
	m := member(r)
	sh, err := s.st.UpdateSheet(r.Context(), m.Workspace.ID, m.Account, m.ID, id, req.Rev, name, body)
	switch {
	case errors.Is(err, store.ErrStale):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "stale", "current": sheetOut(sh)})
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not found")
	case err != nil:
		serverErr(w, err)
	default:
		writeJSON(w, http.StatusOK, sheetOut(sh))
	}
}

func (s *server) deleteSheet(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	rev := int64(-1)
	if v := r.URL.Query().Get("rev"); v != "" {
		n, err := strconv.ParseInt(v, 10, 64)
		if err != nil {
			writeErr(w, http.StatusBadRequest, "bad rev")
			return
		}
		rev = n
	}
	m := member(r)
	err := s.st.DeleteSheet(r.Context(), m.Workspace.ID, m.Account, id, rev)
	switch {
	case errors.Is(err, store.ErrStale):
		writeErr(w, http.StatusConflict, "stale")
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not found") // gone or not this band's; the client drops it
	case err != nil:
		serverErr(w, err)
	default:
		w.WriteHeader(http.StatusNoContent)
	}
}

// sheetToBand: "Deel met de band" puts a copy of a personal collectie in the
// band of this request; the personal one stays the person's (docs/BANDS.md Q5).
func (s *server) sheetToBand(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	m := member(r)
	sh, err := s.st.CopySheetToBand(r.Context(), m.Workspace.ID, m.Account, id)
	switch {
	case errors.Is(err, store.ErrExists):
		writeErr(w, http.StatusConflict, "already the band's")
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not found")
	case err != nil:
		serverErr(w, err)
	default:
		writeJSON(w, http.StatusCreated, sheetOut(sh))
	}
}

func (s *server) shareSheet(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	m := member(r)
	if _, err := s.st.SheetFor(r.Context(), m.Workspace.ID, m.Account, id); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeErr(w, http.StatusNotFound, "not found")
			return
		}
		serverErr(w, err)
		return
	}
	link, err := s.st.CreateShareLink(r.Context(), store.ShareLink{
		WorkspaceID: m.Workspace.ID, Kind: "voicing_sheet", TargetID: id, Rights: "view",
	}, m.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"token": link.Token, "ref": link.Ref, "path": "/s/" + link.Token})
}

// getShared serves a share link's target without login. Voicing sheets carry
// no lyrics, so view rights return them as-is.
func (s *server) getShared(w http.ResponseWriter, r *http.Request) {
	l, err := s.st.ResolveShareLink(r.Context(), r.PathValue("token"))
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "link invalid or expired")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	switch l.Kind {
	case "voicing_sheet":
		sh, err := s.st.Sheet(r.Context(), l.WorkspaceID, l.TargetID)
		if errors.Is(err, store.ErrNotFound) {
			writeErr(w, http.StatusNotFound, "link invalid or expired")
			return
		}
		if err != nil {
			serverErr(w, err)
			return
		}
		out := sheetOut(sh)
		writeJSON(w, http.StatusOK, map[string]any{"kind": "voicing_sheet", "rights": l.Rights,
			"sheet": map[string]any{"name": out["name"], "chords": out["chords"]}})
	case "song":
		s.sharedScat(w, r, l)
	default:
		// Songs/setlists come later; never leak anything we don't know how to filter.
		writeErr(w, http.StatusNotFound, "link invalid or expired")
	}
}

// createSongSheet makes the song's own grepenset on first pick. If another
// member made it first, 409 returns theirs so the client can re-apply its pick.
func (s *server) createSongSheet(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req sheetReq
	if !readJSON(w, r, &req) {
		return
	}
	_, body, msg := req.validate()
	if msg != "" {
		writeErr(w, http.StatusBadRequest, msg)
		return
	}
	sh, err := s.st.CreateSongSheet(r.Context(), member(r).Workspace.ID, id, member(r).ID, body)
	switch {
	case errors.Is(err, store.ErrExists):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "exists", "current": sheetOut(sh)})
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not found")
	case err != nil:
		serverErr(w, err)
	default:
		writeJSON(w, http.StatusCreated, sheetOut(sh))
	}
}

package server

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"

	"github.com/stronk-dev/akkoord/internal/store"
)

const (
	inkMaxBody    = 512 << 10 // per layer
	inkMaxStrokes = 2000
	inkMaxPoints  = 4000 // per stroke
)

// inkStroke is validated loosely: the server stores strokes, the client draws
// them. Unknown fields are dropped so the stored JSON stays small and inert.
type inkStroke struct {
	ID    string      `json:"id"`
	Tool  string      `json:"tool"`            // pen | hl
	Color string      `json:"color,omitempty"` // #rrggbb
	W     float64     `json:"w"`               // width in row units
	S     string      `json:"s"`               // section name
	O     int         `json:"o"`               // occurrence of that section
	K     string      `json:"k"`               // line key, "" = section top
	P     [][]float64 `json:"p"`               // points [x, y(, pressure)] in row units
	T     int64       `json:"t,omitempty"`     // created, unix seconds
	A     int64       `json:"a,omitempty"`     // drawer on the band layer: stamped by the store, never taken from the client
}

func (st inkStroke) valid() bool {
	if len(st.ID) == 0 || len(st.ID) > 24 || len(st.S) > 80 || len(st.K) > 300 || len(st.P) == 0 || len(st.P) > inkMaxPoints {
		return false
	}
	if st.Tool != "pen" && st.Tool != "hl" {
		return false
	}
	if st.Color != "" && (len(st.Color) != 7 || st.Color[0] != '#') {
		return false
	}
	if st.W <= 0 || st.W > 5 || st.O < 0 || st.O > 100 {
		return false
	}
	for _, p := range st.P {
		if len(p) < 2 || len(p) > 3 {
			return false
		}
		for _, v := range p {
			if v < -1000 || v > 1000 {
				return false
			}
		}
	}
	return true
}

func inkIDs(r *http.Request) (song, layer int64, ok bool) {
	song, err1 := strconv.ParseInt(r.PathValue("song"), 10, 64)
	layer, err2 := strconv.ParseInt(r.PathValue("layer"), 10, 64)
	return song, layer, err1 == nil && err2 == nil && song > 0 && layer >= 0
}

func (s *server) getInk(w http.ResponseWriter, r *http.Request) {
	song, err := strconv.ParseInt(r.PathValue("song"), 10, 64)
	if err != nil {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	ls, err := s.st.Ink(r.Context(), member(r).Workspace.ID, song)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	// The reader's own private layer (ownnotes.go), only in their own response.
	if mine, ok, err := s.st.PrivateInk(r.Context(), member(r).Workspace.ID, song, member(r).ID); err != nil {
		serverErr(w, err)
		return
	} else if ok {
		ls = append(ls, mine)
	}
	writeJSON(w, http.StatusOK, ls)
}

// readStrokes reads and checks a layer save: {base, strokes}.
func readStrokes(w http.ResponseWriter, r *http.Request) (int64, []byte, bool) {
	var in struct {
		Base    int64       `json:"base"`
		Strokes []inkStroke `json:"strokes"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, inkMaxBody)
	if !readJSON(w, r, &in) {
		return 0, nil, false
	}
	if len(in.Strokes) > inkMaxStrokes {
		writeErr(w, http.StatusBadRequest, "too many strokes")
		return 0, nil, false
	}
	for i, st := range in.Strokes {
		in.Strokes[i].A = 0
		if !st.valid() {
			writeErr(w, http.StatusBadRequest, "invalid stroke")
			return 0, nil, false
		}
	}
	if in.Strokes == nil {
		in.Strokes = []inkStroke{}
	}
	b, _ := json.Marshal(in.Strokes)
	return in.Base, b, true
}

// putPrivateInk saves the member's own private layer (P61 C). Only the
// author's own pages hear of it: no band event, no live preview.
func (s *server) putPrivateInk(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	liveAudience(w, func(id int64) bool { return id == m.ID })
	song, err := strconv.ParseInt(r.PathValue("song"), 10, 64)
	if err != nil || song <= 0 {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	base, b, ok := readStrokes(w, r)
	if !ok {
		return
	}
	l, err := s.st.SavePrivateInk(r.Context(), m.Workspace.ID, song, m.ID, base, b)
	switch {
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not found")
	case errors.Is(err, store.ErrStale):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "stale", "current": l})
	case err != nil:
		serverErr(w, err)
	default:
		writeJSON(w, http.StatusOK, l)
	}
}

// putInk saves a whole layer: your own (layer = your member id) or the band's (0).
func (s *server) putInk(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	song, layer, ok := inkIDs(r)
	if !ok {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	if layer != 0 && layer != m.ID {
		writeErr(w, http.StatusForbidden, "you can only draw on your own layer or the band layer")
		return
	}
	base, b, ok := readStrokes(w, r)
	if !ok {
		return
	}
	l, err := s.st.SaveInk(r.Context(), m.Workspace.ID, song, layer, m.ID, base, b)
	switch {
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not found")
	case errors.Is(err, store.ErrStale):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "stale", "current": l})
	case err != nil:
		serverErr(w, err)
	default:
		writeJSON(w, http.StatusOK, l)
	}
}

// getInkErased lists the song's gummed band strokes of the last 30 days
// (S59): Geschiedenis shows them with Terugzetten.
func (s *server) getInkErased(w http.ResponseWriter, r *http.Request) {
	song, err := strconv.ParseInt(r.PathValue("song"), 10, 64)
	if err != nil || song <= 0 {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	out, err := s.st.BandInkErased(r.Context(), member(r).Workspace.ID, song)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

// restoreInkErased puts gummed band strokes back ({ids}): the toast's
// Ongedaan maken and Geschiedenis's Terugzetten.
func (s *server) restoreInkErased(w http.ResponseWriter, r *http.Request) {
	song, err := strconv.ParseInt(r.PathValue("song"), 10, 64)
	if err != nil || song <= 0 {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	var in struct {
		IDs []string `json:"ids"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, 64<<10)
	if !readJSON(w, r, &in) {
		return
	}
	if len(in.IDs) == 0 || len(in.IDs) > inkMaxStrokes {
		writeErr(w, http.StatusBadRequest, "ids")
		return
	}
	l, err := s.st.RestoreBandInk(r.Context(), member(r).Workspace.ID, song, member(r).ID, in.IDs)
	switch {
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not found")
	case err != nil:
		serverErr(w, err)
	default:
		writeJSON(w, http.StatusOK, l)
	}
}

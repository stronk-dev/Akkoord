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
	By    int64       `json:"by,omitempty"`    // band layer only: the member who drew it (J11 row 34)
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
	base, strokes, ok := readStrokeList(w, r)
	if !ok {
		return 0, nil, false
	}
	for i := range strokes {
		strokes[i].By = 0 // only the band layer names who drew a stroke
	}
	b, _ := json.Marshal(strokes)
	return base, b, true
}

// readStrokeList reads and checks a layer save without encoding it again.
func readStrokeList(w http.ResponseWriter, r *http.Request) (int64, []inkStroke, bool) {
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
	for _, st := range in.Strokes {
		if !st.valid() {
			writeErr(w, http.StatusBadRequest, "invalid stroke")
			return 0, nil, false
		}
	}
	if in.Strokes == nil {
		in.Strokes = []inkStroke{}
	}
	return in.Base, in.Strokes, true
}

// bandAuthors names who drew each stroke on the band layer (J11 row 34), so a
// gum on a bandmate's marks can say whose they were. A stroke already on the
// layer keeps its stored author, whatever the save says. A new stroke is the
// saver's, unless it carries a member of the band (the undo of a gum puts a
// bandmate's mark back as theirs).
func (s *server) bandAuthors(r *http.Request, song int64, strokes []inkStroke) error {
	m := member(r)
	stored := map[string]int64{}
	ls, err := s.st.Ink(r.Context(), m.Workspace.ID, song)
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		return err
	}
	for _, l := range ls {
		if l.Layer != 0 {
			continue
		}
		var cur []inkStroke
		_ = json.Unmarshal(l.Strokes, &cur)
		for _, st := range cur {
			stored[st.ID] = st.By
		}
	}
	var members map[int64]bool
	for i, st := range strokes {
		if by, ok := stored[st.ID]; ok {
			strokes[i].By = by
			continue
		}
		if st.By != 0 && st.By != m.ID {
			if members == nil {
				members = map[int64]bool{}
				ms, err := s.st.Members(r.Context(), m.Workspace.ID)
				if err != nil {
					return err
				}
				for _, x := range ms {
					members[x.ID] = true
				}
			}
			if members[st.By] {
				continue
			}
		}
		strokes[i].By = m.ID
	}
	return nil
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
	base, strokes, ok := readStrokeList(w, r)
	if !ok {
		return
	}
	if layer == 0 {
		if err := s.bandAuthors(r, song, strokes); err != nil {
			serverErr(w, err)
			return
		}
	} else {
		for i := range strokes {
			strokes[i].By = 0
		}
	}
	b, _ := json.Marshal(strokes)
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

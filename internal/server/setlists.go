package server

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"strings"

	"github.com/stronk-dev/akkoord/internal/store"
)

// SetItem is a song (Song > 0) or a break (Break). Transpose and capo apply
// to this gig only; the song itself is not changed.
type SetItem struct {
	Song      int64  `json:"song,omitempty"`
	Version   int64  `json:"version,omitempty"` // pinned to this version of the song (0: the Bandversie)
	Break     bool   `json:"break,omitempty"`
	Transpose int    `json:"transpose,omitempty"`
	BPM       *int   `json:"bpm,omitempty"`  // nil inherits the selected song version
	Capo      *int   `json:"capo,omitempty"` // nil: the song's own capo; 0: none
	Note      string `json:"note,omitempty"`
}

type setBody struct {
	Date  string    `json:"date,omitempty"` // YYYY-MM-DD
	Place string    `json:"place,omitempty"`
	Items []SetItem `json:"items"`
}

type setReq struct {
	Name string `json:"name"`
	setBody
	Rev int64 `json:"rev,omitempty"`
}

var dateRe = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)

func (q *setReq) validate() (string, []byte, string) {
	name := cleanName(q.Name, 80)
	if len(q.Items) > 200 {
		return "", nil, "too many items (max 200)"
	}
	b := setBody{Place: cleanName(q.Place, 80), Items: make([]SetItem, 0, len(q.Items))}
	if q.Date != "" {
		if !dateRe.MatchString(q.Date) {
			return "", nil, "bad date"
		}
		b.Date = q.Date
	}
	for _, it := range q.Items {
		if (it.Song > 0) == it.Break {
			return "", nil, "item must be a song or a break"
		}
		if it.Transpose < -11 || it.Transpose > 11 || (it.Capo != nil && (*it.Capo < 0 || *it.Capo > 12)) {
			return "", nil, "transpose or capo out of range"
		}
		if it.BPM != nil && (it.Break || *it.BPM < 30 || *it.BPM > 300) {
			return "", nil, "song tempo must be 30 to 300 BPM"
		}
		it.Note = cleanName(it.Note, 200)
		b.Items = append(b.Items, it)
	}
	body, _ := json.Marshal(b)
	return name, body, ""
}

func setOut(sl store.Setlist) map[string]any {
	var b setBody
	json.Unmarshal(sl.Body, &b)
	if b.Items == nil {
		b.Items = []SetItem{}
	}
	return map[string]any{"id": sl.ID, "name": sl.Name, "rev": sl.Rev, "date": b.Date, "place": b.Place, "items": b.Items, "updated_at": sl.UpdatedAt}
}

// The client applies the same tempo and clock parsers as in the open set.
// Keep these derived fields separate from the editable items and overrides.
type setTiming struct {
	Tempo    string `json:"tempo,omitempty"`
	Duration string `json:"duration,omitempty"`
}

func timingFromChart(body string) (out setTiming) {
	for len(body) > 0 {
		var line string
		line, body, _ = strings.Cut(body, "\n")
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "[") {
			break
		}
		k, v, ok := strings.Cut(line, ":")
		if !ok || len(v) > 96 {
			continue
		}
		switch strings.ToLower(strings.TrimSpace(k)) {
		case "tempo", "bpm":
			out.Tempo = strings.TrimSpace(v)
		case "duration", "duur", "length", "lengte", "tijd":
			out.Duration = strings.TrimSpace(v)
		}
	}
	return
}

func (s *server) listSetlists(w http.ResponseWriter, r *http.Request) {
	if day := r.URL.Query().Get("upcoming"); day != "" {
		if !validDay(day) {
			writeErr(w, http.StatusBadRequest, "bad day")
			return
		}
		next, err := s.st.NextPlayableSet(r.Context(), member(r).Workspace.ID, day)
		if err != nil {
			serverErr(w, err)
			return
		}
		writeJSON(w, http.StatusOK, next)
		return
	}
	ls, err := s.st.Setlists(r.Context(), member(r).Workspace.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	out := make([]map[string]any, len(ls))
	for i, sl := range ls {
		out[i] = setOut(sl)
	}
	if r.URL.Query().Get("timing") == "1" {
		refs := map[int64][]int{}
		timing := make([]map[int64]setTiming, len(out))
		for i, sl := range out {
			timing[i] = make(map[int64]setTiming)
			for _, it := range sl["items"].([]SetItem) {
				id := it.Song
				if it.Version != 0 {
					id = it.Version
				}
				if id != 0 {
					refs[id] = append(refs[id], i)
				}
			}
		}
		ids := make([]int64, 0, len(refs))
		for id := range refs {
			ids = append(ids, id)
		}
		err = s.st.SetlistSources(r.Context(), member(r).Workspace.ID, ids, func(id int64, body string) {
			t := timingFromChart(body)
			if t != (setTiming{}) {
				for _, i := range refs[id] {
					timing[i][id] = t
				}
			}
		})
		if err != nil {
			serverErr(w, err)
			return
		}
		for i, sl := range out {
			if len(timing[i]) > 0 {
				sl["timing"] = timing[i]
			}
		}
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *server) getSetlist(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	sl, err := s.st.Setlist(r.Context(), member(r).Workspace.ID, id)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	out := setOut(sl)
	names, err := s.st.SetlistVersionNames(r.Context(), member(r).Workspace.ID, sl.Body)
	if err != nil {
		serverErr(w, err)
		return
	}
	if len(names) > 0 {
		out["version_names"] = names
	}
	writeJSON(w, http.StatusOK, out)
}

// seenSetlist: POST /api/setlists/{id}/seen, the member opened the setlist
// (a newcomer's Begin hier on the start page then drops "De set voor …").
func (s *server) seenSetlist(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	if err := s.st.MarkSetlistSeen(r.Context(), member(r), id); err != nil {
		storeErr(w, err) // not this band's setlist: 404
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) createSetlist(w http.ResponseWriter, r *http.Request) {
	var req setReq
	if !readJSON(w, r, &req) {
		return
	}
	name, body, msg := req.validate()
	if msg == "" {
		body, msg = s.setVersions(r.Context(), member(r).Workspace.ID, body)
	}
	if msg != "" {
		writeErr(w, http.StatusBadRequest, msg)
		return
	}
	sl, err := s.st.CreateSetlist(r.Context(), member(r).Workspace.ID, name, body)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, setOut(sl))
}

// putSetlist needs the rev the client last saw; a stale rev gets 409 + current.
func (s *server) putSetlist(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req setReq
	if !readJSON(w, r, &req) {
		return
	}
	if req.Rev <= 0 {
		writeErr(w, http.StatusBadRequest, "rev required")
		return
	}
	name, body, msg := req.validate()
	if msg == "" {
		body, msg = s.setVersions(r.Context(), member(r).Workspace.ID, body)
	}
	if msg != "" {
		writeErr(w, http.StatusBadRequest, msg)
		return
	}
	sl, err := s.st.UpdateSetlist(r.Context(), member(r).Workspace.ID, id, req.Rev, name, body)
	switch {
	case errors.Is(err, store.ErrStale):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "stale", "current": setOut(sl)})
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not found")
	case err != nil:
		serverErr(w, err)
	default:
		writeJSON(w, http.StatusOK, setOut(sl))
	}
}

func (s *server) deleteSetlist(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	if err := s.st.DeleteSetlist(r.Context(), member(r).Workspace.ID, id); err != nil {
		storeErr(w, err) // not this band's, or gone: 404
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// setVersions checks the versions setlist items are pinned to: each must be a
// version of the item's song (DESIGN §4b).
func (s *server) setVersions(ctx context.Context, ws int64, body []byte) ([]byte, string) {
	var b setBody
	if json.Unmarshal(body, &b) != nil {
		return body, ""
	}
	pinned := false
	for _, it := range b.Items {
		pinned = pinned || it.Version != 0
	}
	if !pinned {
		return body, ""
	}
	vm, err := s.st.Versioning(ctx, ws)
	if err != nil {
		return body, "versions unavailable"
	}
	for _, it := range b.Items {
		if it.Version != 0 && vm.Of[it.Version] != it.Song {
			return body, "unknown version"
		}
	}
	return body, ""
}

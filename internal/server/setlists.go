package server

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"reflect"
	"regexp"
	"strings"

	"github.com/stronk-dev/akkoord/internal/store"
)

// SetItem is a song (Song > 0) or a break (Break). Transpose and capo apply
// to this gig only; the song itself is not changed. Join marks a song that runs
// on from the song before it: consecutive songs joined this way are one medley,
// one slot of the set (E88); Medley is that medley's name, on its first song.
type SetItem struct {
	Song      int64  `json:"song,omitempty"`
	Version   int64  `json:"version,omitempty"` // pinned to this version of the song (0: the Bandversie)
	Break     bool   `json:"break,omitempty"`
	Transpose int    `json:"transpose,omitempty"`
	BPM       *int   `json:"bpm,omitempty"`  // nil inherits the selected song version
	Capo      *int   `json:"capo,omitempty"` // nil: the song's own capo; 0: none
	Note      string `json:"note,omitempty"`
	Join      bool   `json:"join,omitempty"`
	Medley    string `json:"medley,omitempty"`
	// Gone: the version this item was pinned to was deleted (W69). The item
	// plays the Bandversie and says so until someone picks again.
	Gone *store.GoneVersion `json:"gone,omitempty"`
}

type setBody struct {
	Date  string    `json:"date,omitempty"` // YYYY-MM-DD
	Place string    `json:"place,omitempty"`
	Items []SetItem `json:"items"`
	// Targets: minutes per set of the evening (sets split by breaks), by set
	// number; 0 or missing is the default of 45 (E89).
	Targets []int `json:"targets,omitempty"`
	// Reserve: this evening's own changes to the band's Achter de hand list
	// (W74): songs added for this set only, and band reserve songs left out
	// tonight. A change here is a change of the set, with its revision.
	Reserve *setReserve `json:"reserve,omitempty"`
}

// setReserve is one set's adjustment of the band's reserve list (W74).
type setReserve struct {
	Add  []int64 `json:"add,omitempty"`
	Skip []int64 `json:"skip,omitempty"`
}

// maxReserve bounds each list of a set's reserve adjustment.
const maxReserve = 60

// clean drops ids that cannot be songs and repeats; a song both added and
// left out is added. Nil when nothing is left.
func (r *setReserve) clean() (*setReserve, string) {
	if r == nil {
		return nil, ""
	}
	if len(r.Add) > maxReserve || len(r.Skip) > maxReserve {
		return nil, "too many reserve songs (max 60)"
	}
	seen := map[int64]bool{}
	out := &setReserve{}
	for _, id := range r.Add {
		if id > 0 && !seen[id] {
			seen[id] = true
			out.Add = append(out.Add, id)
		}
	}
	for _, id := range r.Skip {
		if id > 0 && !seen[id] {
			seen[id] = true
			out.Skip = append(out.Skip, id)
		}
	}
	if len(out.Add)+len(out.Skip) == 0 {
		return nil, ""
	}
	return out, ""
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
		it.Medley = cleanName(it.Medley, 60)
		if it.Gone != nil {
			g := store.GoneVersion{ID: it.Gone.ID, Name: cleanName(it.Gone.Name, 60)}
			if it.Version > 0 || it.Break || g.ID <= 0 || g.Name == "" {
				it.Gone = nil
			} else {
				it.Gone = &g
			}
		}
		b.Items = append(b.Items, it)
	}
	tidyMedleys(b.Items)
	if len(q.Targets) > 20 {
		return "", nil, "too many set targets (max 20)"
	}
	for _, m := range q.Targets {
		if m != 0 && (m < 5 || m > 300) {
			return "", nil, "a set target must be 5 to 300 minutes"
		}
	}
	res, bad := q.Reserve.clean()
	if bad != "" {
		return "", nil, bad
	}
	b.Reserve = res
	b.Targets = append([]int(nil), q.Targets...)
	for len(b.Targets) > 0 && b.Targets[len(b.Targets)-1] == 0 {
		b.Targets = b.Targets[:len(b.Targets)-1]
	}
	body, _ := json.Marshal(b)
	return name, body, ""
}

// tidyMedleys drops the medley marks that cannot apply: a run-on at the top,
// after a break or on a break, and a name on a song that does not start a
// medley. A medley is derived from the order; a stale mark is never kept.
func tidyMedleys(items []SetItem) {
	runs := func(i int) bool {
		return i > 0 && i < len(items) && items[i].Join && items[i].Song > 0 && items[i-1].Song > 0
	}
	for i := range items {
		if items[i].Join && !runs(i) {
			items[i].Join = false
		}
	}
	for i := range items {
		if items[i].Medley != "" && (items[i].Join || !runs(i+1)) {
			items[i].Medley = ""
		}
	}
}

// setSlot is one numbered slot of a set as the brief and print read it: a
// song, or a medley of songs played without a stop (E88). Breaks are left out.
type setSlot struct {
	N     int
	Name  string // the medley's name, when it has one
	Items []int  // indexes into the set's items
}

// setSlots numbers the song slots of a set: a medley is one slot.
func setSlots(items []SetItem) []setSlot {
	var out []setSlot
	for i, it := range items {
		if it.Song == 0 {
			continue
		}
		if it.Join && i > 0 && items[i-1].Song > 0 && len(out) > 0 && out[len(out)-1].Items[len(out[len(out)-1].Items)-1] == i-1 {
			out[len(out)-1].Items = append(out[len(out)-1].Items, i)
			continue
		}
		out = append(out, setSlot{N: len(out) + 1, Name: it.Medley, Items: []int{i}})
	}
	return out
}

// setlistSlotTitles: one line per numbered slot of a set, for the gig brief:
// a song's title, or "Medley · name: A → B → C" for a medley (E88). Deleted
// songs are left out; a medley that keeps one song reads as that song.
func (s *server) setlistSlotTitles(ctx context.Context, ws int64, sl store.Setlist) []string {
	var b setBody
	json.Unmarshal(sl.Body, &b)
	var out []string
	for _, slot := range setSlots(b.Items) {
		var titles []string
		for _, i := range slot.Items {
			if d, err := s.st.Song(ctx, ws, b.Items[i].Song); err == nil {
				titles = append(titles, d.Title)
			}
		}
		switch {
		case len(titles) == 0:
		case len(titles) == 1:
			out = append(out, titles[0])
		default:
			label := "Medley"
			if slot.Name != "" {
				label += " · " + slot.Name
			}
			out = append(out, label+": "+strings.Join(titles, " → "))
		}
	}
	return out
}

func setOut(sl store.Setlist) map[string]any {
	var b setBody
	json.Unmarshal(sl.Body, &b)
	if b.Items == nil {
		b.Items = []SetItem{}
	}
	out := map[string]any{"id": sl.ID, "name": sl.Name, "rev": sl.Rev, "date": b.Date, "place": b.Place, "items": b.Items, "updated_at": sl.UpdatedAt}
	if len(b.Targets) > 0 {
		out["targets"] = b.Targets
	}
	if b.Reserve != nil {
		out["reserve"] = b.Reserve
	}
	return out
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
	gigs, err := s.setGigs(r, 0)
	if err != nil {
		serverErr(w, err)
		return
	}
	out := make([]map[string]any, len(ls))
	for i, sl := range ls {
		out[i] = setOut(sl)
		if g := gigs[sl.ID]; len(g) > 0 {
			out[i]["events"] = g
		}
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
	gigs, err := s.setGigs(r, sl.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	if g := gigs[sl.ID]; len(g) > 0 {
		out["events"] = g
	}
	// The Lesbrief chip (S97 P4): only for who may make lesbrieven, and only
	// once a link of this set still works.
	if m := member(r); memberMay(m, ruleLesbrief) {
		n, until, err := s.st.LessonBriefsLive(r.Context(), m.Workspace.ID, sl.ID)
		if err != nil {
			serverErr(w, err)
			return
		}
		if n > 0 {
			out["lesbrief"] = map[string]int64{"n": int64(n), "until": until}
		}
	}
	writeJSON(w, http.StatusOK, out)
}

// setGigs: the appointments each set belongs to (S52), for a member who sees
// the band's planner (lid, invaller); nil for any other tier.
func (s *server) setGigs(r *http.Request, one int64) (map[int64][]store.SetGig, error) {
	m := member(r)
	if !store.Full(m.Tier) {
		return nil, nil
	}
	return s.st.SetGigs(r.Context(), m.Workspace.ID, one)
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
	prior, _ := s.st.Setlist(r.Context(), member(r).Workspace.ID, id)
	if req.Reserve == nil {
		// A save that does not name the evening's reserve (an older tab, a
		// quick add elsewhere) keeps the one the set has.
		var pb setBody
		json.Unmarshal(prior.Body, &pb)
		req.Reserve = pb.Reserve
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
	if err == nil && setItemsChanged(prior.Body, body) {
		// The gig's invallers hear that the set changed (S87); a rename alone is no change.
		s.pingNotices(r, s.st.NotifySetChange(r.Context(), member(r), id, 0))
	}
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

// copySetlist: POST /api/setlists/{id}/copy {name} → the new set (Kopie als
// nieuwe set, M19). The order, breaks, medleys, keys and targets; the
// evening's own reserve changes stay with the set they were made for.
func (s *server) copySetlist(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Name string `json:"name"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	sl, err := s.st.CopySetlist(r.Context(), member(r).Workspace.ID, id, cleanName(req.Name, 80))
	if err != nil {
		storeErr(w, err) // not this band's: 404
		return
	}
	writeJSON(w, http.StatusCreated, setOut(sl))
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

// setItemsChanged: the songs, their order, keys, capo, tempos, notes or
// breaks differ (the same rule as the migration 0264 trigger).
func setItemsChanged(before, after []byte) bool {
	var a, b struct {
		Items json.RawMessage `json:"items"`
	}
	json.Unmarshal(before, &a)
	json.Unmarshal(after, &b)
	var x, y []SetItem
	json.Unmarshal(a.Items, &x)
	json.Unmarshal(b.Items, &y)
	return !reflect.DeepEqual(x, y)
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

// Songs skipped tonight on Podium (S55; store/setskips.go). The stage that
// leads the set (alone, or leading Samen) reports Overslaan and its undo;
// Gespeeld reads them for the night it reviews. Band members only: the
// aanhang allow-list in tiers.go does not hold these routes.
//
//	GET  /api/setlists/{id}/skips?day=YYYY-MM-DD → {day, songs}
//	POST /api/setlists/{id}/skips {day, skip, unskip} → 204
func (s *server) setSkips(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	day := r.URL.Query().Get("day")
	if !validDay(day) {
		writeErr(w, http.StatusBadRequest, "day required (YYYY-MM-DD)")
		return
	}
	songs, err := s.st.SetSkips(r.Context(), member(r).Workspace.ID, id, day)
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"day": day, "songs": songs})
}

func (s *server) postSetSkips(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Day    string  `json:"day"`
		Skip   []int64 `json:"skip"`
		Unskip []int64 `json:"unskip"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if !validDay(req.Day) || len(req.Skip)+len(req.Unskip) == 0 || len(req.Skip)+len(req.Unskip) > 200 {
		writeErr(w, http.StatusBadRequest, "day and the songs to skip or unskip required")
		return
	}
	err := s.st.SkipSongs(r.Context(), member(r).Workspace.ID, id, req.Day, req.Skip, req.Unskip)
	if errors.Is(err, store.ErrBadChoice) {
		writeErr(w, http.StatusBadRequest, "only a song on the set can be skipped")
		return
	}
	if err != nil {
		storeErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

package server

import (
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// nightIndex is the member's session history. /api/sessies is the older
// recording batch API and still has its original audience.
func (s *server) nightIndex(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	if !store.Full(m.Tier) {
		writeErr(w, http.StatusForbidden, "full membership required")
		return
	}
	p := r.URL.Query()
	now := time.Now()
	q := store.NightIndexQuery{Today: p.Get("today"), Hour: now.Hour(), Limit: 20, Open: p.Get("open") == "1"}
	if q.Today == "" {
		q.Today = now.Format(time.DateOnly)
	}
	if !validDay(q.Today) || (p.Get("open") != "" && p.Get("open") != "0" && !q.Open) {
		writeErr(w, http.StatusBadRequest, "bad day or open filter")
		return
	}
	for _, param := range []struct {
		name   string
		value  *int
		lo, hi int
	}{
		{"hour", &q.Hour, 0, 23}, {"limit", &q.Limit, 1, 100}, {"offset", &q.Offset, 0, 10000000},
	} {
		if raw := p.Get(param.name); raw != "" {
			n, err := strconv.Atoi(raw)
			if err != nil || n < param.lo || n > param.hi {
				writeErr(w, http.StatusBadRequest, "bad "+param.name)
				return
			}
			*param.value = n
		}
	}
	// key: one night only (the session page's Afronden checklist).
	if k := p.Get("key"); k != "" {
		n, ok := store.ParseNight(k)
		if !ok {
			writeErr(w, http.StatusBadRequest, "bad key")
			return
		}
		q.Night, q.NightDay, q.NightPart, q.NightEv = true, n.Day, n.Part, n.Event
	}
	for k, v := range map[string]*string{"q": &q.Text, "song": &q.Song, "place": &q.Place, "who": &q.Who} {
		*v = strings.TrimSpace(p.Get(k))
		if len(*v) > 512 {
			writeErr(w, http.StatusBadRequest, "search term too long")
			return
		}
	}
	out, err := s.st.NightIndex(r.Context(), m, q)
	if err != nil {
		serverErr(w, err)
		return
	}
	// The timeline's waveforms, from recordings the index chose for this member.
	var ids []int64
	for _, list := range [][]store.NightIndexRow{out.Next, out.Past} {
		for _, row := range list {
			if row.ThumbRec > 0 {
				ids = append(ids, row.ThumbRec)
			}
		}
	}
	if len(ids) > 0 {
		thumbs := s.thumbs(r.Context(), m.Workspace.ID, ids)
		for _, list := range [][]store.NightIndexRow{out.Next, out.Past} {
			for i := range list {
				list[i].Thumb = thumbs[list[i].ThumbRec]
			}
		}
	}
	writeJSON(w, http.StatusOK, out)
}

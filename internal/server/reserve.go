package server

import (
	"cmp"
	"context"
	"errors"
	"net/http"
	"slices"
	"strings"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Achter de hand (W74, I15; DESIGN §4 "Achter de hand"): the band's one
// reserve list, shown under every set. Lid and invaller (rule muziek);
// aanhang reaches no setlist route. No revision: the mark is not song text,
// and a set's own adds and leave-outs for its evening are saved with the set
// (setBody.Reserve). The live "setlists" topic tells open set pages.
//
//	GET    /api/setlists/reserve        -> {songs: [{song, by, at}]}
//	PUT    /api/setlists/reserve/{id}   -> 204 (the song is on the list)
//	DELETE /api/setlists/reserve/{id}   -> 204 (the song is off it)
//	GET    /api/setlists/{id}/reserve-subs -> {subs: [{name, songs}]} a lid: the
//	       invallers of the set's gig with their werklijst (M44), so Podium marks
//	       the reserve songs they did not prepare
func (s *server) reserveRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/setlists/{id}/reserve-subs", s.auth(s.reserveSubs))
	mux.Handle("GET /api/setlists/reserve", s.auth(s.getReserve))
	mux.Handle("PUT /api/setlists/reserve/{id}", s.auth(s.putReserve))
	mux.Handle("DELETE /api/setlists/reserve/{id}", s.auth(s.putReserve))
}

func (s *server) getReserve(w http.ResponseWriter, r *http.Request) {
	list, err := s.st.Reserve(r.Context(), member(r).Workspace.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"songs": list})
}

func (s *server) putReserve(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	if err := s.st.SetReserve(r.Context(), member(r), id, r.Method == http.MethodPut); err != nil {
		storeErr(w, err) // not a live song of this band: 404
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) reserveSubs(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	ws := member(r).Workspace.ID
	if _, err := s.st.Setlist(r.Context(), ws, id); err != nil {
		storeErr(w, err)
		return
	}
	subs, err := s.st.SubWorklists(r.Context(), ws, id)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"subs": subs})
}

// eveningReserve is the evening's Achter de hand under a set, as the set page
// draws it (reserve.ts evening): the band's list with the set's own adds,
// minus its leave-outs and the songs on the set; songs in the trash, on Niet
// meer or archived drop out. By title, so a called request is found (W84:
// the printed set and the personal brief show it the same way).
func (s *server) eveningReserve(ctx context.Context, ws int64, b setBody) ([]store.SongDoc, error) {
	band, err := s.st.Reserve(ctx, ws)
	if err != nil {
		return nil, err
	}
	onSet, skip, seen := map[int64]bool{}, map[int64]bool{}, map[int64]bool{}
	for _, it := range b.Items {
		onSet[it.Song] = true
	}
	var add []int64
	if b.Reserve != nil {
		for _, id := range b.Reserve.Skip {
			skip[id] = true
		}
		add = b.Reserve.Add
	}
	var ids []int64
	for _, r := range band {
		if !skip[r.Song] && !onSet[r.Song] && !seen[r.Song] {
			seen[r.Song] = true
			ids = append(ids, r.Song)
		}
	}
	for _, id := range add { // a song both added and left out is added (setReserve.clean)
		if !onSet[id] && !seen[id] {
			seen[id] = true
			ids = append(ids, id)
		}
	}
	var out []store.SongDoc
	for _, id := range ids {
		d, err := s.st.Song(ctx, ws, id)
		if errors.Is(err, store.ErrNotFound) {
			continue
		}
		if err != nil {
			return nil, err
		}
		if d.VersionOf != 0 || d.Status == store.StatusNietMeer || d.Archived != 0 {
			continue
		}
		out = append(out, d)
	}
	slices.SortStableFunc(out, func(a, b store.SongDoc) int {
		return cmp.Or(strings.Compare(strings.ToLower(a.Title), strings.ToLower(b.Title)), cmp.Compare(a.ID, b.ID))
	})
	return out, nil
}

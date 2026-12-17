package server

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/stronk-dev/akkoord/internal/store"
)

func (s *server) songRoles(w http.ResponseWriter, r *http.Request) {
	var target store.SongRoleTarget
	var err error
	if r.PathValue("id") != "" {
		target.Song, err = strconv.ParseInt(r.PathValue("id"), 10, 64)
		if err != nil || target.Song <= 0 {
			writeErr(w, 400, "invalid song")
			return
		}
	}
	for key, out := range map[string]*int64{"version": &target.Version, "set": &target.Set, "event": &target.Event} {
		if val := r.URL.Query().Get(key); val != "" {
			*out, err = strconv.ParseInt(val, 10, 64)
			if err != nil || *out < 1 || (target.Song == 0 && key == "version") {
				writeErr(w, 400, "invalid scope")
				return
			}
		}
	}
	m := member(r)
	if target.Song == 0 {
		roles, e := s.st.ListSongRoles(r.Context(), m, target)
		if e != nil {
			storeErr(w, e)
			return
		}
		writeJSON(w, 200, roles)
		return
	}
	var roles store.SongRoles
	if r.Method == http.MethodPut {
		var q store.RoleEdit
		if !readJSON(w, r, &q) {
			return
		}
		if q.Base == "" {
			writeErr(w, 400, "base required")
			return
		}
		roles, err = s.st.EditSongRoles(r.Context(), m, target, q)
	} else {
		roles, err = s.st.SongRoles(r.Context(), m, target)
	}
	switch {
	case errors.Is(err, store.ErrStale):
		writeJSON(w, 409, map[string]any{"error": "stale", "current": roles})
	case err != nil:
		storeErr(w, err)
	default:
		writeJSON(w, 200, roles)
	}
}

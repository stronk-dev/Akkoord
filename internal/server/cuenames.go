package server

import (
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/stronk-dev/akkoord/internal/scat"
	"github.com/stronk-dev/akkoord/internal/store"
)

// renameCueName: "vervang in alle liedjes" (M46). A part cue may name a
// singer ("> Zang: Mila"); after a change of singer the editor points out a
// name that is no member of the band, and this names someone else (or a role
// word) in every cue line of the band's songs and versions. Each changed song
// gets its own revision on top of its head, so nothing is overwritten; other
// lines stay as they are. dry only counts.
func (s *server) renameCueName(w http.ResponseWriter, r *http.Request) {
	var req struct {
		From string `json:"from"`
		To   string `json:"to"`
		Dry  bool   `json:"dry"`
		Skip int64  `json:"skip"` // the song open in the asker's editor: it changes there
	}
	if !readJSON(w, r, &req) {
		return
	}
	req.From, req.To = strings.TrimSpace(req.From), strings.TrimSpace(req.To)
	if req.From == "" || req.To == "" || utf8.RuneCountInString(req.To) > 40 || strings.ContainsAny(req.To, ":\n{}>") {
		writeErr(w, http.StatusBadRequest, "from and to: a name or a role word")
		return
	}
	m := member(r)
	rows, err := s.st.DB.QueryContext(r.Context(), `SELECT id FROM songs WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY id`, m.Workspace.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	var ids []int64
	for rows.Next() {
		var id int64
		if rows.Scan(&id) == nil {
			ids = append(ids, id)
		}
	}
	rows.Close()
	out := struct {
		Songs int `json:"songs"`
		Lines int `json:"lines"`
	}{}
	for _, id := range ids {
		if id == req.Skip {
			continue
		}
		d, err := s.st.Song(r.Context(), m.Workspace.ID, id)
		if err != nil {
			continue
		}
		body, n := scat.RenameCueName(d.Body, req.From, req.To)
		if n == 0 {
			continue
		}
		if !req.Dry {
			label := req.From + " → " + req.To
			if _, err := s.st.SaveSongEdit(r.Context(), m.Workspace.ID, id, d.Rev, m.ID, store.Edit{Body: body, Kind: "text", Label: label}); err != nil {
				continue // changed meanwhile: left alone, the editor points it out again
			}
		}
		out.Songs++
		out.Lines += n
	}
	writeJSON(w, http.StatusOK, out)
}

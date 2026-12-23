package server

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/stronk-dev/akkoord/internal/remark"
	"github.com/stronk-dev/akkoord/internal/store"
)

// Opmerkingen on a song (G25 B4, DESIGN §4f): one layer per song, the
// union of the song's own conversation, its takes' conversations and its
// section threads (store/songremarks.go). Band members only (lid and
// invaller; aanhang never reaches /api/songs, tiers.go); a private take's
// remarks only for who may hear it. Anchors carry places, never song text.
//
//	GET  /api/songs/{id}/comments            {rev, items: [message + rec, state, lost, place]}
//	POST /api/songs/{id}/comments            {text, anchor?, second?, role?, parent?} → 201 message
//	POST /api/comments/{id}/done             {done} Klaar, or open again (the undo)
//
// Op het blad zetten is the existing POST /api/messages/{id}/promoted with
// the revision that wrote the kanttekening; it closes the remark.
func (s *server) songRemarkRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/songs/{id}/comments", s.auth(s.songRemarks))
	mux.Handle("POST /api/songs/{id}/comments", s.auth(s.postSongRemark))
	mux.Handle("POST /api/comments/{id}/done", s.auth(s.remarkDone))
}

func (s *server) songRemarks(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	out, err := s.st.SongRemarks(r.Context(), member(r), id)
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

// readAnchor parses and checks an optional anchor.
func readAnchor(raw json.RawMessage) (*remark.Anchor, bool) {
	if len(raw) == 0 || string(raw) == "null" {
		return nil, true
	}
	var a remark.Anchor
	if json.Unmarshal(raw, &a) != nil || a.Check() != nil {
		return nil, false
	}
	return &a, true
}

func (s *server) postSongRemark(w http.ResponseWriter, r *http.Request) {
	song, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Text   string          `json:"text"`
		Parent int64           `json:"parent"`
		Anchor json.RawMessage `json:"anchor"`
		Second json.RawMessage `json:"second"`
		Role   string          `json:"role"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	m, ctx := member(r), r.Context()
	doc, err := s.st.Song(ctx, m.Workspace.ID, song)
	if err != nil {
		storeErr(w, err)
		return
	}
	text, ok := cleanText(req.Text, 4000)
	if !ok {
		writeErr(w, http.StatusBadRequest, "text required")
		return
	}
	role := strings.TrimSpace(req.Role)
	if utf8.RuneCountInString(role) > 40 || strings.ContainsAny(role, "\r\n") {
		writeErr(w, http.StatusBadRequest, "role too long")
		return
	}
	a, okA := readAnchor(req.Anchor)
	b, okB := readAnchor(req.Second)
	if !okA || !okB || (a == nil && b != nil) || (a != nil && b != nil && (a.Kind == b.Kind || b.Kind == remark.KindTake)) {
		writeErr(w, http.StatusBadRequest, "bad anchor")
		return
	}
	// A reply joins its remark's conversation and takes no place of its own.
	if req.Parent != 0 {
		if a != nil || role != "" {
			writeErr(w, http.StatusBadRequest, "a reply takes text only")
			return
		}
		p, err := s.st.Message(ctx, m, req.Parent)
		if err != nil {
			storeErr(w, err)
			return
		}
		if s.st.RemarkSong(ctx, m, p) != song {
			writeErr(w, http.StatusBadRequest, "not a remark on this song")
			return
		}
		c, err := s.st.Conv(ctx, m, p.Conv)
		if err != nil {
			storeErr(w, err)
			return
		}
		s.sendRemark(w, r, c, store.Message{Conv: c.ID, Body: text, Parent: p.ID})
		return
	}
	for _, x := range []*remark.Anchor{a, b} {
		if x == nil {
			continue
		}
		switch x.Kind {
		case remark.KindText, remark.KindBars, remark.KindSection:
			body, err := s.st.RevisionBody(ctx, m.Workspace.ID, song, x.Rev)
			if err != nil || remark.PlaceOf(*x, body, nil) == nil {
				writeErr(w, http.StatusBadRequest, "no such place in that revision of the song")
				return
			}
		case remark.KindRef:
			if _, id, _ := strings.Cut(x.Link, ":"); !strings.Contains(doc.Body, id) {
				writeErr(w, http.StatusBadRequest, "not a link of this song")
				return
			}
		case remark.KindTake:
			in, err := s.st.RecordingOfSong(ctx, m, song, x.Rec, x.At)
			if err != nil {
				serverErr(w, err)
				return
			}
			rec, rerr := s.st.Recording(ctx, m.Workspace.ID, x.Rec)
			if !in && (rerr != nil || x.At == nil) {
				writeErr(w, http.StatusNotFound, "not found")
				return
			}
			if vis, _ := s.st.RecordingVisible(ctx, x.Rec, m); !vis {
				writeErr(w, http.StatusNotFound, "not found")
				return
			}
			limit := float64(maxRecDuration)
			if rec.Duration > 0 {
				limit = rec.Duration + durationSlack
			}
			if !in || (x.At != nil && *x.At > limit) || (x.End != nil && *x.End > limit) {
				writeErr(w, http.StatusBadRequest, "time out of range")
				return
			}
		}
	}
	msg := store.Message{Body: text, Role: role}
	var c store.Conv
	if a != nil && a.Kind == remark.KindTake {
		// A take's remark is the take's conversation's, its time in at/at_end.
		c, err = s.st.RecordingConv(ctx, m, a.Rec)
		if a.At != nil {
			at := roundMS(*a.At)
			msg.At = &at
		}
		if a.End != nil {
			e := roundMS(*a.End)
			msg.End = &e
		}
	} else {
		c, err = s.st.SongConv(ctx, m, song)
		if a != nil {
			raw, _ := json.Marshal(a)
			msg.Anchor = raw
		}
	}
	if err != nil {
		storeErr(w, err)
		return
	}
	if b != nil {
		raw, _ := json.Marshal(b)
		msg.Second = raw
	}
	msg.Conv = c.ID
	s.sendRemark(w, r, c, msg)
}

// sendRemark posts like postMessage: the post brake, notices and the live ping.
func (s *server) sendRemark(w http.ResponseWriter, r *http.Request, c store.Conv, msg store.Message) {
	m := member(r)
	if !s.allowPost(w, m) {
		return
	}
	out, err := s.st.AddMessage(r.Context(), m, msg)
	if errors.Is(err, store.ErrConflict) {
		writeErr(w, http.StatusConflict, "archived")
		return
	}
	if err != nil {
		storeErr(w, err)
		return
	}
	people, _ := s.st.People(r.Context(), m, c)
	s.pingTold(r, s.st.NotifyMessage(r.Context(), m, c, out, people))
	s.pingConv(r, c)
	ms := []store.Message{out}
	s.cards(r, c, ms)
	writeJSON(w, http.StatusCreated, ms[0])
}

func (s *server) remarkDone(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Done bool `json:"done"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	c, err := s.st.SetDone(r.Context(), member(r), id, req.Done)
	if errors.Is(err, store.ErrNotRemark) {
		writeErr(w, http.StatusBadRequest, "not a remark")
		return
	}
	if err != nil {
		storeErr(w, err)
		return
	}
	s.msgConv(r, c.Conv)
	writeJSON(w, http.StatusOK, c)
}

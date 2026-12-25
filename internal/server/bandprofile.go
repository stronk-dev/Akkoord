package server

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/stronk-dev/akkoord/internal/store"
)

// ---------- personal settings ----------
//
// GET /api/me/settings → {rev, settings}; rev 0 = nothing saved yet.
// PUT /api/me/settings {rev, settings}: saved when rev is the current one,
// else 409 with the current document (the client merges key by key and
// retries). The server does not interpret the keys; it only bounds the size.

const maxSettings = 16 << 10

func (s *server) getSettings(w http.ResponseWriter, r *http.Request) {
	doc, err := s.st.MemberSettings(r.Context(), member(r).Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, doc)
}

func (s *server) putSettings(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Rev      int64           `json:"rev"`
		Settings json.RawMessage `json:"settings"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	var obj map[string]json.RawMessage
	if len(req.Settings) > maxSettings || json.Unmarshal(req.Settings, &obj) != nil || obj == nil {
		writeErr(w, http.StatusBadRequest, "settings must be a JSON object (max 16 KB)")
		return
	}
	body, _ := json.Marshal(obj) // compact, keys sorted
	doc, err := s.st.PutMemberSettings(r.Context(), member(r).Account, req.Rev, body)
	if errors.Is(err, store.ErrStale) {
		writeJSON(w, http.StatusConflict, doc)
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, doc)
}

// ---------- band profile ----------

func (s *server) getBand(w http.ResponseWriter, r *http.Request) {
	b, err := s.st.Band(r.Context(), member(r).Workspace.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, b)
}

func (s *server) patchBand(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name      *string `json:"name"`
		Bio       *string `json:"bio"`
		SecondLid *bool   `json:"second_lid"` // "Een tweede lid keurt goed"; off may answer 202 {pending}
		Kind      *string `json:"kind"`       // band or solo (Solo of duo, E95)
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.Name != nil {
		n := cleanName(*req.Name, 60)
		if n == "" {
			writeErr(w, http.StatusBadRequest, "name required")
			return
		}
		req.Name = &n
	}
	if req.Bio != nil {
		b := cleanBio(*req.Bio, 600)
		req.Bio = &b
		if s.bioQuotesSong(w, r, b) {
			return
		}
	}
	if req.Kind != nil && (*req.Kind == "" || !store.ValidBandKind(*req.Kind)) {
		writeErr(w, http.StatusBadRequest, "unknown kind")
		return
	}
	ws := member(r).Workspace.ID
	if req.Kind != nil {
		if err := s.st.SetBandKind(r.Context(), ws, *req.Kind); err != nil {
			serverErr(w, err)
			return
		}
		s.hub.publish(ws, liveEvent{Type: "changed", Topic: "band"})
	}
	if err := s.st.UpdateBand(r.Context(), ws, req.Name, req.Bio); err != nil {
		serverErr(w, err)
		return
	}
	if req.SecondLid != nil {
		pending, settled, err := s.st.SetSecondLid(r.Context(), member(r), *req.SecondLid)
		if err != nil {
			serverErr(w, err)
			return
		}
		for _, id := range settled {
			s.retier(r, id, false)
		}
		s.pingLids(r)
		s.hub.publish(member(r).Workspace.ID, liveEvent{Type: "changed", Topic: "band"})
		if pending {
			writeJSON(w, http.StatusAccepted, map[string]any{"pending": true})
			return
		}
	}
	s.getBand(w, r)
}

// putKlaarAfter: PUT /api/band/klaar-na {n}, how many rehearsal evenings
// make a song Klaar (M24; 0: only a gig). A lid's band setting; the song
// lists recompute their status on the next read, so everyone's list follows.
func (s *server) putKlaarAfter(w http.ResponseWriter, r *http.Request) {
	var req struct {
		N *int `json:"n"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.N == nil || *req.N < 0 || *req.N > store.KlaarAfterMax {
		writeErr(w, http.StatusBadRequest, "n out of range")
		return
	}
	m := member(r)
	if err := s.st.SetKlaarAfter(r.Context(), m.Workspace.ID, *req.N); err != nil {
		serverErr(w, err)
		return
	}
	s.hub.publish(m.Workspace.ID, liveEvent{Type: "changed", Topic: "songs", Path: "/api/songs", By: m.DisplayName, Client: clientID(r)})
	writeJSON(w, http.StatusOK, map[string]int{"n": *req.N})
}

// cleanBio keeps line breaks (at most one blank line in a row) but no other
// control characters, and at most max runes.
// bioQuotesSong refuses a band bio that holds a line of any of the band's
// songs (S89, AGENTS rule 1): the bio reaches the public band page, its
// press kit and the directory. It answers 400 {lyrics: true} and reports true.
func (s *server) bioQuotesSong(w http.ResponseWriter, r *http.Request, bio string) bool {
	if !s.quotesAnySong(r.Context(), member(r).Workspace.ID, bio) {
		return false
	}
	writeJSON(w, http.StatusBadRequest, map[string]any{"error": "no song text in the bio", "lyrics": true})
	return true
}

func cleanBio(s string, max int) string {
	s = strings.ReplaceAll(strings.ReplaceAll(s, "\r\n", "\n"), "\r", "\n")
	lines := strings.Split(s, "\n")
	for i, l := range lines {
		lines[i] = cleanName(l, max)
	}
	s = strings.TrimSpace(strings.Join(lines, "\n"))
	for strings.Contains(s, "\n\n\n") {
		s = strings.ReplaceAll(s, "\n\n\n", "\n\n")
	}
	if r := []rune(s); len(r) > max {
		s = strings.TrimSpace(string(r[:max]))
	}
	return s
}

func (s *server) putBandLogo(w http.ResponseWriter, r *http.Request) {
	b, mime, ok := readImage(w, r)
	if !ok {
		return
	}
	v, err := s.st.SetBandLogo(r.Context(), member(r).Workspace.ID, mime, b)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]int64{"logo": v})
}

func (s *server) deleteBandLogo(w http.ResponseWriter, r *http.Request) {
	if err := s.st.DeleteBandLogo(r.Context(), member(r).Workspace.ID); err != nil {
		serverErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) getBandLogo(w http.ResponseWriter, r *http.Request) {
	mime, b, v, err := s.st.BandLogo(r.Context(), member(r).Workspace.ID)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "no logo")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	serveImage(w, r, mime, b, v)
}

// ---------- the band's group photo ----------
//
// PUT /api/band/photo (lid): a picture like the logo (readImage), next to the
// logo on the band page and behind the same switch. Its metadata (location,
// camera, times) is stripped as for session photos (mediaimg.go) before it is
// stored. DELETE removes it; GET serves it to the band.

// stripPicture: the picture without its metadata (mediaimg.go), same format.
func stripPicture(b []byte, mime string) ([]byte, error) {
	switch mime {
	case "image/jpeg":
		var out bytes.Buffer
		if _, err := stripJPEG(bytes.NewReader(b), &out); err != nil {
			return nil, err
		}
		return out.Bytes(), nil
	case "image/png":
		var out bytes.Buffer
		if err := stripPNG(bytes.NewReader(b), &out); err != nil {
			return nil, err
		}
		return out.Bytes(), nil
	case "image/webp":
		return stripWebP(b)
	}
	return nil, errNotImage
}

func (s *server) putBandPhoto(w http.ResponseWriter, r *http.Request) {
	b, mime, ok := readImage(w, r)
	if !ok {
		return
	}
	clean, err := stripPicture(b, mime)
	if err != nil {
		writeErr(w, http.StatusUnsupportedMediaType, "PNG, JPEG or WebP only")
		return
	}
	v, err := s.st.SetBandPhoto(r.Context(), member(r).Workspace.ID, mime, clean)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]int64{"photo": v})
}

func (s *server) deleteBandPhoto(w http.ResponseWriter, r *http.Request) {
	if err := s.st.DeleteBandPhoto(r.Context(), member(r).Workspace.ID); err != nil {
		serverErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) getBandPhoto(w http.ResponseWriter, r *http.Request) {
	mime, b, v, err := s.st.BandPhoto(r.Context(), member(r).Workspace.ID)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "no photo")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	serveImage(w, r, mime, b, v)
}

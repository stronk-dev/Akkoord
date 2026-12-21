package server

import (
	"crypto/sha256"
	"encoding/json"
	"net/http"
	"regexp"

	"github.com/stronk-dev/akkoord/internal/store"
)

var captureToken = regexp.MustCompile(`^[A-Za-z0-9_-]{16,128}$`)

func (q *recReq) captureRequest() (*store.CaptureRequest, bool) {
	if q.Broadcast < 0 || q.Broadcast != 0 && (q.ClientID == "" || q.Event <= 0 || q.Kind != "" && q.Kind != store.KindSession || q.ContinuationOf != 0 || q.ContinuationClientID != "") {
		return nil, false
	}
	if q.ClientID == "" && q.ContinuationClientID == "" && q.Channels == 0 && q.ContinuationOf == 0 {
		return nil, true
	}
	if q.Parent != 0 || q.TakeOf != 0 || q.Kind != "" && q.Kind != store.KindSession && q.Kind != store.KindHome ||
		q.Channels < 0 || q.Channels > 64 || q.ContinuationOf < 0 {
		return nil, false
	}
	if q.ClientID == "" {
		return nil, q.ContinuationClientID == ""
	}
	if !captureToken.MatchString(q.ClientID) {
		return nil, false
	}
	// Keep the input list stable across server updates. Do not include
	// derived planner fields or the recording's eventual (smaller) size.
	b, _ := json.Marshal([]any{q.Name, q.Day, q.Part, q.Event, q.Setlist, q.Started, q.Kind, q.Song, q.Version, q.OwnWork, q.Size, q.Type, q.Channels, q.ContinuationOf, q.ContinuationClientID})
	c := &store.CaptureRequest{Token: sha256.Sum256([]byte(q.ClientID)), Fingerprint: sha256.Sum256(b)}
	if q.Broadcast != 0 {
		c.Broadcast = q.Broadcast
		b, _ = json.Marshal([]any{c.Fingerprint, q.Broadcast})
		c.Fingerprint = sha256.Sum256(b)
	}
	if q.ContinuationClientID != "" {
		if q.ContinuationOf != 0 || q.ContinuationClientID == q.ClientID || !captureToken.MatchString(q.ContinuationClientID) {
			return nil, false
		}
		prior := sha256.Sum256([]byte(q.ContinuationClientID))
		c.Prior = &prior
	}
	return c, true
}

// The capture ID is an additional precondition for resuming local audio.
// It never replaces membership, visibility, owner or revision checks.
func (s *server) checkCapture(w http.ResponseWriter, r *http.Request, rec store.Recording) bool {
	token := r.Header.Get("X-Akkoord-Capture")
	if token == "" {
		return true
	}
	m := member(r)
	if m.ID == rec.Uploader && captureToken.MatchString(token) {
		ok, err := s.st.CaptureBound(r.Context(), m, rec.ID, sha256.Sum256([]byte(token)))
		if err != nil {
			serverErr(w, err)
			return false
		}
		if ok {
			return true
		}
	}
	writeErr(w, http.StatusConflict, "recording does not match local draft")
	return false
}

// A continuation can reference an otherwise invisible private recording.
// Keep its link and the capture metadata in the uploader's view only.
func (s *server) captureView(rec store.Recording, viewer int64) recView {
	v := s.view(rec)
	if rec.Uploader == viewer && viewer != 0 {
		v.Channels = rec.InputChannels
		v.ContinuationOf = rec.ContinuationOf
	}
	return v
}

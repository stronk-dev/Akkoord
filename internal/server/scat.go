package server

import (
	"crypto/sha256"
	"encoding/binary"
	"errors"
	"net/http"
	"time"

	"github.com/stronk-dev/akkoord/internal/scat"
	"github.com/stronk-dev/akkoord/internal/store"
)

// shareSong creates a public scat link for a song: whoever holds it sees the
// chords and structure, never the lyrics. Body (optional): {"days": n}.
func (s *server) shareSong(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct{ Days int }
	if r.ContentLength != 0 && !readJSON(w, r, &req) {
		return
	}
	if req.Days < 0 || req.Days > 366 {
		writeErr(w, http.StatusBadRequest, "days out of range (0-366)")
		return
	}
	m := member(r)
	if _, err := s.st.Song(r.Context(), m.Workspace.ID, id); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeErr(w, http.StatusNotFound, "not found")
			return
		}
		serverErr(w, err)
		return
	}
	l := store.ShareLink{WorkspaceID: m.Workspace.ID, Kind: "song", TargetID: id, Rights: "public-scat"}
	if req.Days > 0 {
		l.Expires = time.Now().Add(time.Duration(req.Days) * 24 * time.Hour).Unix()
	}
	link, err := s.st.CreateShareLink(r.Context(), l, m.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"token": link.Token, "ref": link.Ref, "path": "/s/" + link.Token, "expires": l.Expires})
}

// scatSeed: random per link and unknown to link holders (the ref is never
// given to them), so the scat can't be predicted from candidate lyrics.
func scatSeed(ref string) uint64 {
	h := sha256.Sum256([]byte("akkoord scat\x00" + ref))
	return binary.LittleEndian.Uint64(h[:8])
}

// sharedScat answers a public scat link: the song's scat text, rendered now
// from the current head (so it follows edits), its metadata and grips. The
// real body never leaves this function.
func (s *server) sharedScat(w http.ResponseWriter, r *http.Request, l store.ShareLink) {
	if l.Rights != "public-scat" {
		writeErr(w, http.StatusNotFound, "link invalid or expired")
		return
	}
	d, err := s.st.Song(r.Context(), l.WorkspaceID, l.TargetID)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "link invalid or expired")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	chords := []Grip{}
	if d.Sheet != nil {
		if c, ok := sheetOut(*d.Sheet)["chords"].([]Grip); ok {
			chords = c
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"kind": "scat", "title": d.Title, "artist": d.Artist, "key": d.Key, "capo": d.Capo,
		"body": scat.Render(d.Body, scatSeed(l.Ref)), "chords": chords, "expires": l.Expires,
	})
}

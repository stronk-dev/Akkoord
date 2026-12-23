package server

import (
	"context"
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
	var req struct {
		Days    int
		Version int64 // a version of the song (0: the Bandversie, following it)
	}
	if r.ContentLength != 0 && !readJSON(w, r, &req) {
		return
	}
	if req.Days < 0 || req.Days > 366 {
		writeErr(w, http.StatusBadRequest, "days out of range (0-366)")
		return
	}
	m := member(r)
	if d, err := s.st.Song(r.Context(), m.Workspace.ID, id); err != nil || d.VersionOf != 0 {
		if err == nil || errors.Is(err, store.ErrNotFound) {
			writeErr(w, http.StatusNotFound, "not found")
			return
		}
		serverErr(w, err)
		return
	}
	l := store.ShareLink{WorkspaceID: m.Workspace.ID, Kind: "song", TargetID: id, Rights: "public-scat"}
	if req.Version != 0 {
		if v, err := s.st.Song(r.Context(), m.Workspace.ID, req.Version); err != nil || v.VersionOf != id {
			writeErr(w, http.StatusBadRequest, "unknown version")
			return
		}
		l.Version = req.Version
	}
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
	if err == nil && d.VersionOf != 0 {
		err = store.ErrNotFound // a song that became a version links through its song
	}
	if l.Version != 0 && err == nil {
		// A pinned version, while it is one of this song; else the Bandversie.
		if v, verr := s.st.Song(r.Context(), l.WorkspaceID, l.Version); verr == nil && v.VersionOf == l.TargetID {
			d = v
		}
	}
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
	out := map[string]any{
		"kind": "scat", "title": d.Title, "artist": d.Artist, "key": d.Key, "capo": d.Capo,
		"body": scat.Render(d.Body, scatSeed(l.Ref)), "chords": chords, "expires": l.Expires,
	}
	// Who shared it and where to go next: the band's name, and its public
	// page only while that page is open to anyone.
	if name, err := s.st.BandNameOf(r.Context(), l.WorkspaceID); err == nil {
		out["band"] = name
	}
	if page := s.publicBandPath(r.Context(), l.WorkspaceID); page != "" {
		out["bandPage"] = page
	}
	writeJSON(w, http.StatusOK, out)
}

// publicBandPath: "/p/{slug}" while the band's public page opens for anyone
// (visiblePublicBand), else "".
func (s *server) publicBandPath(ctx context.Context, ws int64) string {
	p, err := s.st.BandPageOf(ctx, ws)
	if err != nil || p.Public.Slug == "" {
		return ""
	}
	if id, _, ok := s.visiblePublicBand(ctx, p.Public.Slug); !ok || id != ws {
		return ""
	}
	return "/p/" + p.Public.Slug
}

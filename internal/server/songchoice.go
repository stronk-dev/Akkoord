package server

import (
	"encoding/json"
	"errors"
	"net/http"
	"sort"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Deel dit nummer (docs/UX.md, "Samen"): one member puts a band song on the
// screens of everyone in the band who has Akkoord open, without a session.
// Nobody follows afterwards; each device reads on its own. The server checks
// that the song (and the version, when one is given) is the band's, sends
// only its id, version and title, and tells the sender who it reached.
type songChoice struct {
	Kind    string `json:"kind"`
	Song    int64  `json:"song"`
	Version int64  `json:"version,omitempty"`
	Title   string `json:"title,omitempty"`
}

// relaySongChoice handles a relay of kind "song-share" (livePost). It answers
// {members: [names], devices: n}: the other members with a visible page in
// this band, and how many other pages of the sender's own (a tablet on the
// stand while sharing from a phone).
func (s *server) relaySongChoice(w http.ResponseWriter, r *http.Request, m store.Member, client string, raw json.RawMessage) {
	var in songChoice
	if json.Unmarshal(raw, &in) != nil || in.Song <= 0 || in.Version < 0 {
		writeErr(w, http.StatusBadRequest, "song share")
		return
	}
	ws := m.Workspace.ID
	d, err := s.st.Song(r.Context(), ws, in.Song)
	if err == nil && d.VersionOf != 0 { // a version is shared through its song
		err = store.ErrNotFound
	}
	if err == nil && in.Version != 0 {
		var v store.SongDoc
		if v, err = s.st.Song(r.Context(), ws, in.Version); err == nil && v.VersionOf != in.Song {
			err = store.ErrNotFound
		}
	}
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	out := songChoice{Song: in.Song, Version: in.Version, Title: d.Title}
	data, _ := json.Marshal(out)
	s.hub.publish(ws, liveEvent{Type: "relay", Topic: "song-share", By: m.DisplayName, Member: m.ID, Client: client, Data: data})
	names, own := s.streams.reached(ws, m.ID, client)
	writeJSON(w, http.StatusOK, map[string]any{"members": names, "devices": own, "title": d.Title})
}

// reached lists who in band ws has a visible page that hears relays, other
// than the sending page: the other members' names (sorted, once each) and
// the number of the sender's own other pages.
func (h *hub) reached(ws, sender int64, client string) ([]string, int) {
	h.mu.RLock()
	defer h.mu.RUnlock()
	seen := map[int64]bool{}
	names := []string{}
	own := 0
	for c := range h.byWS[ws] {
		if c.bg || !store.Full(c.tier) || (client != "" && c.pres.Client == client) {
			continue
		}
		if c.pres.Member == sender {
			own++
			continue
		}
		if !seen[c.pres.Member] {
			seen[c.pres.Member] = true
			names = append(names, c.pres.Name)
		}
	}
	sort.Strings(names)
	return names, own
}

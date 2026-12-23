package server

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/stronk-dev/akkoord/internal/scat"
	"github.com/stronk-dev/akkoord/internal/store"
)

// Spaces shared between bands on this server, the opt-in directory,
// connection requests and blocks (DESIGN §10.3). Every endpoint checks that
// the member's band is in the space; band data is only reachable through a
// space item that a member posted there, and a shared song's text only ever
// leaves as scat made here.

func (s *server) spaceRoutes(mux *http.ServeMux, limits *attempts) {
	mux.Handle("GET /api/spaces", s.auth(s.listSpaces))
	mux.Handle("POST /api/spaces", s.auth(s.createSpace))
	mux.Handle("GET /api/spaces/{id}", s.auth(s.getSpace))
	mux.Handle("PUT /api/spaces/{id}", s.auth(s.renameSpace))
	mux.Handle("POST /api/spaces/{id}/leave", s.auth(s.leaveSpace))
	mux.Handle("POST /api/spaces/{id}/invites", s.auth(s.inviteSpace))
	mux.Handle("GET /api/spaces/{id}/items/{item}", s.auth(s.getSpaceItem))
	mux.Handle("DELETE /api/spaces/{id}/items/{item}", s.auth(s.removeSpaceItem))
	mux.Handle("POST /api/spaces/{id}/items/{item}/conv", s.auth(s.spaceItemConv))
	mux.Handle("GET /api/spaces/{id}/items/{item}/audio", s.auth(s.spaceItemAudio))
	mux.Handle("GET /api/space-invites/{token}", s.auth(limits.limit(s.lookupSpaceInvite)))
	mux.Handle("POST /api/space-invites/{token}", s.auth(limits.limit(s.acceptSpaceInvite)))
	mux.Handle("GET /api/directory", s.auth(s.directory))
	mux.Handle("GET /api/directory/profile", s.auth(s.getProfile))
	mux.Handle("GET /api/directory/{id}", s.auth(s.getBandCard))
	mux.Handle("PUT /api/directory/profile", s.auth(s.putProfile))
	mux.Handle("GET /api/connections", s.auth(s.listConnections))
	mux.Handle("POST /api/connections", s.auth(s.requestConnection))
	mux.Handle("POST /api/connections/{id}", s.auth(s.decideConnection))
	mux.Handle("GET /api/blocks", s.auth(s.listBlocks))
	mux.Handle("POST /api/blocks", s.auth(s.block))
	mux.Handle("DELETE /api/blocks/{id}", s.auth(s.unblock))
}

// pingSpace tells every band in a space that it changed.
func (s *server) pingSpace(r *http.Request, space int64, extra ...int64) {
	m := member(r)
	ev := liveEvent{Type: "changed", Topic: "spaces", Path: "/api/spaces/" + strconv.FormatInt(space, 10), By: m.DisplayName, Member: m.ID, Client: clientID(r)}
	bands, _ := s.st.SpaceBands(r.Context(), space)
	for _, b := range append(bands, extra...) {
		s.hub.publish(b, ev)
	}
}

func (s *server) listSpaces(w http.ResponseWriter, r *http.Request) {
	sps, err := s.st.Spaces(r.Context(), member(r))
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, sps)
}

func (s *server) createSpace(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name string `json:"name"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	name := cleanName(req.Name, 80)
	if name == "" {
		writeErr(w, http.StatusBadRequest, "name required")
		return
	}
	sp, err := s.st.CreateSpace(r.Context(), member(r), name)
	if err != nil {
		serverErr(w, err)
		return
	}
	s.pingSpace(r, sp.ID)
	writeJSON(w, http.StatusCreated, sp)
}

// getSpace: the space, its bands (with who accepted) and its shared items.
func (s *server) getSpace(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	m := member(r)
	sp, err := s.st.Space(r.Context(), m, id)
	if err != nil {
		storeErr(w, err)
		return
	}
	items, err := s.st.SpaceItems(r.Context(), m, id)
	if err != nil {
		storeErr(w, err)
		return
	}
	out := make([]map[string]any, 0, len(items))
	for _, it := range items {
		c := s.spaceCard(r, id, storedCard{Kind: it.Kind, Item: it.ID})
		c["shared_by"], c["created_at"], c["copyable"] = it.SharedBy, it.CreatedAt, it.Copyable
		if it.Kind == "song" {
			c["with_lyrics"] = it.WithLyrics
		}
		out = append(out, c)
	}
	writeJSON(w, http.StatusOK, map[string]any{"space": sp, "items": out})
}

func (s *server) renameSpace(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Name string `json:"name"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	name := cleanName(req.Name, 80)
	if name == "" {
		writeErr(w, http.StatusBadRequest, "name required")
		return
	}
	sp, err := s.st.RenameSpace(r.Context(), member(r), id, name)
	if err != nil {
		storeErr(w, err)
		return
	}
	s.pingSpace(r, id)
	writeJSON(w, http.StatusOK, sp)
}

// leaveSpace: the member's band leaves; its shared items go with it.
func (s *server) leaveSpace(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	bands, _ := s.st.SpaceBands(r.Context(), id)
	if err := s.st.LeaveSpace(r.Context(), member(r), id); err != nil {
		storeErr(w, err)
		return
	}
	m := member(r)
	ev := liveEvent{Type: "changed", Topic: "spaces", Path: "/api/spaces/" + strconv.FormatInt(id, 10), By: m.DisplayName, Member: m.ID, Client: clientID(r)}
	for _, b := range bands {
		s.hub.publish(b, ev)
	}
	w.WriteHeader(http.StatusNoContent)
}

// inviteSpace: a single-use link another band's member opens to join.
func (s *server) inviteSpace(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	tok, exp, err := s.st.CreateSpaceInvite(r.Context(), member(r), id)
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"token": tok, "path": "/ruimte/" + tok, "expires": exp})
}

func (s *server) lookupSpaceInvite(w http.ResponseWriter, r *http.Request) {
	in, err := s.st.LookupSpaceInvite(r.Context(), member(r), r.PathValue("token"))
	if err != nil {
		writeErr(w, http.StatusNotFound, "link invalid or expired")
		return
	}
	writeJSON(w, http.StatusOK, in)
}

// acceptSpaceInvite: the member accepts on behalf of their band (recorded).
func (s *server) acceptSpaceInvite(w http.ResponseWriter, r *http.Request) {
	in, err := s.st.LookupSpaceInvite(r.Context(), member(r), r.PathValue("token"))
	if err != nil {
		writeErr(w, http.StatusNotFound, "link invalid or expired")
		return
	}
	if in.Member {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "already in it", "space": in.Space})
		return
	}
	sp, err := s.st.AcceptSpaceInvite(r.Context(), member(r), r.PathValue("token"))
	if err != nil {
		writeErr(w, http.StatusNotFound, "link invalid or expired")
		return
	}
	s.pingSpace(r, sp.ID)
	var ids []int64
	for _, b := range sp.Bands {
		if !b.Mine {
			ms, _ := s.st.Members(r.Context(), b.ID)
			for _, mm := range ms {
				ids = append(ids, mm.ID)
			}
		}
	}
	s.pingNotices(r, ids)
	writeJSON(w, http.StatusOK, sp)
}

// spaceItem loads {id}/{item} for the member (404 unless shared and visible).
func (s *server) spaceItem(w http.ResponseWriter, r *http.Request) (store.SpaceItem, bool) {
	id, ok := pathID(w, r)
	if !ok {
		return store.SpaceItem{}, false
	}
	item, err := strconv.ParseInt(r.PathValue("item"), 10, 64)
	if err != nil || item <= 0 {
		writeErr(w, http.StatusNotFound, "not found")
		return store.SpaceItem{}, false
	}
	it, err := s.st.SpaceItem(r.Context(), member(r), id, item)
	if err != nil {
		writeErr(w, http.StatusNotFound, "not found")
		return it, false
	}
	return it, true
}

// getSpaceItem: what a shared item shows to the bands of the space. A song is
// scat (seeded per share, the seed never leaves the server), chords and
// structure; never its text.
func (s *server) getSpaceItem(w http.ResponseWriter, r *http.Request) {
	it, ok := s.spaceItem(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	card := s.spaceCard(r, it.Space, storedCard{Kind: it.Kind, Item: it.ID})
	if card["gone"] == true {
		writeErr(w, http.StatusNotFound, "not shared anymore")
		return
	}
	switch it.Kind {
	case "song":
		d, err := s.st.Song(ctx, it.Band, it.Ref)
		if err != nil {
			writeErr(w, http.StatusNotFound, "not found")
			return
		}
		chords := []Grip{}
		if d.Sheet != nil {
			if c, ok := sheetOut(*d.Sheet)["chords"].([]Grip); ok {
				chords = c
			}
		}
		writeJSON(w, http.StatusOK, map[string]any{"kind": "scat", "title": d.Title, "artist": d.Artist, "key": d.Key, "capo": d.Capo,
			"body": scat.Render(d.Body, scatSeed("space\x00"+it.Seed)), "chords": chords, "band": it.BandName, "copyable": it.Copyable && !it.Mine, "with_lyrics": d.OwnWork()})
	case "setlist":
		sl, err := s.st.Setlist(ctx, it.Band, it.Ref)
		if err != nil {
			writeErr(w, http.StatusNotFound, "not found")
			return
		}
		card["songs"] = s.setlistSongs(ctx, it.Band, sl)
		writeJSON(w, http.StatusOK, card)
	default:
		writeJSON(w, http.StatusOK, card)
	}
}

func (s *server) removeSpaceItem(w http.ResponseWriter, r *http.Request) {
	it, ok := s.spaceItem(w, r)
	if !ok {
		return
	}
	if err := s.st.RemoveSpaceItem(r.Context(), member(r), it.Space, it.ID); err != nil {
		storeErr(w, err)
		return
	}
	s.pingSpace(r, it.Space)
	w.WriteHeader(http.StatusNoContent)
}

// spaceItemConv finds or starts the space's conversation about an item.
func (s *server) spaceItemConv(w http.ResponseWriter, r *http.Request) {
	it, ok := s.spaceItem(w, r)
	if !ok {
		return
	}
	card := s.spaceCard(r, it.Space, storedCard{Kind: it.Kind, Item: it.ID})
	title, _ := card["title"].(string)
	if title == "" {
		title = "Gedeeld"
	}
	c, err := s.st.SpaceItemConv(r.Context(), member(r), it.Space, it.ID, title)
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, c)
}

// spaceItemAudio streams a recording shared into a space, to members of the
// space's bands only, while the share stands and its sharer may still see it.
// The band's own /api/recordings endpoints stay band-only.
func (s *server) spaceItemAudio(w http.ResponseWriter, r *http.Request) {
	it, ok := s.spaceItem(w, r)
	if !ok {
		return
	}
	if it.Kind != "recording" || s.recDir == "" {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	rec, ok := s.sharedRecording(r.Context(), it)
	if !ok {
		writeErr(w, http.StatusNotFound, "not shared anymore")
		return
	}
	s.serveTakeFile(w, r, rec)
}

// ---------- directory ----------

func (s *server) directory(w http.ResponseWriter, r *http.Request) {
	ps, err := s.st.Directory(r.Context(), member(r))
	if err != nil {
		serverErr(w, err)
		return
	}
	// Volgen on the row (following.go): only the viewer's own, never a count.
	follows, _ := s.st.Follows(r.Context(), member(r).Account)
	for i := range ps {
		ps[i].Followed = follows[ps[i].Band]
	}
	writeJSON(w, http.StatusOK, ps)
}

func (s *server) getProfile(w http.ResponseWriter, r *http.Request) {
	p, err := s.st.BandProfile(r.Context(), member(r).Workspace.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, p)
}

// getBandCard: another band's profile page (/scene/bands/{id}), with how the
// two bands stand (none | sent | received | connected | blocked).
func (s *server) getBandCard(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	p, err := s.st.BandCard(r.Context(), member(r), id)
	if err != nil {
		storeErr(w, err)
		return
	}
	// The band page (bandpage.go) for a band that listed itself or shares a space.
	out := s.bandCardOut(r, p, pageVisible(p))
	if p.State != "own" { // Volgen (following.go): private, never a count
		follows, _ := s.st.Follows(r.Context(), member(r).Account)
		out["followed"] = follows[id]
	}
	writeJSON(w, http.StatusOK, out)
}

// putProfile: the band's directory entry (off by default).
func (s *server) putProfile(w http.ResponseWriter, r *http.Request) {
	var req store.Profile
	if !readJSON(w, r, &req) {
		return
	}
	about, _ := cleanText(req.About, 400)
	p := store.Profile{Listed: req.Listed, UseProfile: req.UseProfile, City: cleanName(req.City, 60), Style: cleanName(req.Style, 60), About: about}
	if p.UseProfile {
		// Only the shared profile editor can change the town. The guide
		// cannot write to the public bio or a booking preference.
		p.City, p.Style, p.About = "", "", ""
	}
	out, err := s.st.SaveBandProfile(r.Context(), member(r).Workspace.ID, p)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

// ---------- connections ----------

func (s *server) listConnections(w http.ResponseWriter, r *http.Request) {
	cs, err := s.st.Connections(r.Context(), member(r))
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, cs)
}

// requestConnection: {band, note} to a band listed in the directory.
func (s *server) requestConnection(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Band int64  `json:"band"`
		Note string `json:"note"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	note, _ := cleanText(req.Note, 400)
	m := member(r)
	if !s.st.BeheerBand(r.Context(), req.Band) && !s.allowSocialText(w, r, note) { // trust.go: frozen, or a link on probation (never toward beheer)
		return
	}
	if !s.allowPost(w, m) {
		return
	}
	c, err := s.st.RequestConnection(r.Context(), m, req.Band, note)
	if errors.Is(err, store.ErrConflict) {
		writeErr(w, http.StatusConflict, "already asked or connected")
		return
	}
	if err != nil {
		storeErr(w, err)
		return
	}
	ms, _ := s.st.Members(r.Context(), req.Band)
	ids := make([]int64, 0, len(ms))
	for _, mm := range ms {
		ids = append(ids, mm.ID)
	}
	s.pingNotices(r, ids)
	s.hub.publish(req.Band, liveEvent{Type: "changed", Topic: "spaces", Client: clientID(r)})
	writeJSON(w, http.StatusCreated, c)
}

// decideConnection: {accept}. Accepting (the asked band) makes a space for both.
func (s *server) decideConnection(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Accept bool `json:"accept"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	c, err := s.st.DecideConnection(r.Context(), member(r), id, req.Accept)
	if errors.Is(err, store.ErrConflict) {
		writeErr(w, http.StatusConflict, "already decided")
		return
	}
	if err != nil {
		storeErr(w, err)
		return
	}
	ev := liveEvent{Type: "changed", Topic: "spaces", Client: clientID(r)}
	s.hub.publish(c.From, ev)
	s.hub.publish(c.To, ev)
	if c.Space != 0 {
		ms, _ := s.st.Members(r.Context(), c.From)
		ids := []int64{}
		for _, mm := range ms {
			ids = append(ids, mm.ID)
		}
		s.pingNotices(r, ids)
	}
	writeJSON(w, http.StatusOK, c)
}

// ---------- blocks ----------

func (s *server) listBlocks(w http.ResponseWriter, r *http.Request) {
	bs, err := s.st.Blocks(r.Context(), member(r))
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, bs)
}

// block: {band}. Also leaves every space shared with that band.
func (s *server) block(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Band int64 `json:"band"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if err := s.st.Block(r.Context(), member(r), req.Band); err != nil {
		storeErr(w, err)
		return
	}
	ev := liveEvent{Type: "changed", Topic: "spaces", Client: clientID(r)}
	s.hub.publish(member(r).Workspace.ID, ev)
	s.hub.publish(req.Band, ev)
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) unblock(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	if err := s.st.Unblock(r.Context(), member(r), id); err != nil {
		serverErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

package server

import (
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/stronk-dev/akkoord/internal/store"
)

const maxSongBytes = 200 << 10

func validSongBody(w http.ResponseWriter, body string) bool {
	if len(body) > maxSongBytes || !utf8.ValidString(body) {
		writeErr(w, http.StatusBadRequest, "song text too large or not UTF-8")
		return false
	}
	return true
}

// listSongs: the band's repertoire, every status but Niet meer (what the
// pickers offer); archived=1: only the songs on Niet meer; all=1: every song
// in Liedjes.
func (s *server) listSongs(w http.ResponseWriter, r *http.Request) {
	ws := member(r).Workspace.ID
	why := s.syncStatus(r, ws)
	var out []store.SongInfo
	var err error
	if r.URL.Query().Get("all") == "1" {
		out, err = s.st.AllSongs(r.Context(), ws)
	} else {
		out, err = s.st.Songs(r.Context(), ws, r.URL.Query().Get("archived") == "1")
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	for i := range out {
		out[i].StatusFrom = why.of(out[i].ID)
	}
	writeJSON(w, http.StatusOK, out)
}

// statusWhy: the band's derived statuses, synced on read (store/songstatus.go).
type statusWhy map[int64]store.StatusWhy

func (w statusWhy) of(id int64) *store.StatusWhy {
	if x, ok := w[id]; ok {
		return &x
	}
	return nil
}

// syncStatus brings the band's derived song statuses up to date. A failure
// leaves the stored statuses as they are (reads keep working).
func (s *server) syncStatus(r *http.Request, ws int64) statusWhy {
	why, err := s.st.SyncSongStatus(r.Context(), ws, time.Now().Format(time.DateOnly))
	if err != nil {
		slog.Warn("song status sync", "band", ws, "err", err)
	}
	return why
}

func (s *server) createSong(w http.ResponseWriter, r *http.Request) {
	var req struct {
		IfNew bool   `json:"if_new"`
		Body  string `json:"body"`
	}
	if !readJSON(w, r, &req) || !validSongBody(w, req.Body) {
		return
	}
	m := member(r)
	create := s.st.CreateSong
	if req.IfNew {
		if store.ExtractMeta(req.Body).Title == "" {
			writeErr(w, 400, "title")
			return
		}
		create = s.st.CreateUnlistedSong
	}
	d, err := create(r.Context(), m.Workspace.ID, m.ID, req.Body)
	if errors.Is(err, store.ErrConflict) {
		writeJSON(w, 409, map[string]int64{"existing": d.ID})
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, songOut(d))
}

func (s *server) getSong(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	ws := member(r).Workspace.ID
	why := s.syncStatus(r, ws)
	d, err := s.st.Song(r.Context(), ws, id)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	d.StatusFrom = why.of(d.ID)
	writeJSON(w, http.StatusOK, songOut(d))
}

func validAttribution(w http.ResponseWriter, a *store.SongWork) bool {
	if a == nil {
		return true
	}
	a.Makers = strings.Join(strings.Fields(a.Makers), " ")
	if (a.Work != "" && a.Work != "own" && a.Work != "cover") || utf8.RuneCountInString(a.Makers) > 200 || (a.Work == "" && a.Makers != "") {
		writeErr(w, http.StatusBadRequest, "invalid attribution")
		return false
	}
	return true
}

// putSong saves a new revision on top of base (the head revision the client
// edited). With sheet, the grips are saved in the same revision (id 0
// creates the song's grepenset). A stale base or sheet rev answers 409 with
// the current document; nothing is written.
func (s *server) putSong(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Body       string `json:"body"`
		Base       int64  `json:"base"`
		Checkpoint bool   `json:"checkpoint"`
		*store.SongWork
		Kind  string `json:"kind"`
		Label string `json:"label"`
		Sheet *struct {
			ID     int64  `json:"id"`
			Rev    int64  `json:"rev"`
			Chords []Grip `json:"chords"`
		} `json:"sheet"`
	}
	if !readJSON(w, r, &req) || !validSongBody(w, req.Body) {
		return
	}
	if req.Kind != "" && !slices.Contains(store.RevisionKinds, req.Kind) {
		writeErr(w, http.StatusBadRequest, "unknown kind")
		return
	}
	m := member(r)
	if !validAttribution(w, req.SongWork) {
		return
	}
	e := store.Edit{Attribution: req.SongWork, Body: req.Body, Checkpoint: req.Checkpoint, Kind: req.Kind, Label: req.Label}
	if sh := req.Sheet; sh != nil {
		_, body, msg := (&sheetReq{Chords: sh.Chords}).validate()
		if msg != "" {
			writeErr(w, http.StatusBadRequest, msg)
			return
		}
		e.Sheet = &store.Sheet{ID: sh.ID, Rev: sh.Rev, Body: body}
	}
	d, err := s.st.SaveSongEdit(r.Context(), m.Workspace.ID, id, req.Base, m.ID, e)
	writeSave(w, d, err, nil)
}

// writeSave answers a song save: 409 with the current document on a stale
// base, else the saved one (plus extra fields).
func writeSave(w http.ResponseWriter, d store.SongDoc, err error, extra map[string]any) {
	switch {
	case errors.Is(err, store.ErrStale):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "stale", "current": songOut(d)})
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not found")
	case err != nil:
		serverErr(w, err)
	default:
		out := songOut(d)
		for k, v := range extra {
			out[k] = v
		}
		writeJSON(w, http.StatusOK, out)
	}
}

// restoreRevision saves an old revision, text and grips, as the new head on
// top of base: a "restore" revision with a label. Revisions from before the
// grips were kept restore the text only ("grips_known": false).
func (s *server) restoreRevision(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	rid, err := strconv.ParseInt(r.PathValue("rid"), 10, 64)
	if err != nil {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	var req struct {
		Base  int64  `json:"base"`
		Label string `json:"label"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	m := member(r)
	d, known, err := s.st.RestoreRevision(r.Context(), m.Workspace.ID, id, rid, req.Base, m.ID, req.Label)
	writeSave(w, d, err, map[string]any{"grips_known": known})
}

func (s *server) deleteSong(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	// Gone, never there or another band's: one 404 (UX §4an); the client
	// treats it as already deleted.
	if err := s.st.DeleteSong(r.Context(), member(r).Workspace.ID, id); err != nil {
		storeErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) listRevisions(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	if _, err := s.st.Song(r.Context(), member(r).Workspace.ID, id); errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not found") // another band's song: no empty history either
		return
	}
	out, err := s.st.Revisions(r.Context(), member(r).Workspace.ID, id)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *server) getRevision(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	rid, err := strconv.ParseInt(r.PathValue("rid"), 10, 64)
	if err != nil {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	d, err := s.st.RevisionAt(r.Context(), member(r).Workspace.ID, id, rid)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	// chords: the grips of that time; null when unknown (before migration 0046).
	var chords any
	if d.Sheet != nil {
		var b sheetBody
		json.Unmarshal(d.Sheet, &b)
		if b.Chords == nil {
			b.Chords = []Grip{}
		}
		chords = b.Chords
	}
	writeJSON(w, http.StatusOK, map[string]any{"id": rid, "body": d.Body, "chords": chords, "kind": d.Kind, "label": d.Label,
		"author": d.Author, "created_at": d.CreatedAt, "parent_id": d.ParentID})
}

// songOut flattens the embedded sheet like the sheets API does.
func songOut(d store.SongDoc) map[string]any {
	b, _ := json.Marshal(d)
	var m map[string]any
	json.Unmarshal(b, &m)
	if d.Sheet != nil {
		m["sheet"] = sheetOut(*d.Sheet)
	}
	return m
}

func (s *server) patchSong(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Status string `json:"status"`
		Base   int64  `json:"base"`
		*store.SongWork
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.SongWork != nil {
		if !validAttribution(w, req.SongWork) {
			return
		}
		if req.Status != "" {
			writeErr(w, 400, "separate status change required")
			return
		}
		m := member(r)
		d, err := s.st.SaveSongEdit(r.Context(), m.Workspace.ID, id, req.Base, m.ID, store.Edit{Attribution: req.SongWork, MetadataOnly: true})
		writeSave(w, d, err, nil)
		return
	}
	m := member(r)
	ws := m.Workspace.ID
	// "auto": the chip's Automatisch hands the status back to the facts.
	if req.Status == "auto" {
		if err := s.st.SetStatusAuto(r.Context(), ws, id); err != nil {
			if errors.Is(err, store.ErrNotFound) {
				writeErr(w, http.StatusNotFound, "not found")
				return
			}
			serverErr(w, err)
			return
		}
		s.writeSongStatus(w, r, ws, id)
		return
	}
	if !slices.Contains(store.Statuses, req.Status) {
		writeErr(w, http.StatusBadRequest, "unknown status")
		return
	}
	// The status is the Kiezen decision too (store/kiezen.go): suggestie
	// gives the song its proposal, leaving it settles that proposal.
	conv, err := s.st.ChangeSongStatus(r.Context(), m, id, req.Status)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeErr(w, http.StatusNotFound, "not found")
			return
		}
		serverErr(w, err)
		return
	}
	if conv != 0 {
		if c, err := s.st.Conv(r.Context(), m, conv); err == nil {
			s.pingConv(r, c)
		}
	}
	s.writeSongStatus(w, r, ws, id)
}

// writeSongStatus answers a status change with the song as it now stands:
// synced, so a choice the facts agree with reads as derived at once.
func (s *server) writeSongStatus(w http.ResponseWriter, r *http.Request, ws, id int64) {
	why := s.syncStatus(r, ws)
	d, err := s.st.Song(r.Context(), ws, id)
	if err != nil {
		serverErr(w, err)
		return
	}
	d.StatusFrom = why.of(d.ID)
	writeJSON(w, http.StatusOK, songOut(d))
}

// songProposal: the song's Kiezen conversation (its open proposal to add),
// started now for a song on Suggestie that has none yet. Lids only.
func (s *server) songProposal(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	m := member(r)
	c, created, err := s.st.EnsureProposal(r.Context(), m, id)
	switch {
	case errors.Is(err, store.ErrConflict):
		writeErr(w, http.StatusConflict, "not a suggestie")
		return
	case err != nil:
		storeErr(w, err)
		return
	}
	if created {
		s.pingConv(r, c)
		writeJSON(w, http.StatusCreated, c)
		return
	}
	writeJSON(w, http.StatusOK, c)
}

// getMyView: the member's own view of a song (Bekijken): {semis, capo}.
func (s *server) getMyView(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	m := member(r)
	v, err := s.st.MySongView(r.Context(), m.Workspace.ID, m.ID, id)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

// putMyView stores the member's own view of a song; {semis: 0} clears it.
// Nobody else sees it and the song itself never changes.
func (s *server) putMyView(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req store.SongView
	if !readJSON(w, r, &req) {
		return
	}
	if req.Semis < -11 || req.Semis > 11 || (req.Capo != nil && (*req.Capo < 0 || *req.Capo > 12)) {
		writeErr(w, http.StatusBadRequest, "semis -11..11, capo 0..12")
		return
	}
	req.Song = 0
	m := member(r)
	err := s.st.SetMySongView(r.Context(), m.Workspace.ID, m.ID, id, req)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, req)
}

// listMySounds: the member's own keys sounds per band cue in this band (W80); nobody else's.
func (s *server) listMySounds(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	out, err := s.st.MyOwnSounds(r.Context(), m.Workspace.ID, m.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

// putMySound stores the member's own sound for a band cue of a song
// ({cue, patch, all}; an empty patch removes it): with all, for that word in
// all their songs of this band (M68), else for this song only, overriding the
// word's. The song never changes.
func (s *server) putMySound(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Cue   string `json:"cue"`
		Patch string `json:"patch"`
		All   bool   `json:"all"` // for this word in all my songs (M68); this song's own value goes
	}
	if !readJSON(w, r, &req) {
		return
	}
	m := member(r)
	var out store.OwnSound
	var err error
	if req.All {
		out, err = s.st.SetMyWordSound(r.Context(), m.Workspace.ID, m.ID, id, req.Cue, req.Patch)
	} else {
		out, err = s.st.SetMyOwnSound(r.Context(), m.Workspace.ID, m.ID, id, req.Cue, req.Patch)
	}
	switch {
	case errors.Is(err, store.ErrBadSound):
		writeErr(w, http.StatusBadRequest, err.Error())
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not found")
	case err != nil:
		serverErr(w, err)
	default:
		writeJSON(w, http.StatusOK, out)
	}
}

// listMyViews: all of the member's song views in this band (setlists add them on stage).
func (s *server) listMyViews(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	out, err := s.st.MySongViews(r.Context(), m.Workspace.ID, m.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

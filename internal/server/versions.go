package server

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Song versions (DESIGN §4b, store/versions.go). A version is read and saved
// like a song, by its own id (GET/PUT /api/songs/{version}, revisions,
// restore, sheet); a song's id reads and saves its Bandversie.
//
//	GET    /api/songs/{id}/versions                  {versions, band, merges}
//	POST   /api/songs/{id}/versions {from, base, name}  Nieuwe versie: 201 the version; 409 stale base
//	PUT    /api/songs/{id}/band {version, base, retire}  Maak dit de bandversie; 409 when base is no longer the Bandversie
//	PATCH  /api/songs/{id}/versions/{vid} {name?, old?}  rename, Oude versies (or back)
//	DELETE /api/songs/{id}/versions/{vid}[?confirm=1] a lid; never the Bandversie; 409 {sets} while a set pins it, unless confirmed
//	GET    /api/songs/{id}/merge?with={other}        Samenvoegen als versies: what moves
//	POST   /api/songs/{id}/merge {with, into_name, from_name}  {id, version, counts}
//	POST   /api/merges/{mid}/undo                    split it back: {song, from}

// rootSong answers song id of the member's band when it is a song (not a version).
func (s *server) rootSong(w http.ResponseWriter, r *http.Request) (store.SongDoc, bool) {
	id, ok := pathID(w, r)
	if !ok {
		return store.SongDoc{}, false
	}
	d, err := s.st.Song(r.Context(), member(r).Workspace.ID, id)
	if errors.Is(err, store.ErrNotFound) || err == nil && d.VersionOf != 0 {
		writeErr(w, http.StatusNotFound, "not found")
		return d, false
	}
	if err != nil {
		serverErr(w, err)
		return d, false
	}
	return d, true
}

func (s *server) versionsOut(ctx context.Context, ws int64, d store.SongDoc) (map[string]any, error) {
	vs, err := s.st.Versions(ctx, ws, d.ID)
	if err != nil {
		return nil, err
	}
	ms, err := s.st.Merges(ctx, ws, d.ID)
	if err != nil {
		return nil, err
	}
	gone, err := s.st.GoneVersions(ctx, ws, d.ID)
	if err != nil {
		return nil, err
	}
	return map[string]any{"song": d.ID, "band": d.BandVersion, "versions": vs, "merges": ms, "gone": gone}, nil
}

func (s *server) listVersions(w http.ResponseWriter, r *http.Request) {
	d, ok := s.rootSong(w, r)
	if !ok {
		return
	}
	out, err := s.versionsOut(r.Context(), member(r).Workspace.ID, d)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

func versionErr(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not found")
	case errors.Is(err, store.ErrStale):
		writeErr(w, http.StatusConflict, "stale")
	case errors.Is(err, store.ErrBandVersion):
		writeErr(w, http.StatusConflict, "that is the band version")
	case errors.Is(err, store.ErrHasVersions):
		writeErr(w, http.StatusConflict, "that song has versions of its own")
	case errors.Is(err, store.ErrConflict):
		writeErr(w, http.StatusConflict, "conflict")
	default:
		serverErr(w, err)
	}
}

// forkVersion is Nieuwe versie: a copy of version from (0: the Bandversie) at
// its head base as a new named version. The Bandversie does not change.
func (s *server) forkVersion(w http.ResponseWriter, r *http.Request) {
	d, ok := s.rootSong(w, r)
	if !ok {
		return
	}
	var req struct {
		From int64  `json:"from"`
		Base int64  `json:"base"`
		Name string `json:"name"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	m := member(r)
	v, err := s.st.ForkVersion(r.Context(), m.Workspace.ID, d.ID, req.From, req.Base, m.ID, cleanName(req.Name, 60))
	if err != nil {
		versionErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, v)
}

// putBandVersion is Maak dit de bandversie. base: the Bandversie the member
// saw (a stale one answers 409 and changes nothing). retire (default true):
// the previous one moves under Oude versies. The answer says whether the new
// one was there (was_old) and which one it replaced, for undo.
func (s *server) putBandVersion(w http.ResponseWriter, r *http.Request) {
	d, ok := s.rootSong(w, r)
	if !ok {
		return
	}
	var req struct {
		Version int64 `json:"version"`
		Base    int64 `json:"base"`
		Retire  *bool `json:"retire"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	retire := req.Retire == nil || *req.Retire
	m := member(r)
	wasOld, err := s.st.MakeBandVersion(r.Context(), m.Workspace.ID, d.ID, req.Version, req.Base, m.ID, retire)
	if err != nil {
		versionErr(w, err)
		return
	}
	d, _ = s.st.Song(r.Context(), m.Workspace.ID, d.ID)
	out, err := s.versionsOut(r.Context(), m.Workspace.ID, d)
	if err != nil {
		serverErr(w, err)
		return
	}
	out["previous"], out["was_old"], out["doc"] = req.Base, wasOld, songOut(d)
	writeJSON(w, http.StatusOK, out)
}

func versionID(w http.ResponseWriter, r *http.Request) (int64, bool) {
	v, err := strconv.ParseInt(r.PathValue("vid"), 10, 64)
	if err != nil || v <= 0 {
		writeErr(w, http.StatusNotFound, "not found")
		return 0, false
	}
	return v, true
}

func (s *server) patchVersion(w http.ResponseWriter, r *http.Request) {
	d, ok := s.rootSong(w, r)
	if !ok {
		return
	}
	vid, ok := versionID(w, r)
	if !ok {
		return
	}
	var req struct {
		Name *string `json:"name"`
		Old  *bool   `json:"old"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.Name != nil {
		n := cleanName(*req.Name, 60)
		if n == "" {
			writeErr(w, http.StatusBadRequest, "a version needs a name")
			return
		}
		req.Name = &n
	}
	m := member(r)
	if err := s.st.SetVersion(r.Context(), m.Workspace.ID, d.ID, vid, m.ID, req.Name, req.Old); err != nil {
		versionErr(w, err)
		return
	}
	out, err := s.versionsOut(r.Context(), m.Workspace.ID, d)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *server) deleteVersion(w http.ResponseWriter, r *http.Request) {
	d, ok := s.rootSong(w, r)
	if !ok {
		return
	}
	vid, ok := versionID(w, r)
	if !ok {
		return
	}
	m := member(r)
	// While a set pins the version, ask first (W69): 409 {sets}; ?confirm=1 deletes.
	sets, err := s.st.DeleteVersion(r.Context(), m.Workspace.ID, d.ID, vid, r.URL.Query().Get("confirm") == "1")
	if errors.Is(err, store.ErrPinned) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "pinned", "sets": sets})
		return
	}
	if err != nil {
		versionErr(w, err)
		return
	}
	out, err := s.versionsOut(r.Context(), m.Workspace.ID, d)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

// mergeOther reads ?with= or {with}: the other song, which becomes a version.
func (s *server) mergeOther(w http.ResponseWriter, r *http.Request, with int64) (store.SongDoc, bool) {
	o, err := s.st.Song(r.Context(), member(r).Workspace.ID, with)
	if errors.Is(err, store.ErrNotFound) || err == nil && o.VersionOf != 0 {
		writeErr(w, http.StatusNotFound, "not found")
		return o, false
	}
	if err != nil {
		serverErr(w, err)
		return o, false
	}
	return o, true
}

func songBrief(d store.SongDoc) map[string]any {
	return map[string]any{"id": d.ID, "title": d.Title, "artist": d.Artist, "key": d.Key, "versions": d.Versions, "status": d.Status}
}

func (s *server) mergePreview(w http.ResponseWriter, r *http.Request) {
	d, ok := s.rootSong(w, r)
	if !ok {
		return
	}
	with, _ := strconv.ParseInt(r.URL.Query().Get("with"), 10, 64)
	o, ok := s.mergeOther(w, r, with)
	if !ok {
		return
	}
	ws := member(r).Workspace.ID
	c, err := s.st.MergePreview(r.Context(), ws, d.ID, o.ID)
	if err != nil {
		versionErr(w, err)
		return
	}
	intoName := store.FirstVersionName
	if d.BandVersion != 0 {
		if vs, err := s.st.Versions(r.Context(), ws, d.ID); err == nil {
			for _, v := range vs {
				if v.Band {
					intoName = v.Name
				}
			}
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"into": songBrief(d), "from": songBrief(o), "counts": c,
		"into_name": intoName, "from_name": "Versie " + strconv.Itoa(c.Versions)})
}

func (s *server) mergeSongs(w http.ResponseWriter, r *http.Request) {
	d, ok := s.rootSong(w, r)
	if !ok {
		return
	}
	var req struct {
		With     int64  `json:"with"`
		IntoName string `json:"into_name"`
		FromName string `json:"from_name"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	o, ok := s.mergeOther(w, r, req.With)
	if !ok {
		return
	}
	m := member(r)
	res, err := s.st.MergeSongs(r.Context(), m.Workspace.ID, d.ID, o.ID, m.ID, cleanName(req.IntoName, 60), cleanName(req.FromName, 60))
	if err != nil {
		versionErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *server) undoMerge(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("mid"), 10, 64)
	if err != nil || id <= 0 {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	m := member(r)
	into, from, err := s.st.UndoMerge(r.Context(), m.Workspace.ID, id, m.ID)
	if err != nil {
		versionErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"song": into, "from": from})
}

// tagChapters gives each chapter linked to a song its version tag: the one
// sent when it is a version of that song, else what the chapter had (same
// song), else the song's Bandversie of now (a new link). Unlinked: none.
func (s *server) tagChapters(ctx context.Context, ws int64, raw, old json.RawMessage) (json.RawMessage, error) {
	var chs, olds []recChapter
	if json.Unmarshal(raw, &chs) != nil || len(chs) == 0 {
		return raw, nil
	}
	json.Unmarshal(old, &olds)
	vm, err := s.st.Versioning(ctx, ws)
	if err != nil {
		return nil, err
	}
	before := map[string]recChapter{}
	for _, c := range olds {
		before[c.ID] = c
	}
	for i, c := range chs {
		switch {
		case c.Song == 0:
			chs[i].Version = 0
		case c.Version != 0 && vm.Of[c.Version] == c.Song:
		case before[c.ID].Song == c.Song && before[c.ID].ID != "":
			chs[i].Version = 0
			if v := before[c.ID].Version; v != 0 && vm.Of[v] == c.Song {
				chs[i].Version = v
			}
		default:
			chs[i].Version = vm.Band[c.Song]
		}
	}
	return json.Marshal(chs)
}

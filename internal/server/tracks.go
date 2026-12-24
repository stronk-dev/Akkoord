package server

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"slices"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Loose recordings and song tracks ("Sporen", docs/TRACKS.md, migration 0040).
//
//	POST /api/recordings {…, kind, song, stem_group, stem_label, own_work}  a loose recording (recordings.go)
//	PUT  /api/recordings/{id}/track {name?, kind, song, stem_group, stem_label, own_work}  what it is (uploader and helpers)
//	GET  /api/songs/{id}/tracks -> {home: [...], original: [...], backing: [...], karaoke: [...], stem: [...]}
//
// Everything else is the recordings pipeline: a loose recording is private to
// its uploader until shared with the band, like any upload.
//
// Rights (mayShareTrack): other artists' tracks (original, backing, karaoke)
// stay inside the band, like lyrics; a home take or a stem leaves it only with
// the "eigen werk" tick (own_work).

func (s *server) trackRoutes(mux *http.ServeMux) {
	mux.Handle("PUT /api/recordings/{id}/track", s.auth(s.recEnabled(s.putTrack)))
	mux.Handle("GET /api/songs/{id}/tracks", s.auth(s.recEnabled(s.songTracks)))
}

// shareTarget is where a recording would go beyond the band's own lists.
type shareTarget int

const (
	shareBand     shareTarget = iota // the band itself (its lists, its own conversations)
	shareSpace                       // a shared space with other bands ("Delen met andere band")
	shareProfile                     // the band's public profile (none yet: the hook is here for it)
	shareBandCopy                    // another band's copy of the song (Kopie naar <band>: the text only, never tracks)
	shareJam                         // a jam's players, from its song pool (mayHearJamTrack)
)

// mayShareTrack is the one rights rule for loose recordings and tracks:
// may rec go to target? A session recording (and its takes) is not this
// rule's: its own rules stand (shareableRec: only a published take crosses).
// Original, Instrumentaal and Karaoke are other artists' work: never out of
// the band. A home take and a stem only with the eigen-werk tick.
func mayShareTrack(rec store.Recording, target shareTarget) bool {
	if rec.ReleaseMaster {
		return false
	}
	if target == shareBand || !rec.Loose() {
		return true
	}
	if rec.OtherArtists() {
		// The one exception (docs/TRACKS.md): a jam host may share a backing
		// or karaoke track with that jam's players, for the night only. The
		// caller checks the night and the players (mayHearJamTrack).
		return target == shareJam && (rec.Kind == store.KindBacking || rec.Kind == store.KindKaraoke)
	}
	return rec.OwnWork // home, stem
}

// mayHearJamTrack: may a jam's insider hear rec, a track the host band shared
// with the jam? The host band always; a player (signed up to play, accepted)
// only from the jam's day until 24 hours after it (store.JamTrackWindow).
// Anyone else, or after that, never. Read-only, and never the lyrics.
func mayHearJamTrack(rec store.Recording, host, player bool, day string, now time.Time) bool {
	if !mayShareTrack(rec, shareJam) || rec.Visibility != "band" {
		return false
	}
	return host || player && store.JamTrackWindow(day, now)
}

var stemGroupRE = regexp.MustCompile(`^[a-z0-9]{8,16}$`)

// applyTrack validates what a new or changed recording is and sets it on rec
// (a message for a 400, or ""). A loose recording is no night's: its part,
// event and setlist go.
func (s *server) applyTrack(ctx context.Context, ws int64, rec *store.Recording, kind string, song, version int64, group, label string, own bool) string {
	if kind == "" {
		kind = store.KindSession
	}
	if !store.ValidKind(kind) {
		return "kind must be session, home, original, backing, karaoke or stem"
	}
	if kind == store.KindSession {
		rec.Kind, rec.SongID, rec.StemGroup, rec.StemLabel, rec.OwnWork, rec.Version = kind, 0, "", "", false, 0
		return ""
	}
	if song < 0 {
		return "bad song"
	}
	if song != 0 {
		ids, err := s.st.SongIDs(ctx, ws)
		if err != nil || !ids[song] {
			return "unknown song"
		}
		// The version tag: the one asked for, else the Bandversie of now.
		vm, err := s.st.Versioning(ctx, ws)
		if err != nil {
			return "unknown song"
		}
		if version == 0 && rec.SongID == song && rec.Version != 0 && vm.Of[rec.Version] == song {
			version = rec.Version // unchanged song: the tag stays
		}
		rec.Version = vm.Tag(song, version)
	} else {
		rec.Version = 0
	}
	if kind == store.KindStem {
		if group != "" && !stemGroupRE.MatchString(group) {
			return "stem_group must be 8-16 characters a-z0-9"
		}
		label = cleanName(label, 60)
	} else {
		group, label = "", ""
	}
	rec.Kind, rec.SongID, rec.StemGroup, rec.StemLabel = kind, song, group, label
	rec.OwnWork = own && (kind == store.KindHome || kind == store.KindStem) // other artists' tracks are never own work
	rec.Part, rec.Event, rec.OwnSetlist = "", 0, 0
	return ""
}

// putTrack changes what a recording is: its kind, song, stem group and part,
// the eigen-werk tick and (optionally) its name. Uploader and helpers only;
// not a take (it is its source's chapter) nor a condensed version.
func (s *server) putTrack(w http.ResponseWriter, r *http.Request) {
	var q struct {
		Name      *string `json:"name"`
		Kind      string  `json:"kind"`
		Song      int64   `json:"song"`
		StemGroup string  `json:"stem_group"`
		StemLabel string  `json:"stem_label"`
		OwnWork   bool    `json:"own_work"`
		Version   int64   `json:"version"`
		Origin    string  `json:"origin"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	rec, ok := s.recording(w, r)
	if !ok {
		return
	}
	m := member(r)
	if rec.Take || rec.Parent != 0 || rec.State == "uploading" {
		writeErr(w, http.StatusBadRequest, "not a recording of its own")
		return
	}
	if rec.Uploader != m.ID && !s.st.IsHelper(r.Context(), rec.ID, m.ID) {
		writeErr(w, http.StatusForbidden, "uploader and helpers only")
		return
	}
	cand := rec
	if msg := s.applyTrack(r.Context(), m.Workspace.ID, &cand, q.Kind, q.Song, q.Version, q.StemGroup, q.StemLabel, q.OwnWork); msg != "" {
		writeErr(w, http.StatusBadRequest, msg)
		return
	}
	if cand.Kind != store.KindSession && !rec.Loose() && s.st.HasTakes(r.Context(), m.Workspace.ID, rec.ID) {
		writeErr(w, http.StatusConflict, "takes were published from this session")
		return
	}
	origin, msg := originFor(cand.Kind, q.Origin, rec.Origin, cand.SongID != 0)
	if msg != "" {
		writeErr(w, http.StatusBadRequest, msg)
		return
	}
	if origin == "" && cand.Kind == store.KindSession {
		origin = store.DefaultOrigin(cand.Kind, false, rec.EventKind)
	}
	if origin == store.OriginLes && rec.Visibility == "band" {
		writeErr(w, http.StatusBadRequest, "a lesson stays personal")
		return
	}
	name := rec.Name
	if q.Name != nil {
		name = cleanName(*q.Name, 120)
	}
	s.recAudience(w, r, rec)
	out, err := s.st.SetTrack(r.Context(), m.Workspace.ID, rec.ID, m.ID, store.TrackMeta{Name: name, Kind: cand.Kind, Song: cand.SongID,
		StemGroup: cand.StemGroup, StemLabel: cand.StemLabel, OwnWork: cand.OwnWork, Version: cand.Version})
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	if errors.Is(err, store.ErrStale) {
		writeErr(w, http.StatusConflict, "stale")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	if origin != out.Origin {
		if err := s.st.SetOrigin(r.Context(), m.Workspace.ID, rec.ID, origin); err != nil {
			serverErr(w, err)
			return
		}
		out.Origin = origin
		for _, t := range s.sourceTakeIDs(r.Context(), m.Workspace.ID, rec.ID) {
			s.publishChanged(m.Workspace.ID, t)
		}
	}
	writeJSON(w, http.StatusOK, s.fullView(r, out))
}

// originFor validates the origin asked for a recording of kind: asked, else
// the current one when it still fits, else the default ("" for a session:
// the store picks it from the event). A mismatch is a message for a 400.
func originFor(kind, asked, current string, hasSong bool) (string, string) {
	if asked != "" {
		if !store.ValidOrigin(asked) {
			return "", "unknown origin"
		}
		if !store.OriginFits(kind, asked) {
			switch {
			case slices.Contains(store.EveningOrigins, asked):
				return "", "an evening (repetitie, optreden, jam, soundcheck) is a whole recording"
			case asked == store.OriginReferentie:
				return "", "a referentie is the original"
			default:
				return "", "studio, idee, thuis and les are a take of ours (home or stem)"
			}
		}
		return asked, ""
	}
	if current != "" && store.OriginFits(kind, current) {
		return current, ""
	}
	if kind == store.KindSession || kind == "" {
		return "", ""
	}
	return store.DefaultOrigin(kind, hasSong, ""), ""
}

// sourceTakeIDs lists the ids of the takes published from src.
func (s *server) sourceTakeIDs(ctx context.Context, ws, src int64) []int64 {
	ts, _ := s.st.SourceTakes(ctx, ws, src)
	out := make([]int64, 0, len(ts))
	for _, t := range ts {
		out = append(out, t.ID)
	}
	return out
}

// songTracks lists a song's loose recordings the member may see, newest first,
// by kind (every kind but session is a key, empty when there is none).
func (s *server) songTracks(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	m := member(r)
	if _, err := s.st.Song(r.Context(), m.Workspace.ID, id); err != nil {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	rs, err := s.st.SongTracks(r.Context(), m.Workspace.ID, m.ID, id)
	if err != nil {
		serverErr(w, err)
		return
	}
	out := map[string][]recView{}
	for _, k := range store.Kinds[1:] {
		out[k] = []recView{}
	}
	for _, rec := range rs {
		v := s.view(rec)
		v.PartsReady = store.Full(m.Tier) && s.hasParts(rec)
		out[rec.Kind] = append(out[rec.Kind], v)
	}
	// Meespelen requests both kinds of source in one round trip. Keep the
	// ordinary Sporen response (and all existing clients) unchanged.
	if r.URL.Query().Get("practice") == "1" && store.Full(m.Tier) {
		takes, err := s.st.PracticeTakes(r.Context(), m, id)
		if err != nil {
			serverErr(w, err)
			return
		}
		marks, err := s.st.VisibleCommentMarks(r.Context(), m)
		if err != nil {
			serverErr(w, err)
			return
		}
		for i, t := range takes {
			takes[i].PartsReady = s.hasParts(store.Recording{PartsModel: t.PartsModel})
			if t.Kind == "session" {
				takes[i].Comments = marks.CountIn(t.Recording, t.Start, t.End)
			} else {
				takes[i].Comments = marks.Count(t.Recording)
			}
		}
		writeJSON(w, http.StatusOK, map[string]any{"tracks": out, "takes": takes})
		return
	}
	writeJSON(w, http.StatusOK, out)
}

// keepTrack: an edit of a loose recording (the editor works on it like on a
// session) keeps it no night's, and its chapters on its song: a home take's
// all link its song, a track's none (tracks are no versions of the song).
func keepTrack(old, rec store.Recording) store.Recording {
	rec.Part, rec.Event, rec.OwnSetlist = "", 0, 0
	var chs []recChapter
	if json.Unmarshal(rec.Chapters, &chs) != nil {
		return rec
	}
	for i := range chs {
		chs[i].Song, chs[i].Item = 0, nil
		if old.Kind == store.KindHome {
			chs[i].Song = old.SongID
		}
	}
	rec.Chapters, _ = json.Marshal(chs)
	return rec
}

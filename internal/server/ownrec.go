package server

import (
	"context"
	"errors"
	"net/http"
	"os"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Recordings and media without a band (route C, ownership step 5; DESIGN
// DESIGN §9 "Without a band", UX "Ik → Opnames"). A recording or a photo or video with no band
// context is its owner's alone. Only the owner's account reaches it, and
// only through these routes: every band route looks rows up by the open
// band, which never matches a row without one. They need no band at all
// (personalRoutes and bandlessRoutes), so someone who left their last band
// keeps them. No live event names them: nobody else may know they exist.
//
//	GET    /api/me/recordings?library=1       {recordings, media, used, quota}
//	PUT    /api/me/recordings/{id}            {name}
//	DELETE /api/me/recordings/{id}
//	GET    /api/me/recordings/{id}/audio[?v=proxy]
//	GET    /api/me/media/{id}/file?v=t|d|o|p|s[&dl=1]
//	DELETE /api/me/media/{id}
//
// Someone else's id, and the id of any band's recording or item, is a 404.
// What such a row may be (private, never shared, no song, night or setlist
// link) is fixed by migration 0127; it gets no server jobs.

func (s *server) ownRecRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/me/recordings", s.auth(s.listOwnRecs))
	mux.Handle("PUT /api/me/recordings/{id}", s.auth(s.recEnabled(s.renameOwnRec)))
	mux.Handle("DELETE /api/me/recordings/{id}", s.auth(s.recEnabled(s.deleteOwnRec)))
	mux.Handle("GET /api/me/recordings/{id}/audio", s.auth(s.recEnabled(s.ownRecAudio)))
	mux.Handle("GET /api/me/media/{id}/file", s.auth(s.mediaOn(s.ownMediaFile)))
	mux.Handle("DELETE /api/me/media/{id}", s.auth(s.mediaOn(s.deleteOwnMedia)))
}

// ownRecRoutesList: the routes above, for the gates (tiers.go).
var ownRecRoutesList = []string{
	"GET /api/me/recordings", "PUT /api/me/recordings/{id}", "DELETE /api/me/recordings/{id}",
	"GET /api/me/recordings/{id}/audio", "GET /api/me/media/{id}/file", "DELETE /api/me/media/{id}",
}

type ownRecView struct {
	Release int64 `json:"release,omitempty"`
	store.OwnRecording
	Audio     string `json:"audio"`
	Upload    bool   `json:"upload"`
	State     string `json:"state"`
	Working   bool   `json:"working,omitempty"`
	Shareable bool   `json:"shareable"`
	Selected  bool   `json:"selected"`
	Shown     bool   `json:"shown"`
}

type ownMediaView struct {
	ID       int64   `json:"id"`
	Kind     string  `json:"kind"`
	Name     string  `json:"name"`
	Day      string  `json:"day"`
	TakenAt  int64   `json:"taken_at,omitempty"`
	Width    int     `json:"width,omitempty"`
	Height   int     `json:"height,omitempty"`
	Duration float64 `json:"duration,omitempty"`
	Thumb    string  `json:"thumb,omitempty"`
	Display  string  `json:"display,omitempty"`
	Poster   string  `json:"poster,omitempty"`
	File     string  `json:"file"`
	Play     string  `json:"play,omitempty"`
}

func ownMediaOut(it store.Media) ownMediaView {
	base := "/api/me/media/" + strconv.FormatInt(it.ID, 10) + "/file?v="
	v := ownMediaView{ID: it.ID, Kind: it.Kind, Name: it.Name, Day: it.Night.Day, TakenAt: it.TakenAt,
		Width: it.Width, Height: it.Height, Duration: it.Duration, File: base + "o"}
	if it.Thumb {
		v.Thumb = base + "t"
	}
	if it.Display {
		v.Display = base + "d"
	}
	if it.Poster {
		v.Poster = base + "p"
	}
	if it.Kind == "video" {
		v.Play = base + "s"
	}
	return v
}

// personalRecordings is the one account library, also used by the sample
// picker. Preserve both namespaces: ids, original files and storage targets
// do not need to move when a recording leaves a band.
func (s *server) personalRecordings(ctx context.Context, acct int64, c store.MusicianCard) ([]ownRecView, error) {
	recs, err := s.st.OwnRecordings(ctx, acct)
	if err != nil {
		return nil, err
	}
	uploads, err := s.st.CardRecordings(ctx, acct)
	if err != nil {
		return nil, err
	}
	out := make([]ownRecView, 0, len(recs)+len(uploads))
	for _, o := range recs {
		a := "/api/me/recordings/" + strconv.FormatInt(o.ID, 10) + "/audio"
		if o.Proxy != "" {
			a += "?v=proxy"
		}
		out = append(out, ownRecView{OwnRecording: o, Audio: a, State: "ready", Shareable: cardShareable(detachedSample(o, acct)), Selected: c.SampleOwn == o.ID, Shown: c.On && c.SampleOwn == o.ID})
	}
	releases, err := s.st.CardReleases(ctx, acct)
	if err != nil {
		return nil, err
	}
	published := map[int64]int64{}
	for _, x := range releases {
		published[x.CardRecording] = x.ID
	}
	for _, u := range uploads {
		v := s.cardRecOut(u)
		t := time.UnixMilli(u.Created)
		o := store.OwnRecording{ID: u.ID, Name: u.Name, Day: t.Format("2006-01-02"), CreatedAt: t.Unix(), Kind: "solo", Size: u.Size, Duration: u.Duration, Ext: u.Ext, Mime: u.Mime}
		out = append(out, ownRecView{OwnRecording: o, Audio: v.Audio, Release: published[u.ID], Upload: true, State: u.State, Working: v.Working, Shareable: v.Shareable, Selected: c.SampleRec == u.ID, Shown: c.On && c.SampleRec == u.ID})
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Day == out[j].Day {
			return out[i].CreatedAt > out[j].CreatedAt
		}
		return out[i].Day > out[j].Day
	})
	return out, nil
}

func (s *server) listOwnRecs(w http.ResponseWriter, r *http.Request) {
	ctx, acct := r.Context(), member(r).Account
	card, err := s.st.Card(ctx, acct)
	if err != nil {
		serverErr(w, err)
		return
	}
	recs, err := s.personalRecordings(ctx, acct, card)
	if err != nil {
		serverErr(w, err)
		return
	}
	items, err := s.st.OwnMedia(ctx, acct)
	if err != nil {
		serverErr(w, err)
		return
	}
	outM := make([]ownMediaView, 0, len(items))
	for _, it := range items {
		outM = append(outM, ownMediaOut(it))
	}
	// Old tabs send every listed id to /me/recordings/{id}, even for a
	// deletion. Only clients that distinguish upload ids can see a mixed list.
	out := map[string]any{"media": outM}
	if r.URL.Query().Get("library") != "1" {
		n := len(recs)
		recs = slices.DeleteFunc(recs, func(x ownRecView) bool { return x.Upload })
		out["card"] = n - len(recs)
	}
	out["recordings"] = recs
	if s.recDir != "" && (store.Full(member(r).Tier) || s.st.HasHome(ctx, acct)) {
		out["used"] = s.st.CardRecordingsUsed(ctx, acct)
		out["quota"] = s.st.CardQuota(ctx)
	}
	writeJSON(w, http.StatusOK, out)
}

// ownRec loads recording {id} of the signed-in account without a band, or writes 404.
func (s *server) ownRec(w http.ResponseWriter, r *http.Request) (store.OwnRecording, bool) {
	id, ok := pathID(w, r)
	if !ok {
		return store.OwnRecording{}, false
	}
	o, err := s.st.OwnRecordingOf(r.Context(), member(r).Account, id)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not found")
		return o, false
	}
	if err != nil {
		serverErr(w, err)
		return o, false
	}
	return o, true
}

func (s *server) renameOwnRec(w http.ResponseWriter, r *http.Request) {
	var q struct {
		Name string `json:"name"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	name := strings.TrimSpace(q.Name)
	if name == "" || len([]rune(name)) > 120 {
		writeErr(w, http.StatusBadRequest, "name must be 1-120 characters")
		return
	}
	o, ok := s.ownRec(w, r)
	if !ok {
		return
	}
	if err := s.st.RenameOwnRecording(r.Context(), member(r).Account, o.ID, name); err != nil {
		serverErr(w, err)
		return
	}
	o.Name = name
	writeJSON(w, http.StatusOK, o)
}

func (s *server) deleteOwnRec(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	unlock := s.recLocks.lock(id)
	defer unlock()
	err := s.st.DeleteOwnRecording(r.Context(), member(r).Account, id)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	s.removeFiles(store.Recording{ID: id})
	w.WriteHeader(http.StatusNoContent)
}

// ownRecAudio streams the owner's own recording: the original, or the
// listening copy with ?v=proxy. Never cached.
func (s *server) ownRecAudio(w http.ResponseWriter, r *http.Request) {
	o, ok := s.ownRec(w, r)
	if !ok {
		return
	}
	if r.URL.Query().Get("v") == "proxy" && o.Proxy != "" {
		f, err := os.Open(s.derivedPath(o.ID, "proxy."+o.Proxy))
		if err != nil {
			writeErr(w, http.StatusNotFound, "file missing")
			return
		}
		defer f.Close()
		w.Header().Set("Content-Type", "audio/webm")
		w.Header().Set("Cache-Control", "private, no-store")
		w.Header().Set("Content-Disposition", "inline")
		http.ServeContent(w, r, "", time.Unix(o.CreatedAt, 0), f)
		return
	}
	f, err := s.original(r.Context(), o.ID, o.Ext)
	if err != nil {
		audioReadError(w, err)
		return
	}
	defer f.Close()
	w.Header().Set("Content-Type", o.Mime)
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("Content-Disposition", "inline")
	http.ServeContent(w, r, "", time.Unix(o.CreatedAt, 0), f)
}

// ownMedia loads item {id} of the signed-in account without a band, or writes 404.
func (s *server) ownMedia(w http.ResponseWriter, r *http.Request) (store.Media, bool) {
	id, ok := pathID(w, r)
	if !ok {
		return store.Media{}, false
	}
	it, err := s.st.OwnMediaOf(r.Context(), member(r).Account, id)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not found")
		return it, false
	}
	if err != nil {
		serverErr(w, err)
		return it, false
	}
	return it, true
}

func (s *server) ownMediaFile(w http.ResponseWriter, r *http.Request) {
	if it, ok := s.ownMedia(w, r); ok {
		s.serveMediaFile(w, r, it, r.URL.Query().Get("v"))
	}
}

func (s *server) deleteOwnMedia(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	unlock := s.mediaLocks.lock(id)
	defer unlock()
	err := s.st.DeleteOwnMedia(r.Context(), member(r).Account, id)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	s.jobs.forgetMedia(id)
	s.media.RemoveItem(id)
	w.WriteHeader(http.StatusNoContent)
}

// dropOwnFiles removes the files of an account's media without a band
// after store.DeleteAccount deleted their rows (recordings follow their
// cleanup queue).
func (s *server) dropOwnFiles(d store.Deleted) {
	s.removeDeletedMedia(s.jobs.ctx, d.Media)
	s.sweepDeletedRecordings(s.jobs.ctx)
}

// A media id can have been reused since the delete committed. Check
// under the same lock as upload before removing any files.
func (s *server) removeDeletedMedia(ctx context.Context, ids []int64) {
	if s.media == nil {
		return
	}
	for _, id := range ids {
		unlock := s.mediaLocks.lock(id)
		if _, err := s.st.MediaByIDAny(ctx, id); errors.Is(err, store.ErrNotFound) {
			s.jobs.forgetMedia(id)
			s.media.RemoveItem(id)
		}
		unlock()
	}
}

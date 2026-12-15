package server

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"strconv"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Editions (DESIGN §9): "Publiceer selectie als eigen opname". The uploader
// picks chapters of a recording (chapter flag `omit` marks the ones left
// out, saved with the edit document like any change) and publishes them as
// an independent recording: its own file holding only the selected chapters
// minus their skips, end to end, its own timeline, waveform, conversation
// and takes. It is shared with the band the moment it exists, while the
// source stays where it is (typically the uploader's own round).
//
//	POST /api/recordings/{id}/edition  {rev}  uploader; ffmpeg render -> 202 job (result: the edition id)
//	POST /api/recordings  {edition, rev, size, type, peaks?}  without ffmpeg: the browser renders and uploads
//	PUT  /api/recordings/{id}/keep     {kept} "Bewaard"
//
// The edition is an ordinary recording under the one visibility rule
// (store.CanSee, RecordingVisible, the live audience). Nothing of the source
// reaches it: not its id (source_id is never serialised), audio, peaks,
// skips, omitted chapters, chapter ids or comments. Its audio is a separate
// file, so deleting the source leaves it playable.

const editionBitrate = "160k" // the band's only copy of these songs: more than the 96k listening proxy

// editionPlan: the selected chapters on a fresh, contiguous timeline.
type editionPlan struct {
	keeps    []recSpan    // on the source's clock, in order: exactly the audio that goes in
	chapters []recChapter // on the edition's clock
	duration float64
}

// planEdition cuts src's selected chapters out of their skips. baked: the
// chapter gains are applied to the audio (server render), so the edition's
// chapters do not apply them again; the browser render does not apply them.
func planEdition(src store.Recording, baked bool) (editionPlan, error) {
	var p editionPlan
	var chs []recChapter
	var skips []recSpan
	if json.Unmarshal(src.Chapters, &chs) != nil || json.Unmarshal(src.Skips, &skips) != nil {
		return p, errors.New("invalid recording")
	}
	for _, c := range chs {
		if c.Omit {
			continue
		}
		keeps := keepSpansOf(skips, c.Start, min(c.End, src.Duration))
		if len(keeps) == 0 {
			continue
		}
		start := p.duration
		var marks []recMark
		used := make([]bool, len(c.Marks))
		for _, k := range keeps {
			for i, mk := range c.Marks {
				if !used[i] && mk.T >= k.Start && mk.T <= k.End {
					used[i] = true
					marks = append(marks, recMark{T: roundMS(p.duration + mk.T - k.Start), Label: mk.Label})
				}
			}
			p.keeps = append(p.keeps, k)
			p.duration = roundMS(p.duration + k.End - k.Start)
		}
		n := recChapter{ID: newChapterID(), Start: start, End: p.duration, Title: c.Title, Song: c.Song, Item: c.Item, Marks: marks, Keep: c.Keep}
		if !baked {
			n.Gain = c.Gain
		}
		p.chapters = append(p.chapters, n)
	}
	if len(p.chapters) == 0 {
		return p, errors.New("no chapters selected")
	}
	return p, nil
}

// editionFrom checks that member m may publish a selection of src at rev,
// writing the error if not.
func (s *server) editionFrom(w http.ResponseWriter, m store.Member, src store.Recording, rev int64, baked bool) (editionPlan, bool) {
	switch {
	case src.Parent != 0:
		writeErr(w, http.StatusBadRequest, "a condensed version follows its recording")
	case src.Uploader != m.ID:
		writeErr(w, http.StatusForbidden, "only the uploader publishes a selection")
	case src.State == "uploading":
		writeErr(w, http.StatusConflict, "upload not complete")
	case rev <= 0 || rev != src.Rev:
		writeErr(w, http.StatusConflict, "stale")
	default:
		p, err := planEdition(src, baked)
		if err != nil {
			writeErr(w, http.StatusBadRequest, "no chapters selected")
			return p, false
		}
		return p, true
	}
	return editionPlan{}, false
}

// publishEdition queues the server render of the selection.
func (s *server) publishEdition(w http.ResponseWriter, r *http.Request) {
	var q struct {
		Rev int64 `json:"rev"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	src, ok := s.recording(w, r)
	if !ok {
		return
	}
	m := member(r)
	if _, ok := s.editionFrom(w, m, src, q.Rev, true); !ok {
		return
	}
	s.recAudience(w, r, src)
	if id, err := s.st.EditionAt(r.Context(), m.Workspace.ID, src.ID, q.Rev); err != nil {
		serverErr(w, err)
		return
	} else if id != 0 {
		writeJSON(w, http.StatusOK, jobView{Recording: src.ID, Kind: "edition", State: "done", Progress: 1, Result: id})
		return
	}
	if !s.ffEnabled() {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"error": "no ffmpeg on this server", "browser": true})
		return
	}
	writeJSON(w, http.StatusAccepted, s.jobs.addRev(m.Workspace.ID, src.ID, m.ID, q.Rev, "edition", ""))
}

// editionJob renders the selection: ffmpeg decodes the stored file (without
// loudness normalisation, which would listen across the cuts), the server
// keeps exactly the planned spans with 20 ms fades and the chapter gains, and
// a second ffmpeg encodes only those samples into a new file. The row is
// inserted (rev-checked) together with moving that file into place.
func (s *server) editionJob(ctx context.Context, q *job, src store.Recording, file string) error {
	if src.Rev != q.rev {
		return errors.New("the recording changed since the selection; publish again")
	}
	p, err := planEdition(src, true)
	if err != nil {
		return err
	}
	if err := s.roomFor(int64(max(p.duration, 60) * 24000 * 2)); err != nil {
		return err
	}
	var chs []recChapter
	json.Unmarshal(src.Chapters, &chs)
	limiter := false
	for _, c := range chs {
		limiter = limiter || !c.Omit && c.Gain > 0
	}
	c := newCondenser(p.keeps, chs, src.Duration, renderRate, 2)
	tmp := s.derivedPath(src.ID, "edition.webm")
	defer os.Remove(tmp)
	if err := s.ff.render(ctx, file, tmp, c, renderOpts{limiter: limiter, raw: true, bitrate: editionBitrate}, func(f float64) { s.progress(q, f*0.99) }); err != nil {
		return err
	}
	st, err := os.Stat(tmp)
	if err != nil {
		return err
	}
	out := store.Recording{Ext: "webm", Mime: "audio/webm", Size: st.Size(), Duration: p.duration}
	out.Chapters, _ = json.Marshal(p.chapters)
	installed := ""
	id, err := s.st.CreateEdition(ctx, q.ws, src.ID, q.rev, q.by, out, func(id int64) error {
		dest := s.audioPath(id, "webm")
		if err := os.Rename(tmp, dest); err != nil {
			return err
		}
		installed = dest
		return nil
	})
	if err != nil {
		if installed != "" {
			os.Remove(installed)
		}
		if errors.Is(err, store.ErrNotFound) {
			return errGone
		}
		if errors.Is(err, store.ErrStale) {
			return errors.New("the recording changed since the selection; publish again")
		}
		return err
	}
	s.jobs.mu.Lock()
	q.Result = id
	s.jobs.mu.Unlock()
	s.editionShared(q.ws, id, q.by, src.UploadedBy)
	return nil
}

// editionShared: the band hears about the new recording (only its own id),
// and the server derives its waveform, duration and listening proxy.
func (s *server) editionShared(ws, id, by int64, name string) {
	s.derive(ws, id)
	s.hub.publishTo(ws, liveEvent{Type: "changed", Topic: "recordings", Path: "/api/recordings/" + strconv.FormatInt(id, 10) + "/share", Member: by, By: name}, nil)
}

// editionUpload validates the start of a browser-rendered edition's upload.
// On a refusal it writes the error and returns a recording with SourceRev 0.
func (s *server) editionUpload(w http.ResponseWriter, r *http.Request, q *recReq) store.Recording {
	m := member(r)
	src, err := s.st.Recording(r.Context(), m.Workspace.ID, q.Edition)
	if err == nil {
		var see bool
		if see, err = s.st.CanSee(r.Context(), m.Workspace.ID, src, m.ID); err == nil && !see {
			err = store.ErrNotFound
		}
	}
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusBadRequest, "unknown recording")
		return store.Recording{}
	}
	if err != nil {
		serverErr(w, err)
		return store.Recording{}
	}
	p, ok := s.editionFrom(w, m, src, q.Rev, false)
	if !ok {
		return store.Recording{}
	}
	if id, err := s.st.EditionAt(r.Context(), m.Workspace.ID, src.ID, q.Rev); err != nil || id != 0 {
		if err != nil {
			serverErr(w, err)
		} else {
			writeJSON(w, http.StatusConflict, map[string]any{"error": "already published", "result": id})
		}
		return store.Recording{}
	}
	peaks, msg := peaksOf(q.Peaks)
	if msg != "" {
		writeErr(w, http.StatusBadRequest, msg)
		return store.Recording{}
	}
	rec := store.Recording{Name: src.Name, Day: src.Day, Part: src.Part, Event: src.Event, OwnSetlist: src.OwnSetlist,
		Duration: p.duration, Source: src.ID, SourceRev: src.Rev, Peaks: peaks}
	rec.Chapters, _ = json.Marshal(p.chapters)
	return rec
}

// keepRecording marks a recording "Bewaard" (a keeper): kept recordings
// never move to the archive. Anyone who may see it may mark it.
func (s *server) keepRecording(w http.ResponseWriter, r *http.Request) {
	var q struct {
		Kept *bool `json:"kept"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	if q.Kept == nil {
		writeErr(w, http.StatusBadRequest, "kept required")
		return
	}
	rec, ok := s.recording(w, r)
	if !ok {
		return
	}
	switch {
	case rec.Parent != 0:
		writeErr(w, http.StatusBadRequest, "a condensed version follows its recording")
		return
	case rec.State == "uploading":
		writeErr(w, http.StatusConflict, "upload not complete")
		return
	}
	m := member(r)
	if err := s.st.SetKept(r.Context(), m.Workspace.ID, rec.ID, *q.Kept); err != nil {
		serverErr(w, err)
		return
	}
	s.recAudience(w, r, rec)
	s.writeRecording(w, r, rec.ID)
}

// diskUse is what deleting rec frees: its audio, everything derived from it
// and its condensed versions (editions are separate files and stay).
func (s *server) diskUse(rec store.Recording) int64 {
	var n int64
	files, _ := filepath.Glob(filepath.Join(s.recDir, strconv.FormatInt(rec.ID, 10)+".*"))
	for _, f := range files {
		if st, err := os.Stat(f); err == nil {
			n += st.Size()
		}
	}
	if rec.Short != nil {
		n += rec.Short.Size
	}
	return n
}

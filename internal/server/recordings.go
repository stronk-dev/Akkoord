package server

import (
	"bytes"
	"cmp"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/wavmeta"
)

// Session recordings: audio files on disk, metadata in SQLite, band-only.
//
// Upload is chunked and resumable, because Cloudflare caps a request at
// ~100 MB and rehearsal recordings are often bigger:
//
//	POST /api/recordings                       {name, day, part?, event?, setlist?, size, type} -> recording (state uploading)
//	POST /api/recordings/{id}/verify           {received, hashes} -> 204 for a matching prefix, 422 on mismatch
//	PUT  /api/recordings/{id}/chunk?offset=N   raw bytes, at most maxChunk; offset must be <= received
//	POST /api/recordings/{id}/complete         when received == size -> state draft
//
// Chunks are idempotent by offset: a retry must match all overlapping bytes.
// A chunk past what was received gets 409 with the offset to continue from. The
// first chunk is sniffed: anything that is not a known audio container is
// refused (and the upload dropped), whatever its name or declared type.
// Playback is GET .../audio with Range support (http.ServeContent).

const (
	maxChunk         = 32 << 20
	diskReserve      = 256 << 20 // keep this much free on the disk besides the upload
	abandonedAfter   = 7 * 24 * time.Hour
	maxRecDuration   = 12 * 3600 // seconds
	maxChapters      = 500
	maxSkips         = 2000
	maxPeaks         = 16384
	maxMarks         = 50          // per chapter
	minGain, maxGain = -24.0, 12.0 // chapter gain, dB
	maxRecGain       = 24.0        // whole-recording gain, ±dB
	durationSlack    = 1.0         // seconds a chapter or skip may run past the reported duration
	DefaultRecMaxMB  = 2048
)

// Option configures the handler.
type Option func(*server)

// WithRecordings stores recordings under dir, refusing uploads over maxBytes.
func WithRecordings(dir string, maxBytes int64) Option {
	return func(s *server) { s.recDir, s.recMax = dir, maxBytes }
}

type recLocks struct {
	mu sync.Mutex
	m  map[int64]*sync.Mutex
}

// lock serialises chunk writes per recording.
func (l *recLocks) lock(id int64) func() {
	l.mu.Lock()
	if l.m == nil {
		l.m = map[int64]*sync.Mutex{}
	}
	mu := l.m[id]
	if mu == nil {
		mu = &sync.Mutex{}
		l.m[id] = mu
	}
	l.mu.Unlock()
	mu.Lock()
	return mu.Unlock
}

func (s *server) recordingRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/recordings", s.auth(s.recEnabled(s.listRecordings)))
	mux.Handle("POST /api/recordings", s.auth(s.recEnabled(s.createRecording)))
	mux.Handle("GET /api/recordings/{id}", s.auth(s.recEnabled(s.getRecording)))
	mux.Handle("PUT /api/recordings/{id}", s.auth(s.recEnabled(s.putRecording)))
	mux.Handle("DELETE /api/recordings/{id}", s.auth(s.recEnabled(s.deleteRecording)))
	mux.Handle("POST /api/recordings/{id}/verify", s.auth(s.recEnabled(s.verifyUpload)))
	mux.Handle("PUT /api/recordings/{id}/chunk", s.auth(s.recEnabled(s.putChunk)))
	mux.Handle("POST /api/recordings/{id}/complete", s.auth(s.recEnabled(s.completeRecording)))
	mux.Handle("GET /api/recordings/{id}/tuning", s.auth(s.recEnabled(s.recordingTuning)))
	mux.Handle("PUT /api/recordings/{id}/tuning", s.auth(s.recEnabled(s.recordingTuning)))
	mux.Handle("GET /api/recordings/{id}/parts", s.auth(s.recEnabled(s.recordingParts)))
	mux.Handle("POST /api/recordings/{id}/parts", s.auth(s.recEnabled(s.recordingParts)))
	mux.Handle("GET /api/recordings/{id}/audio", s.auth(s.recEnabled(s.recordingAudio)))
	mux.Handle("GET /api/recordings/{id}/comments", s.auth(s.recEnabled(s.listRecComments)))
	mux.Handle("POST /api/recordings/{id}/comments", s.auth(s.recEnabled(s.addRecComment)))
	mux.Handle("PUT /api/recordings/{id}/comments/{cid}", s.auth(s.recEnabled(s.editRecComment)))
	mux.Handle("DELETE /api/recordings/{id}/comments/{cid}", s.auth(s.recEnabled(s.deleteRecComment)))
	mux.Handle("GET /api/recordings/takes", s.auth(s.recEnabled(s.listTakes)))
	mux.Handle("PUT /api/recordings/takes", s.auth(s.recEnabled(s.setTake)))
	mux.Handle("DELETE /api/recordings/takes", s.auth(s.recEnabled(s.clearTake)))
	mux.Handle("POST /api/recordings/{id}/share", s.auth(s.recEnabled(s.shareRecording)))
	mux.Handle("PUT /api/recordings/{id}/helpers", s.auth(s.recEnabled(s.setHelpers)))
	mux.Handle("GET /api/recordings/{id}/changes", s.auth(s.recEnabled(s.recordingChanges)))
	mux.Handle("POST /api/recordings/{id}/changes/seen", s.auth(s.recEnabled(s.reviewRecording)))
	mux.Handle("POST /api/recordings/{id}/seen", s.auth(s.recEnabled(s.recordingSeen)))
	mux.Handle("GET /api/recordings/unread", s.auth(s.recEnabled(s.unreadRecordings)))
	mux.Handle("GET /api/recordings/caps", s.auth(s.recEnabled(s.recCaps)))
	mux.Handle("GET /api/recordings/{id}/peaks", s.auth(s.recEnabled(s.recordingPeaks)))
	mux.Handle("POST /api/recordings/{id}/render", s.auth(s.recEnabled(s.renderRecording)))
	mux.Handle("POST /api/recordings/{id}/jobs/{kind}/retry", s.auth(s.recEnabled(s.retryRecordingJob)))
	mux.Handle("GET /api/recordings/{id}/render/{chapter}", s.auth(s.recEnabled(s.renderedChapter)))
	mux.Handle("POST /api/recordings/{id}/publish", s.auth(s.recEnabled(s.publishTakes)))
	mux.Handle("GET /api/recordings/{id}/process", s.auth(s.recEnabled(s.processSession)))
	mux.Handle("POST /api/recordings/{id}/process", s.auth(s.recEnabled(s.processSession)))
	mux.Handle("PUT /api/recordings/{id}/keep", s.auth(s.recEnabled(s.keepRecording)))
	mux.Handle("PUT /api/recordings/{id}/aanhang", s.auth(s.recEnabled(s.setRecAanhang)))
	s.trackRoutes(mux)
	s.recutRoutes(mux)
}

func (s *server) recEnabled(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if s.recDir == "" {
			writeErr(w, http.StatusServiceUnavailable, "recordings are not enabled on this server")
			return
		}
		h(w, r)
	}
}

func (s *server) partPath(id int64) string {
	return filepath.Join(s.recDir, strconv.FormatInt(id, 10)+".part")
}
func (s *server) audioPath(id int64, ext string) string {
	return filepath.Join(s.recDir, strconv.FormatInt(id, 10)+"."+ext)
}

// ---------- sniffing ----------

// sniffAudio names the container from the first bytes, or "" if it is not
// one we accept. Declared types and file names are never trusted.
func sniffAudio(b []byte) (ext, mime string) {
	has := func(off int, sig string) bool { return len(b) >= off+len(sig) && string(b[off:off+len(sig)]) == sig }
	switch {
	case has(0, "ID3"):
		return "mp3", "audio/mpeg"
	case has(0, "fLaC"):
		return "flac", "audio/flac"
	case has(0, "OggS"):
		return "ogg", "audio/ogg"
	case (has(0, "RIFF") || has(0, "RF64")) && has(8, "WAVE"):
		return "wav", "audio/wav"
	case has(4, "ftyp"):
		return "m4a", "audio/mp4"
	case has(0, "\x1a\x45\xdf\xa3"):
		return "webm", "audio/webm"
	case len(b) >= 2 && b[0] == 0xFF && b[1]&0xF6 == 0xF0: // ADTS AAC (layer bits 00)
		return "aac", "audio/aac"
	case len(b) >= 3 && b[0] == 0xFF && b[1]&0xE0 == 0xE0 && b[1]&0x06 != 0 && b[1]&0x18 != 0x08 && b[2]&0xF0 != 0xF0:
		return "mp3", "audio/mpeg" // MPEG audio frame: sync, valid layer and version, not the "bad" bitrate
	}
	return "", ""
}

// ---------- validation ----------

type recChapter struct {
	ID    string  `json:"id,omitempty"` // stable across edits (favourite takes point at it); assigned here
	Start float64 `json:"start"`
	End   float64 `json:"end"`
	Title string  `json:"title"`
	Song  int64   `json:"song,omitempty"`
	// Version: the song version this chapter is (migration 0049). A newly
	// linked chapter gets the Bandversie of that moment; it can be changed.
	Version int64     `json:"version,omitempty"`
	Item    *int      `json:"item,omitempty"` // setlist item index
	Marks   []recMark `json:"marks,omitempty"`
	Gain    float64   `json:"gain,omitempty"` // dB, -24..+12: playback and server renders apply it
	Omit    bool      `json:"omit,omitempty"` // left out when publishing the selection (takes)
	Keep    bool      `json:"keep,omitempty"` // "Bewaard": a keeper take
}

// recMark is a named point inside a chapter ("solo begint", "fout").
type recMark struct {
	T     float64 `json:"t"`
	Label string  `json:"label"`
}

// newChapterID is a short random id for a chapter.
func newChapterID() string {
	const abc = "abcdefghijklmnopqrstuvwxyz0123456789"
	b := make([]byte, 8)
	rand.Read(b)
	for i := range b {
		b[i] = abc[int(b[i])%len(abc)]
	}
	return string(b)
}

func validChapterID(id string) bool {
	if id == "" || len(id) > 16 {
		return false
	}
	for _, c := range id {
		if !(c >= 'a' && c <= 'z' || c >= '0' && c <= '9') {
			return false
		}
	}
	return true
}

type recSpan struct {
	Start float64 `json:"start"`
	End   float64 `json:"end"`
}

type recReq struct {
	ReleaseMaster bool         `json:"release_master"`
	Name          string       `json:"name"`
	Day           string       `json:"day"`
	Part          string       `json:"part"`
	Event         int64        `json:"event"`
	Setlist       int64        `json:"setlist"`
	Size          int64        `json:"size"`
	Type          string       `json:"type"`
	Rev           int64        `json:"rev"`
	State         string       `json:"state"`
	Duration      float64      `json:"duration"`
	Chapters      []recChapter `json:"chapters"`
	Skips         []recSpan    `json:"skips"`
	Peaks         *[]int       `json:"peaks"`
	Gain          *float64     `json:"gain"`     // whole-recording volume, dB; nil keeps it
	Norm          *bool        `json:"norm"`     // normalised; nil keeps it
	PeakRef       *float64     `json:"peak_ref"` // dBFS of 127 in the peaks; nil keeps it
	Parent        int64        `json:"parent"`   // create: a condensed version of this recording
	Cuts          []recSpan    `json:"cuts"`     // create with parent: what was cut out
	TakeOf        int64        `json:"take_of"`  // create: a take of this recording's chapter at rev, rendered in the browser
	Chapter       string       `json:"chapter"`  // create with take_of
	// create: what it is (migration 0040, tracks.go); absent: a session.
	Kind      string `json:"kind"`
	Song      int64  `json:"song"`
	StemGroup string `json:"stem_group"`
	StemLabel string `json:"stem_label"`
	OwnWork   bool   `json:"own_work"`
	Version   int64  `json:"version"` // the song version (migration 0049)
	Origin    string `json:"origin"`  // where it comes from (migration 0131); "" picks the default
	// create: a session started now in the browser, its local wall-clock time
	// ("2006-01-02T15:04"); without an event it joins tonight's (startedNight).
	Started string `json:"started"`

	Broadcast            int64  `json:"broadcast"`
	ClientID             string `json:"client_id"`
	ContinuationClientID string `json:"continuation_client_id"`
	ContinuationOf       int64  `json:"continuation_of"`
	Channels             int    `json:"channels"`
}

func roundMS(v float64) float64 { return math.Round(v*1000) / 1000 }

// endTol is how far the browser's analysed length and the length the
// server measures may differ (decoder priming and padding, estimates).
func endTol(d float64) float64 { return max(2, d*0.003) }

// anchor moves the document from duration from onto duration to: a chapter
// or skip that reached the old end reaches the new one when they differ by
// at most endTol (so trailing silence stays one skip to the true end; the
// browser's timeline.ts reanchor does the same), then spans past to are clipped.
func (q *recReq) anchor(from, to float64) {
	if from > 0 && to > from && to-from <= endTol(to) {
		for i := range q.Chapters {
			if q.Chapters[i].End >= from-0.001 {
				q.Chapters[i].End = to
			}
		}
		for i := range q.Skips {
			if q.Skips[i].End >= from-0.001 {
				q.Skips[i].End = to
			}
		}
	}
	q.clip(to)
}

// clip drops chapters and skips that start at or after d and ends them at d
// at the latest (markers past the new end go with them).
func (q *recReq) clip(d float64) {
	chs := q.Chapters[:0]
	for _, c := range q.Chapters {
		if c.Start >= d {
			continue
		}
		if c.End > d {
			c.End = d
			marks := c.Marks[:0]
			for _, mk := range c.Marks {
				if mk.T <= d {
					marks = append(marks, mk)
				}
			}
			c.Marks = marks
		}
		chs = append(chs, c)
	}
	q.Chapters = chs
	sks := q.Skips[:0]
	for _, k := range q.Skips {
		if k.Start < d {
			k.End = min(k.End, d)
			sks = append(sks, k)
		}
	}
	q.Skips = sks
}

// spansOK: each span inside [0, limit], start < end, sorted and not overlapping.
func spansOK(n int, at func(int) (float64, float64), limit float64) bool {
	prev := 0.0
	for i := 0; i < n; i++ {
		a, b := at(i)
		if math.IsNaN(a) || math.IsNaN(b) || a < 0 || b <= a || b > limit || a < prev-0.001 {
			return false
		}
		prev = b
	}
	return true
}

func (q *recReq) meta() (store.Recording, string) {
	r := store.Recording{Name: cleanName(q.Name, 120), Day: q.Day, Part: q.Part, Event: q.Event, OwnSetlist: q.Setlist}
	if !validDay(q.Day) {
		return r, "day must be YYYY-MM-DD"
	}
	if q.Part != "" && q.Part != "middag" && q.Part != "avond" {
		return r, "part must be middag or avond"
	}
	if q.Event < 0 || q.Setlist < 0 {
		return r, "bad link"
	}
	return r, ""
}

// levels validates the edit's levels (absent ones are kept as stored).
func (q *recReq) levels() (store.Levels, string) {
	lv := store.Levels{Norm: q.Norm}
	if q.Gain != nil {
		g := *q.Gain
		if math.IsNaN(g) || g < -maxRecGain || g > maxRecGain {
			return lv, "gain must be -24..+24 dB"
		}
		g = math.Round(g*10) / 10
		lv.Gain = &g
	}
	if q.PeakRef != nil {
		p := *q.PeakRef
		if math.IsNaN(p) || p < -120 || p > 0 {
			return lv, "peak_ref must be -120..0 dBFS"
		}
		p = math.Round(p*100) / 100
		lv.PeakRef = &p
	}
	return lv, ""
}

// edit validates a full update. songs are the band's song ids.
func (q *recReq) edit(songs map[int64]bool) (store.Recording, string) {
	r, msg := q.meta()
	if msg != "" {
		return r, msg
	}
	if q.State != "draft" && q.State != "published" {
		return r, "state must be draft or published"
	}
	if math.IsNaN(q.Duration) || q.Duration < 0 || q.Duration > maxRecDuration {
		return r, "duration out of range"
	}
	r.State, r.Duration = q.State, roundMS(q.Duration)
	limit := r.Duration + durationSlack
	if len(q.Chapters) > maxChapters || len(q.Skips) > maxSkips {
		return r, "too many chapters or skips"
	}
	if !spansOK(len(q.Chapters), func(i int) (float64, float64) { return q.Chapters[i].Start, q.Chapters[i].End }, limit) {
		return r, "chapters must be sorted, not overlapping and within the duration"
	}
	if !spansOK(len(q.Skips), func(i int) (float64, float64) { return q.Skips[i].Start, q.Skips[i].End }, limit) {
		return r, "skips must be sorted, not overlapping and within the duration"
	}
	chs := make([]recChapter, len(q.Chapters))
	ids := map[string]bool{}
	for i, c := range q.Chapters {
		if c.Song != 0 && !songs[c.Song] {
			return r, "unknown song in chapter"
		}
		if c.Item != nil && (*c.Item < 0 || *c.Item >= 200) {
			return r, "bad setlist item"
		}
		if !validChapterID(c.ID) || ids[c.ID] {
			c.ID = newChapterID()
		}
		ids[c.ID] = true
		if len(c.Marks) > maxMarks {
			return r, "too many markers in a chapter"
		}
		if math.IsNaN(c.Gain) || c.Gain < minGain || c.Gain > maxGain {
			return r, "chapter gain must be -24..+12 dB"
		}
		var marks []recMark
		for _, mk := range c.Marks {
			label := cleanName(mk.Label, 60)
			if math.IsNaN(mk.T) || mk.T < c.Start-0.001 || mk.T > c.End+0.001 {
				return r, "markers must be inside their chapter"
			}
			if label == "" {
				return r, "markers need a name"
			}
			marks = append(marks, recMark{T: roundMS(min(max(mk.T, c.Start), c.End)), Label: label})
		}
		slices.SortStableFunc(marks, func(a, b recMark) int { return cmp.Compare(a.T, b.T) })
		chs[i] = recChapter{ID: c.ID, Start: roundMS(c.Start), End: roundMS(c.End), Title: cleanName(c.Title, 120), Song: c.Song, Version: c.Version, Item: c.Item, Marks: marks,
			Gain: math.Round(c.Gain*10) / 10, Omit: c.Omit, Keep: c.Keep}
	}
	sks := make([]recSpan, len(q.Skips))
	for i, k := range q.Skips {
		sks[i] = recSpan{roundMS(k.Start), roundMS(k.End)}
	}
	r.Chapters, _ = json.Marshal(chs)
	r.Skips, _ = json.Marshal(sks)
	r.Peaks, msg = peaksOf(q.Peaks)
	return r, msg
}

// peaksOf validates browser peaks (nil: none sent).
func peaksOf(p *[]int) (json.RawMessage, string) {
	if p == nil {
		return nil, ""
	}
	if len(*p) > maxPeaks || len(*p)%2 != 0 {
		return nil, "peaks: at most 16384 values, min/max pairs"
	}
	for _, v := range *p {
		if v < -128 || v > 127 {
			return nil, "peaks must be int8"
		}
	}
	b, _ := json.Marshal(*p)
	return b, ""
}

// ---------- handlers ----------

func (s *server) listRecordings(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	if v := r.URL.Query(); v.Has("overview") {
		if !store.Full(m.Tier) {
			writeErr(w, http.StatusForbidden, "members only")
			return
		}
		q := store.OverviewQuery{Scope: v.Get("overview"), Text: strings.TrimSpace(v.Get("q")), Limit: 20}
		if q.Scope != "songs" && q.Scope != "whole" && q.Scope != "loose" {
			writeErr(w, http.StatusBadRequest, "invalid overview")
			return
		}
		for _, p := range []struct {
			name   string
			dest   *int
			lo, hi int
		}{
			{"limit", &q.Limit, 1, 50}, {"offset", &q.Offset, 0, 1000000000}, {"year", &q.Year, 0, 9999}, {"month", &q.Month, 0, 12},
		} {
			if !v.Has(p.name) {
				continue
			}
			n, err := strconv.Atoi(v.Get(p.name))
			if err != nil || n < p.lo || n > p.hi {
				writeErr(w, http.StatusBadRequest, "invalid "+p.name)
				return
			}
			*p.dest = n
		}
		page, err := s.st.RecordingOverview(r.Context(), m.Workspace.ID, m.ID, q)
		if err != nil {
			serverErr(w, err)
			return
		}
		writeJSON(w, http.StatusOK, page)
		return
	}
	var rs []store.Recording
	var err error
	if b, _ := strconv.ParseInt(r.URL.Query().Get("batch"), 10, 64); b > 0 {
		rs, err = s.st.BatchRecordings(r.Context(), m.Workspace.ID, m.ID, b) // one sessie's takes (?batch=)
	} else {
		rs, err = s.st.Recordings(r.Context(), m.Workspace.ID, m.ID)
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	marks, err := s.st.VisibleCommentMarks(r.Context(), m)
	if err != nil {
		serverErr(w, err)
		return
	}
	out := make([]recView, len(rs))
	for i, rec := range rs {
		out[i] = s.captureView(rec, m.ID)
		out[i].Comments = marks.Count(rec.ID)
	}
	writeJSON(w, http.StatusOK, out)
}

// recording loads one recording of the member's band, writing 404 if not
// found or not theirs to see: unfinished uploads exist only for their
// uploader, private rounds only for the uploader and their helpers, a
// condensed version only for those who see its parent. Every recording
// endpoint goes through here.
func (s *server) recording(w http.ResponseWriter, r *http.Request) (store.Recording, bool) {
	id, ok := pathID(w, r)
	if !ok {
		return store.Recording{}, false
	}
	m := member(r)
	rec, err := s.st.Recording(r.Context(), m.Workspace.ID, id)
	if err == nil {
		var see bool
		if see, err = s.st.CanSee(r.Context(), m.Workspace.ID, rec, m.ID); err == nil && !see {
			err = store.ErrNotFound
		}
	}
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not found")
		return rec, false
	}
	if err != nil {
		serverErr(w, err)
		return rec, false
	}
	if !pupilWall(w, r, rec) { // a pupil's take: only its own routes (lessoninbox.go)
		return rec, false
	}
	return rec, s.checkCapture(w, r, rec)
}

func (s *server) getRecording(w http.ResponseWriter, r *http.Request) {
	if rec, ok := s.recording(w, r); ok {
		v := s.fullView(r, rec)
		if rec.Pupil { // the teacher opens a pupil's take: its head, and it is seen (lessoninbox.go)
			v.PupilTake = s.pupilHead(r.Context(), member(r).Workspace.ID, rec)
			s.st.MarkPupilTakeSeen(r.Context(), rec.ID)
		}
		writeJSON(w, http.StatusOK, v)
	}
}

// recView is a recording with the server jobs that run or wait for it and,
// for one recording opened by someone who may see it, the publication state
// of its chapters (takes) and the disk space deleting it would free.
type recView struct {
	store.Recording
	Channels       int   `json:"channels,omitempty"`
	ContinuationOf int64 `json:"continuation_of,omitempty"`

	PartsReady bool `json:"parts_ready,omitempty"`
	// Comments: in the list, the remarks the viewer may read on it (G25 B3).
	Comments  int          `json:"comments,omitempty"`
	Jobs      []jobView    `json:"jobs,omitempty"`
	Published []chapterPub `json:"published,omitempty"`
	HasTakes  bool         `json:"has_takes,omitempty"`
	Processed bool         `json:"processed,omitempty"`
	Editions  []takeRef    `json:"editions,omitempty"`  // the takes in Published the viewer may see (the editor's "Gepubliceerd als")
	SourceRef *takeRef     `json:"source,omitempty"`    // a take's source, for its uploader only (the editor's "Editie van")
	ReadOnly  bool         `json:"read_only,omitempty"` // a take the viewer may not edit (only markers and comments)
	Disk      int64        `json:"disk,omitempty"`
	Hub       bool         `json:"hub,omitempty"`        // a take the band put in the hub (pleinen.go): plein cards may carry it
	BandPage  string       `json:"band_page,omitempty"`  // a published take on the band page (bandpage.go): "bands" (signed in) or "public"
	Release   int64        `json:"release,omitempty"`    // a live release, or a reservation for lids only
	ReleaseAt int64        `json:"release_at,omitempty"` // scheduled time for that reservation
	File      *fileMeta    `json:"file_meta,omitempty"`  // what the recorder wrote in the file, only in the uploader's /complete answer
	// PupilTake: a pupil's take through a lesbrief, for its teacher (lessoninbox.go).
	PupilTake *store.PupilTake `json:"pupil_take,omitempty"`
}

// takeRef names a take or a take's source.
type takeRef struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
}

// fullView is view plus the publication and disk use (rec was checked
// visible). A take names its source only to its uploader (the source's
// uploader too), and only while the source exists: never to the band.
func (s *server) fullView(r *http.Request, rec store.Recording) recView {
	v := s.captureView(rec, member(r).ID)
	if rec.Parent != 0 || rec.State == "uploading" {
		return v
	}
	m := member(r)
	v.Published = s.publication(r.Context(), m.Workspace.ID, rec, m.ID)
	// A cut can outlive its chapter. Keep the uploader's processing action
	// available even if it is no longer listed in the editor's chapter map.
	if !rec.Take && !rec.Loose() {
		v.HasTakes = s.st.HasPublishedTakes(r.Context(), m.Workspace.ID, rec.ID)
	}
	if rec.Take && rec.Source == 0 && rec.Uploader == m.ID && rec.Batch != 0 {
		v.Processed = s.st.BatchProcessed(r.Context(), m, rec.Batch)
	}
	for _, p := range v.Published {
		if p.Take != 0 {
			v.Editions = append(v.Editions, takeRef{p.Take, p.Name})
		}
	}
	v.Disk = s.diskUse(rec)
	// A processing machine may have disconnected since the upload. Read
	// retained steps here without adding a lookup to every library row.
	if !s.ffEnabled() && len(s.remoteKinds()) == 0 {
		v.Jobs = s.jobs.recorded(rec.ID)
	}
	if store.Full(m.Tier) {
		v.Jobs = append(v.Jobs, s.timingSteps(r.Context(), m.Workspace.ID, rec.ID)...)
	}
	s.annotate(r.Context(), v.Jobs)
	if store.Full(m.Tier) {
		if parts, err := s.st.Parts(r.Context(), m.Workspace.ID, rec.ID, m.ID); err == nil {
			v.Disk += parts.Bytes
		}
	}
	v.Hub = rec.Take && store.Full(m.Tier) && s.st.IsHubTake(r.Context(), m.Workspace.ID, rec.ID)
	if rec.Take && rec.Published() && store.Full(m.Tier) {
		if pinned, public, own := s.st.TakeMarks(r.Context(), m.Workspace.ID, rec.ID); public && own {
			v.BandPage = "public"
		} else if pinned {
			v.BandPage = "bands"
		}
		v.Release, v.ReleaseAt = s.st.TakeRelease(r.Context(), rec.ID, m.Tier == store.TierLid)
	}
	v.ReadOnly = !s.mayEditTake(r.Context(), rec, m.ID)
	if rec.Take && rec.Source != 0 && rec.Uploader == m.ID {
		if src, err := s.st.Recording(r.Context(), m.Workspace.ID, rec.Source); err == nil && src.Uploader == m.ID && src.Parent == 0 {
			v.SourceRef = &takeRef{src.ID, src.Name}
		}
	}
	return v
}

// mayEditTake: a take is edited by its uploader and the helpers of its
// source (TAKES Q8); the rest of the band adds markers and comments. Any
// other recording: whoever sees it (as before).
func (s *server) mayEditTake(ctx context.Context, rec store.Recording, m int64) bool {
	if !rec.Take || rec.Uploader == m {
		return true
	}
	return rec.Source != 0 && s.st.IsHelper(ctx, rec.Source, m)
}

// marksOnly keeps old as it is but for the markers of its chapters, taken
// from rec by chapter id: what a bandmate may change on someone's take.
func marksOnly(old, rec store.Recording) store.Recording {
	var oc, nc []recChapter
	json.Unmarshal(old.Chapters, &oc)
	json.Unmarshal(rec.Chapters, &nc)
	byID := map[string][]recMark{}
	for _, c := range nc {
		byID[c.ID] = c.Marks
	}
	for i := range oc {
		if mk, ok := byID[oc[i].ID]; ok {
			oc[i].Marks = mk
		}
	}
	out := old
	out.Chapters, _ = json.Marshal(oc)
	out.Peaks = nil
	return out
}

func (s *server) view(rec store.Recording) recView {
	return recView{Recording: rec, Jobs: s.jobs.of(rec.ID)}
}

// writeRecording answers with the recording as it is now.
func (s *server) writeRecording(w http.ResponseWriter, r *http.Request, id int64) {
	rec, err := s.st.Recording(r.Context(), member(r).Workspace.ID, id)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, s.fullView(r, rec))
}

func (s *server) createRecording(w http.ResponseWriter, r *http.Request) {
	var q recReq
	if !readJSON(w, r, &q) {
		return
	}
	request, valid := q.captureRequest()
	if !valid {
		writeErr(w, http.StatusBadRequest, "invalid capture metadata")
		return
	}
	m := member(r)
	if request != nil {
		// Check before quota admission. An identical retry consumes no
		// additional space even if the band used its last byte.
		lock := &s.captureLocks[int(request.Token[0])%len(s.captureLocks)]
		lock.Lock()
		defer lock.Unlock()
		prior, err := s.st.CaptureReplay(r.Context(), m, request)
		if errors.Is(err, store.ErrConflict) {
			writeErr(w, http.StatusConflict, "local draft changed or discarded")
			return
		}
		if err != nil {
			serverErr(w, err)
			return
		}
		if prior.ID != 0 {
			s.recAudience(w, r, prior)
			writeJSON(w, http.StatusOK, s.captureView(prior, m.ID))
			return
		}
	}
	var rec store.Recording
	msg := ""
	if q.Parent != 0 {
		rec, msg = s.shortMeta(w, r, &q)
		if rec.Parent == 0 {
			return // shortMeta wrote the error
		}
	} else if q.TakeOf != 0 {
		if rec = s.takeUpload(w, r, &q); rec.SourceRev == 0 {
			return // takeUpload wrote the error
		}
	} else {
		rec, msg = q.meta()
		if msg == "" {
			msg = s.startedNight(r, &q, &rec)
		}
		if msg == "" {
			msg = s.applyTrack(r.Context(), member(r).Workspace.ID, &rec, q.Kind, q.Song, q.Version, q.StemGroup, q.StemLabel, q.OwnWork)
		}
		if msg == "" {
			// A session without one follows its event (the store's default).
			rec.Origin, msg = originFor(rec.Kind, q.Origin, "", rec.SongID != 0)
		}
	}
	if msg != "" {
		writeErr(w, http.StatusBadRequest, msg)
		return
	}
	if s.namesQuoteSong(r.Context(), member(r).Workspace.ID, store.Recording{}, rec) {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "no song text in a name", "lyrics": true})
		return
	}
	if !s.fileAllowed(w, r, q.Size, s.recMax) {
		return
	}
	if err := os.MkdirAll(s.recDir, 0o700); err != nil {
		serverErr(w, err)
		return
	}
	if q.ReleaseMaster {
		if m.Tier != store.TierLid || rec.Parent != 0 || rec.SourceRev != 0 || rec.Origin != store.OriginStudio || rec.Kind != store.KindHome {
			writeErr(w, 400, "invalid studio master")
			return
		}
		rec.ReleaseMaster = true
	}
	rec.Size = q.Size
	rec.InputChannels, rec.ContinuationOf = q.Channels, q.ContinuationOf
	if !s.admitActivity(w, r, "recording") {
		return
	}
	defer s.admissions.Add(-1)
	err := s.reserveUpload(w, r, q.Size, false, func() error {
		var err error
		rec, err = s.admitRecording(r.Context(), m, rec, request)
		return err
	})
	if errors.Is(err, errPlanLimit) {
		return
	}
	if errors.Is(err, store.ErrCapturePending) {
		writeErr(w, http.StatusTooEarly, "register previous recording first")
		return
	}
	if errors.Is(err, store.ErrConflict) {
		writeErr(w, http.StatusConflict, "previous recording unavailable")
		return
	}
	if errors.Is(err, errDiskFull) {
		writeErr(w, http.StatusInsufficientStorage, "not enough disk space")
		return
	}
	if err == nil {
		s.recAudience(w, r, rec) // an upload in progress: its uploader only
	}
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusBadRequest, "unknown event or setlist")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, s.captureView(rec, m.ID))
}

// startedNight puts a session recorded in the browser right now, without an
// event of its own, on tonight's planner event (store.PickEvent), or else on
// the session day (until 04:00 the evening before). An upload of a file, or a
// recording whose event was picked by hand, keeps what it says.
func (s *server) startedNight(r *http.Request, q *recReq, rec *store.Recording) string {
	if q.Started == "" || q.Event != 0 || (q.Kind != "" && q.Kind != store.KindSession) {
		return ""
	}
	now, err := time.Parse("2006-01-02T15:04", q.Started)
	if err != nil {
		return "started must be YYYY-MM-DDTHH:MM"
	}
	rec.Day = store.SessionDay(now)
	ev, ok, err := s.st.EventAt(r.Context(), member(r).Workspace.ID, now)
	if err == nil && ok {
		rec.Day, rec.Part, rec.Event = ev.Day, ev.Part, ev.ID
	}
	return ""
}

// purgeAbandoned drops uploads nobody continued for a week.
func (s *server) purgeAbandoned(ctx context.Context, now time.Time) {
	before := now.Add(-abandonedAfter).Unix()
	old, err := s.st.AbandonedUploads(ctx, before)
	if err != nil {
		return
	}
	for _, a := range old {
		unlock := s.recLocks.lock(a.ID)
		// Deletion queues the exact files for this maintenance pass.
		_, err = s.st.DeleteAbandonedUpload(ctx, a, before)
		unlock()
		if err != nil {
			return
		}
	}
}

// A completion can be interrupted after installing the audio but before
// committing its new state. Resume and verify the same bytes in either case.
func (s *server) uploadFile(rec store.Recording, flags int) (*os.File, error) {
	path := s.partPath(rec.ID)
	info, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) && rec.Received == rec.Size && rec.Ext != "" {
		path = s.audioPath(rec.ID, rec.Ext)
		info, err = os.Lstat(path)
		if err == nil && info.Size() != rec.Size {
			return nil, os.ErrInvalid
		}
	}
	if errors.Is(err, os.ErrNotExist) && rec.Received == 0 && flags == os.O_WRONLY {
		return os.OpenFile(path, flags|os.O_CREATE|os.O_EXCL, 0600)
	}
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() || info.Size() < rec.Received {
		return nil, os.ErrInvalid
	}
	return os.OpenFile(path, flags, 0)
}

func (s *server) installUpload(rec store.Recording) error {
	f, err := s.uploadFile(rec, os.O_WRONLY)
	if err != nil {
		return err
	}
	defer f.Close()
	final := s.audioPath(rec.ID, rec.Ext)
	if f.Name() != final {
		// Only discard an unacknowledged suffix. Never extend a short file.
		if err = f.Truncate(rec.Size); err != nil {
			return err
		}
		if err = f.Sync(); err != nil {
			return err
		}
		if err = os.Link(f.Name(), final); err != nil {
			if !errors.Is(err, os.ErrExist) {
				return err
			}
			a, e := f.Stat()
			b, e2 := os.Lstat(final)
			if e != nil || e2 != nil || !os.SameFile(a, b) {
				return err
			}
		}
		if err = syncDirectory(s.recDir); err != nil {
			return err
		}
		if err = os.Remove(f.Name()); err != nil {
			return err
		}
	}
	return syncDirectory(s.recDir)
}

// verifyUpload compares every previously accepted byte, including a partial
// final chunk. Only the uploader may verify. No file data leaves the server.
func (s *server) verifyUpload(w http.ResponseWriter, r *http.Request) {
	const block int64 = 16 << 20
	var q struct {
		Received int64    `json:"received"`
		Hashes   []string `json:"hashes"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	unlock := s.recLocks.lock(id)
	defer unlock()
	rec, ok := s.recording(w, r)
	if !ok {
		return
	}
	if rec.Uploader != member(r).ID {
		writeErr(w, 403, "uploader only")
		return
	}
	if rec.State != "uploading" || rec.Received != q.Received || q.Received <= 0 || int64(len(q.Hashes)) != (q.Received+block-1)/block {
		writeErr(w, 409, "upload changed")
		return
	}
	f, err := s.uploadFile(rec, os.O_RDONLY)
	if err != nil {
		serverErr(w, err)
		return
	}
	defer f.Close()
	left := q.Received
	for _, digest := range q.Hashes {
		if r.Context().Err() != nil {
			return
		}
		h := sha256.New()
		n, err := io.CopyN(h, f, min(left, block))
		if err != nil {
			serverErr(w, err)
			return
		}
		if hex.EncodeToString(h.Sum(nil)) != digest {
			writeErr(w, 422, "different file")
			return
		}
		left -= n
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) putChunk(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	off, err := strconv.ParseInt(r.URL.Query().Get("offset"), 10, 64)
	if err != nil || off < 0 {
		writeErr(w, http.StatusBadRequest, "offset required")
		return
	}
	if r.ContentLength > maxChunk {
		writeErr(w, http.StatusRequestEntityTooLarge, "chunk too large")
		return
	}
	unlock := s.recLocks.lock(id)
	defer unlock()
	rec, ok := s.recording(w, r)
	if !ok {
		return
	}
	m := member(r)
	switch {
	case rec.Uploader != m.ID:
		writeErr(w, http.StatusForbidden, "only the uploader can upload")
		return
	case rec.State != "uploading":
		writeJSON(w, http.StatusConflict, map[string]any{"error": "complete", "received": rec.Received})
		return
	case off > rec.Received:
		writeJSON(w, http.StatusConflict, map[string]any{"error": "gap", "received": rec.Received})
		return
	}
	if !s.fileAllowed(w, r, rec.Size, s.recMax) {
		return
	}
	limit := min(int64(maxChunk), rec.Size-off)
	body := io.Reader(http.MaxBytesReader(w, r.Body, maxChunk))
	// A stale retry must not overwrite previously verified bytes. Only
	// append the suffix beyond the current offset after checking the overlap.
	if off < rec.Received {
		f, err := s.uploadFile(rec, os.O_RDONLY)
		if err != nil {
			serverErr(w, err)
			return
		}
		defer f.Close()
		buf, prev := make([]byte, 64<<10), make([]byte, 64<<10)
		for off < rec.Received {
			n, err := io.ReadFull(body, buf[:min(int64(len(buf)), rec.Received-off)])
			if err != nil && err != io.EOF && err != io.ErrUnexpectedEOF {
				writeErr(w, 400, "incomplete retry")
				return
			}
			if n == 0 {
				writeJSON(w, 200, map[string]any{"received": rec.Received})
				return
			}
			if _, err = f.ReadAt(prev[:n], off); err != nil {
				serverErr(w, err)
				return
			}
			if !bytes.Equal(prev[:n], buf[:n]) {
				writeErr(w, 422, "different file")
				return
			}
			off += int64(n)
			limit -= int64(n)
		}
	}
	if off == 0 {
		head := make([]byte, min(16, rec.Size))
		n, _ := io.ReadFull(body, head)
		head = head[:n]
		ext, mime := sniffAudio(head)
		if ext == "" {
			// Not audio (an HTML or script file renamed .mp3, say): drop the upload.
			s.st.DeleteRecording(r.Context(), m.Workspace.ID, rec.ID)
			s.removeFiles(rec)
			writeErr(w, http.StatusUnsupportedMediaType, "not a supported audio file")
			return
		}
		if ext != rec.Ext {
			if err := s.st.SetRecordingType(r.Context(), rec.ID, ext, mime); err != nil {
				serverErr(w, err)
				return
			}
		}
		body = io.MultiReader(bytes.NewReader(head), body)
	}
	f, err := s.uploadFile(rec, os.O_WRONLY)
	if err != nil {
		serverErr(w, err)
		return
	}
	n, err := io.Copy(io.NewOffsetWriter(f, off), io.LimitReader(body, limit+1))
	syncErr := f.Sync()
	if cerr := f.Close(); syncErr == nil {
		syncErr = cerr
	}
	if syncErr == nil && off == 0 {
		syncErr = syncDirectory(s.recDir)
	}
	if syncErr != nil {
		serverErr(w, syncErr)
		return
	}
	over := n > limit
	n = min(n, limit)
	// Bytes that made it to disk are real data, even if the request broke off.
	if got := off + n; got > rec.Received {
		if serr := s.st.SetReceived(r.Context(), rec.ID, got); serr != nil {
			serverErr(w, serr)
			return
		}
		rec.Received = got
	}
	switch {
	case over:
		writeJSON(w, http.StatusRequestEntityTooLarge, map[string]any{"error": "chunk too large or past the declared size", "received": rec.Received})
	case errors.Is(err, syscall.ENOSPC):
		writeJSON(w, http.StatusInsufficientStorage, map[string]any{"error": "disk full", "received": rec.Received})
	case err != nil:
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "upload interrupted", "received": rec.Received})
	default:
		writeJSON(w, http.StatusOK, map[string]any{"received": rec.Received})
	}
}

func (s *server) completeRecording(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	unlock := s.recLocks.lock(id)
	defer unlock()
	rec, ok := s.recording(w, r)
	if !ok {
		return
	}
	m := member(r)
	if rec.State != "uploading" { // already done: idempotent
		s.recAudience(w, r, rec)
		v := s.captureView(rec, m.ID)
		v.File = s.fileMeta(rec, m.ID) // a retry after a lost answer still gets the markers
		writeJSON(w, http.StatusOK, v)
		return
	}
	if rec.Uploader != m.ID {
		writeErr(w, http.StatusForbidden, "only the uploader can upload")
		return
	}
	// A recording made in the browser declares a generous size up front and
	// its real size when it is done: everything received, nothing more.
	var fin struct {
		Size     int64   `json:"size"`
		Duration float64 `json:"duration"`
	}
	if r.ContentLength > 0 && !readJSON(w, r, &fin) {
		return
	}
	if fin.Duration < 0 || fin.Duration > maxRecDuration || (fin.Duration > 0 && (rec.Parent != 0 || rec.Take)) {
		writeErr(w, http.StatusBadRequest, "bad capture duration")
		return
	}
	if fin.Size > 0 && fin.Size != rec.Size {
		if fin.Size > rec.Size || fin.Size != rec.Received {
			writeJSON(w, http.StatusConflict, map[string]any{"error": "size must be what was received", "received": rec.Received})
			return
		}
		if err := s.st.SetRecordingSize(r.Context(), rec.ID, fin.Size); err != nil {
			serverErr(w, err)
			return
		}
		rec.Size = fin.Size
	}
	if !s.fileAllowed(w, r, rec.Size, s.recMax) {
		return
	}
	if rec.Received != rec.Size || rec.Ext == "" {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "incomplete", "received": rec.Received})
		return
	}
	if err := s.installUpload(rec); err != nil {
		serverErr(w, err)
		return
	}
	// Browser takes must never pass through an independently committed
	// draft. A failed publication must remain retryable and private.
	if !rec.Take {
		if err := s.st.CompleteRecording(r.Context(), m.Workspace.ID, rec.ID, roundMS(fin.Duration)); err != nil {
			serverErr(w, err)
			return
		}
	}
	if rec.Parent != 0 {
		s.dropShorts(r.Context(), m.Workspace.ID, rec.Parent, rec.ID)
	} else if rec.Take {
		// A browser-rendered take: new audio for the chapter's take, or a new
		// take; either way the band's the moment it is complete.
		id, err := s.completeTake(r.Context(), m, rec)
		if errors.Is(err, store.ErrStale) || errors.Is(err, store.ErrNotFound) || errors.Is(err, store.ErrConflict) {
			writeErr(w, http.StatusConflict, "recording changed, publish again")
			return
		}
		if err != nil {
			serverErr(w, err)
			return
		}
		take, err := s.st.Recording(r.Context(), m.Workspace.ID, id)
		if err != nil {
			serverErr(w, err)
			return
		}
		s.recAudience(w, r, take)
		writeJSON(w, http.StatusOK, s.view(take))
		return
	} else {
		s.derive(m.Workspace.ID, rec.ID)
	}
	rec, err := s.st.Recording(r.Context(), m.Workspace.ID, rec.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	s.recAudience(w, r, rec)
	v := s.captureView(rec, m.ID)
	v.File = s.fileMeta(rec, m.ID)
	writeJSON(w, http.StatusOK, v)
}

// fileMeta is what a recorder wrote in an uploaded WAV that the editor uses:
// its marker presses (they become markers on the chapters, as the browser
// recorder's do) and its start time when plausible (the uploader's browser
// sets the clock from it, in its own time zone). Only for the uploader of a
// complete source upload; nothing of it is stored here, and the rest of the
// header is never read.
type fileMeta struct {
	Marks []wavmeta.Mark `json:"marks,omitempty"`
	Start string         `json:"start,omitempty"` // local wall-clock time, no zone
}

func (s *server) fileMeta(rec store.Recording, viewer int64) *fileMeta {
	if rec.Uploader != viewer || rec.Take || rec.Parent != 0 || rec.Ext != "wav" || rec.State == "uploading" {
		return nil
	}
	f, err := os.Open(s.audioPath(rec.ID, rec.Ext))
	if err != nil {
		return nil // stored elsewhere already, or gone: the upload stands without it
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return nil
	}
	wm := wavmeta.Read(f, info.Size())
	out := &fileMeta{Marks: wm.Marks}
	if wavmeta.Plausible(wm.Origin, rec.Day, time.Now()) {
		out.Start = wm.Origin
	}
	if len(out.Marks) == 0 && out.Start == "" {
		return nil
	}
	return out
}

// putRecording needs the rev the client last saw; a stale rev gets 409 + current.
func (s *server) putRecording(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var q recReq
	if !readJSON(w, r, &q) {
		return
	}
	if q.Rev <= 0 {
		writeErr(w, http.StatusBadRequest, "rev required")
		return
	}
	m := member(r)
	old, ok := s.recording(w, r)
	if !ok {
		return
	}
	if old.Parent != 0 {
		writeErr(w, http.StatusBadRequest, "a condensed version cannot be edited")
		return
	}
	s.recAudience(w, r, old)
	if old.Probed {
		// The server measured the duration: it stands, and spans the
		// browser placed past it (its own estimate was longer) are clipped.
		q.anchor(q.Duration, old.Duration)
		q.Duration = old.Duration
	}
	songs, err := s.st.SongIDs(r.Context(), m.Workspace.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	rec, msg := q.edit(songs)
	if msg == "" {
		if rec.Chapters, err = s.tagChapters(r.Context(), m.Workspace.ID, rec.Chapters, old.Chapters); err != nil {
			serverErr(w, err)
			return
		}
	}
	lv, msg2 := q.levels()
	if msg == "" {
		msg = msg2
	}
	if msg != "" {
		writeErr(w, http.StatusBadRequest, msg)
		return
	}
	rec.ID = id
	if old.Loose() {
		rec = keepTrack(old, rec)
	}
	if !s.mayEditTake(r.Context(), old, m.ID) {
		// Someone else's take: only its markers change; everything else stays
		// as its uploader left it (levels included).
		rec = marksOnly(old, rec)
		lv = store.Levels{}
	}
	if s.namesQuoteSong(r.Context(), m.Workspace.ID, old, rec) {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "no song text in a name", "lyrics": true})
		return
	}
	cur, err := s.st.UpdateRecording(r.Context(), m.Workspace.ID, m.ID, q.Rev, rec, lv)
	if err == nil || errors.Is(err, store.ErrStale) {
		if visible, e := s.st.CanSee(r.Context(), m.Workspace.ID, cur, m.ID); e != nil {
			err = e
		} else if !visible {
			err = store.ErrNotFound
		}
	}
	switch {
	case errors.Is(err, store.ErrStale) && cur.State == "uploading":
		writeErr(w, http.StatusConflict, "upload not complete")
	case errors.Is(err, store.ErrStale):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "stale", "current": s.view(cur)})
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not found (or unknown event or setlist)")
	case err != nil:
		serverErr(w, err)
	default:
		writeJSON(w, http.StatusOK, s.fullView(r, cur))
	}
}

// namesQuoteSong: does a name this save gives (the recording's own, or a
// chapter title, which becomes a take's name) hold a line of any of the
// band's songs (S89, AGENTS rule 1)? A take's name reaches the band page and
// releases. Only names that change are checked, so an older name never
// blocks an edit of something else.
func (s *server) namesQuoteSong(ctx context.Context, ws int64, old, rec store.Recording) bool {
	if rec.Name != old.Name && s.quotesAnySong(ctx, ws, rec.Name) {
		return true
	}
	var was, now []struct {
		Title string `json:"title"`
	}
	json.Unmarshal(old.Chapters, &was)
	json.Unmarshal(rec.Chapters, &now)
	seen := map[string]bool{}
	for _, c := range was {
		seen[c.Title] = true
	}
	for _, c := range now {
		if !seen[c.Title] && s.quotesAnySong(ctx, ws, c.Title) {
			return true
		}
		seen[c.Title] = true
	}
	return false
}

func (s *server) deleteRecording(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	unlock := s.recLocks.lock(id)
	defer unlock()
	cur, ok := s.recording(w, r)
	if !ok {
		return
	}
	m := member(r)
	root, err := s.rootOf(r.Context(), m.Workspace.ID, cur)
	if err != nil {
		serverErr(w, err)
		return
	}
	// A private round is its uploader's: helpers edit it, only the uploader
	// throws it (or its condensed version) away. A band recording: anyone.
	if root.Visibility == "private" && root.Uploader != m.ID && cur.Uploader != m.ID {
		writeErr(w, http.StatusForbidden, "only the uploader deletes a private recording")
		return
	}
	s.recAudience(w, r, cur)
	// A refused deletion must leave condensed versions in place too.
	shorts, err := s.st.Shorts(r.Context(), m.Workspace.ID, id)
	if err != nil {
		serverErr(w, err)
		return
	}
	err = s.st.DeleteUnpublishedRecording(r.Context(), m.Workspace.ID, id)
	if errors.Is(err, store.ErrConflict) {
		writeErr(w, http.StatusConflict, "published session requires uploader confirmation")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	ids := []int64{id}
	for _, sh := range shorts {
		ids = append(ids, sh.ID)
	}
	s.cleanupRecordings(s.jobs.ctx, ids)
	s.cleanRetiredParts(s.jobs.ctx, false)
	w.WriteHeader(http.StatusNoContent)
}

// recordingAudio streams the file with Range support. Never cached by
// proxies (private), and not stored by the browser beyond the request.
func (s *server) recordingAudio(w http.ResponseWriter, r *http.Request) {
	rec, ok := s.recording(w, r)
	if !ok {
		return
	}
	if rec.State == "uploading" {
		writeErr(w, http.StatusNotFound, "upload not complete")
		return
	}
	if rec.Pupil { // never the original (lessoninbox.go)
		s.servePupilAudio(w, r, rec)
		return
	}
	if name, ok := strings.CutPrefix(r.URL.Query().Get("v"), "part:"); ok {
		s.servePart(w, r, rec, name)
		return
	}
	if r.URL.Query().Get("v") == "rlow" {
		if rec.RLow && s.serveListeningFile(w, r, s.derivedPath(rec.ID, "rlow.webm")) {
			return
		}
		if rec.Proxy == "" {
			s.serveOriginalFile(w, r, rec)
			return
		}
	} else if r.URL.Query().Get("v") != "proxy" {
		s.serveOriginalFile(w, r, rec)
		return
	}
	if rec.Proxy == "" {
		writeErr(w, http.StatusNotFound, "no proxy")
		return
	}
	path, mime := s.derivedPath(rec.ID, "proxy."+rec.Proxy), "audio/webm"
	f, err := os.Open(path)
	if err != nil {
		writeErr(w, http.StatusNotFound, "file missing")
		return
	}
	defer f.Close()
	w.Header().Set("Content-Type", mime)
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("Content-Disposition", "inline")
	http.ServeContent(w, r, "", time.Unix(rec.CreatedAt, 0), f)
}

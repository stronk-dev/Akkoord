package server

// A musician's own recordings on the Muzikantkaart (DESIGN §7.0.5, §6.6;
// U71): a solo or practice recording that belongs to the card's account,
// never to a band. Uploaded in Ik → Mijn opnames with the recordings'
// chunked upload and sniffing; with ffmpeg here the server measures it,
// draws an overview waveform and makes a listening copy without the file's
// metadata (title, artist, encoder, cover art); without ffmpeg the browser's
// duration and waveform stay, and an mp3 or wav is served with its tags cut
// out on the fly. The original is placed like a band's recording (the
// recordings data class: the S3 bucket or the machine holding
// class:recordings, by the server's recording policy).
//
// Private to the account until it is chosen as "Zo klinkt het" on the card.
// Then GET /api/muzikanten/{card}/opname plays it to whoever may see the
// card (homeRoutes: signed in with a home; the card on; not someone the
// person blocked). Deleting the recording or the account deletes the files;
// deleting the card keeps them (they are the account's, not the card's);
// each account has a quota (server setting card_quota_mb).
//
//	GET    /api/me/opnames                 {recordings, used, quota, max}
//	POST   /api/me/opnames                 {name, size} -> 201 recording
//	PUT    /api/me/opnames/{id}            {name}
//	DELETE /api/me/opnames/{id}
//	PUT    /api/me/opnames/{id}/chunk?offset=
//	POST   /api/me/opnames/{id}/complete   {size?, duration?, peaks?}
//	GET    /api/me/opnames/{id}/audio      the owner's own playback
//	DELETE /api/me/muzikantkaart           the card; the own recordings stay
//	GET    /api/muzikanten/{id}/opname     Zo klinkt het, by the card's rule

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/stronk-dev/akkoord/internal/recstore"
	"github.com/stronk-dev/akkoord/internal/store"
)

// overviewPairs is the number of min/max pairs of a card recording's waveform.
const overviewPairs = 200

func (s *server) cardRecRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/me/opnames", s.auth(s.recEnabled(s.listCardRecs)))
	mux.Handle("POST /api/me/opnames", s.auth(s.recEnabled(s.createCardRec)))
	mux.Handle("PUT /api/me/opnames/{id}", s.auth(s.recEnabled(s.renameCardRec)))
	mux.Handle("DELETE /api/me/opnames/{id}", s.auth(s.recEnabled(s.deleteCardRec)))
	mux.Handle("PUT /api/me/opnames/{id}/chunk", s.auth(s.recEnabled(s.putCardChunk)))
	mux.Handle("POST /api/me/opnames/{id}/complete", s.auth(s.recEnabled(s.completeCardRec)))
	mux.Handle("GET /api/me/opnames/{id}/audio", s.auth(s.recEnabled(s.ownCardRecAudio)))
	mux.Handle("DELETE /api/me/muzikantkaart", s.auth(s.deleteCard))
	mux.Handle("GET /api/muzikanten/{id}/opname", s.auth(s.recEnabled(s.cardRecAudio)))
}

func (s *server) cardDir() string { return filepath.Join(s.recDir, "card") }
func (s *server) cardPath(id int64, suffix string) string {
	return filepath.Join(s.cardDir(), strconv.FormatInt(id, 10)+"."+suffix)
}

// cardRecView is a card recording as its owner sees it.
type cardRecView struct {
	store.CardRecording
	Audio string `json:"audio"`
	// Shareable: it may be "Zo klinkt het" (a listening copy without
	// metadata, or an mp3 or wav whose tags the server cuts out).
	Shareable bool `json:"shareable"`
	// Working: the server is still measuring it or making the listening copy.
	Working bool `json:"working,omitempty"`
}

func (s *server) cardRecOut(c store.CardRecording) cardRecView {
	return cardRecView{CardRecording: c, Audio: "/api/me/opnames/" + strconv.FormatInt(c.ID, 10) + "/audio",
		Shareable: cardShareable(c), Working: c.State == "ready" && !c.Derived && s.ffEnabled()}
}

// cardShareable: c may be played to others: ready, and either a listening
// copy exists or the original's tags can be cut out here.
func cardShareable(c store.CardRecording) bool {
	return c.Shareable()
}

// ownCardRec loads one of the requester's own recordings (404 otherwise).
func (s *server) ownCardRec(w http.ResponseWriter, r *http.Request) (store.CardRecording, bool) {
	id, ok := pathID(w, r)
	if !ok {
		return store.CardRecording{}, false
	}
	c, err := s.st.CardRecording(r.Context(), id)
	if err != nil || c.Account != member(r).Account {
		writeErr(w, http.StatusNotFound, "not found")
		return store.CardRecording{}, false
	}
	return c, true
}

func (s *server) cardRecsOut(ctx context.Context, acct int64) map[string]any {
	recs, _ := s.st.CardRecordings(ctx, acct)
	out := []cardRecView{}
	for _, c := range recs {
		out = append(out, s.cardRecOut(c))
	}
	return map[string]any{"recordings": out, "used": s.st.CardRecordingsUsed(ctx, acct), "quota": s.st.CardQuota(ctx), "max": s.recMax}
}

func (s *server) listCardRecs(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.cardRecsOut(r.Context(), member(r).Account))
}

func (s *server) createCardRec(w http.ResponseWriter, r *http.Request) {
	var q struct {
		Name            string `json:"name"`
		Size            int64  `json:"size"`
		ExpectedAccount *int64 `json:"expected_account"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	ctx, m := r.Context(), member(r)
	// A device recording may outlive the account session it began in.
	if q.ExpectedAccount != nil && *q.ExpectedAccount != m.Account {
		writeErr(w, http.StatusConflict, "account changed")
		return
	}
	if q.Size <= 0 || s.recMax > 0 && q.Size > s.recMax {
		writeJSON(w, http.StatusRequestEntityTooLarge, map[string]any{"error": "file too large", "max": s.recMax})
		return
	}
	if free, ok := s.recFree(s.recDir); ok && free < uint64(q.Size)+s.recReserve {
		writeErr(w, http.StatusInsufficientStorage, "not enough disk space")
		return
	}
	name := cleanName(q.Name, 80)
	if name == "" {
		name = "Opname"
	}
	if err := os.MkdirAll(s.cardDir(), 0o700); err != nil {
		serverErr(w, err)
		return
	}
	if !s.admitActivity(w, r, "upload") {
		return
	}
	defer s.admissions.Add(-1)
	c, err := s.st.CreateCardRecording(ctx, m.Account, name, q.Size, s.st.CardQuota(ctx))
	if errors.Is(err, store.ErrCardQuota) {
		writeJSON(w, http.StatusInsufficientStorage, map[string]any{"error": "quota", "quota": s.st.CardQuota(ctx), "used": s.st.CardRecordingsUsed(ctx, m.Account)})
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, s.cardRecOut(c))
}

func (s *server) renameCardRec(w http.ResponseWriter, r *http.Request) {
	var q struct {
		Name string `json:"name"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	c, ok := s.ownCardRec(w, r)
	if !ok {
		return
	}
	name := cleanName(q.Name, 80)
	if name == "" {
		writeErr(w, http.StatusBadRequest, "name required")
		return
	}
	if err := s.st.RenameCardRecording(r.Context(), c.Account, c.ID, name); err != nil {
		storeErr(w, err)
		return
	}
	c.Name = name
	writeJSON(w, http.StatusOK, s.cardRecOut(c))
}

func (s *server) deleteCardRec(w http.ResponseWriter, r *http.Request) {
	c, ok := s.ownCardRec(w, r)
	if !ok {
		return
	}
	unlock := s.cardLocks.lock(c.ID)
	defer unlock()
	if _, err := s.st.DeleteCardRecording(r.Context(), c.Account, c.ID); err != nil {
		storeErr(w, err)
		return
	}
	s.removeCardFiles(c.ID)
	w.WriteHeader(http.StatusNoContent)
}

// deleteCard deletes the person's Muzikantkaart. Their own recordings stay
// (they are the account's, not the card's) and are listed again on the
// next GET /api/me/muzikantkaart.
func (s *server) deleteCard(w http.ResponseWriter, r *http.Request) {
	if err := s.st.DeleteCard(r.Context(), member(r).Account); err != nil {
		serverErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) putCardChunk(w http.ResponseWriter, r *http.Request) {
	off, err := strconv.ParseInt(r.URL.Query().Get("offset"), 10, 64)
	if err != nil || off < 0 {
		writeErr(w, http.StatusBadRequest, "offset required")
		return
	}
	if r.ContentLength > maxChunk {
		writeErr(w, http.StatusRequestEntityTooLarge, "chunk too large")
		return
	}
	c, ok := s.ownCardRec(w, r)
	if !ok {
		return
	}
	unlock := s.cardLocks.lock(c.ID)
	defer unlock()
	if c, err = s.st.CardRecording(r.Context(), c.ID); err != nil {
		storeErr(w, err)
		return
	}
	switch {
	case c.State != "uploading":
		writeJSON(w, http.StatusConflict, map[string]any{"error": "complete", "received": c.Received})
		return
	case off != c.Received: // a retry or a gap: the client resumes from what is on disk
		writeJSON(w, http.StatusConflict, map[string]any{"error": "gap", "received": c.Received})
		return
	}
	limit := c.Size - off
	body := io.Reader(http.MaxBytesReader(w, r.Body, maxChunk))
	if off == 0 {
		head := make([]byte, min(16, c.Size))
		n, _ := io.ReadFull(body, head)
		head = head[:n]
		ext, mime := sniffAudio(head)
		if ext == "" { // not audio, whatever its name: drop the upload
			s.st.DeleteCardRecording(r.Context(), c.Account, c.ID)
			s.removeCardFiles(c.ID)
			writeErr(w, http.StatusUnsupportedMediaType, "not a supported audio file")
			return
		}
		if err := s.st.SetCardRecordingType(r.Context(), c.ID, ext, mime); err != nil {
			serverErr(w, err)
			return
		}
		body = io.MultiReader(bytes.NewReader(head), body)
	}
	flags := os.O_WRONLY
	if off == 0 {
		flags |= os.O_CREATE | os.O_TRUNC
	}
	f, err := os.OpenFile(s.cardPath(c.ID, "part"), flags, 0o600)
	if err != nil {
		serverErr(w, err)
		return
	}
	n, err := io.Copy(io.NewOffsetWriter(f, off), io.LimitReader(body, limit+1))
	syncErr := f.Sync()
	if cerr := f.Close(); syncErr == nil {
		syncErr = cerr
	}
	if syncErr != nil {
		serverErr(w, syncErr)
		return
	}
	over := n > limit
	n = min(n, limit)
	if n > 0 {
		if serr := s.st.SetCardReceived(r.Context(), c.ID, off+n); serr != nil {
			serverErr(w, serr)
			return
		}
	}
	got := off + n
	switch {
	case over:
		writeJSON(w, http.StatusRequestEntityTooLarge, map[string]any{"error": "chunk too large or past the declared size", "received": got})
	case err != nil:
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "upload interrupted", "received": got})
	default:
		writeJSON(w, http.StatusOK, map[string]any{"received": got})
	}
}

func (s *server) completeCardRec(w http.ResponseWriter, r *http.Request) {
	var fin struct {
		Size     int64   `json:"size"`
		Duration float64 `json:"duration"`
		Peaks    *[]int  `json:"peaks"`
	}
	if r.ContentLength > 0 && !readJSON(w, r, &fin) {
		return
	}
	c, ok := s.ownCardRec(w, r)
	if !ok {
		return
	}
	unlock := s.cardLocks.lock(c.ID)
	defer unlock()
	ctx := r.Context()
	c, err := s.st.CardRecording(ctx, c.ID)
	if err != nil {
		storeErr(w, err)
		return
	}
	if c.State != "uploading" { // already done: idempotent
		writeJSON(w, http.StatusOK, s.cardRecOut(c))
		return
	}
	if fin.Duration < 0 || fin.Duration > maxRecDuration {
		writeErr(w, http.StatusBadRequest, "bad duration")
		return
	}
	peaks, msg := peaksOf(fin.Peaks)
	if msg != "" {
		writeErr(w, http.StatusBadRequest, msg)
		return
	}
	if fin.Size > 0 && fin.Size != c.Size {
		if fin.Size > c.Size || fin.Size != c.Received {
			writeJSON(w, http.StatusConflict, map[string]any{"error": "size must be what was received", "received": c.Received})
			return
		}
		if err := s.st.SetCardRecordingSize(ctx, c.ID, fin.Size); err != nil {
			serverErr(w, err)
			return
		}
		c.Size = fin.Size
	}
	if c.Received != c.Size || c.Ext == "" {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "incomplete", "received": c.Received})
		return
	}
	part := s.cardPath(c.ID, "part")
	if err := os.Truncate(part, c.Size); err != nil {
		serverErr(w, err)
		return
	}
	if err := os.Rename(part, s.cardPath(c.ID, c.Ext)); err != nil {
		serverErr(w, err)
		return
	}
	syncDirectory(s.cardDir())
	if err := s.st.CompleteCardRecording(ctx, c.ID, roundMS(fin.Duration), peaks); err != nil {
		serverErr(w, err)
		return
	}
	s.queueCardWork(c.ID)
	if c, err = s.st.CardRecording(ctx, c.ID); err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, s.cardRecOut(c))
}

// ---------- playback ----------

func (s *server) ownCardRecAudio(w http.ResponseWriter, r *http.Request) {
	c, ok := s.ownCardRec(w, r)
	if !ok {
		return
	}
	if c.State != "ready" {
		writeErr(w, http.StatusNotFound, "not ready")
		return
	}
	if r.URL.Query().Get("dl") == "1" {
		c.Proxy = ""
	}
	s.serveCardRec(w, r, personalSample{CardRecording: c}, true)
}

// cardRecAudio: "Zo klinkt het" from the card's own recordings, for whoever
// may see the card (CardOf: on, not in memoriam), never to someone the
// person blocked, and only the recording the person chose.
func (s *server) cardRecAudio(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	ctx, m := r.Context(), member(r)
	rec, ok := s.cardSampleRec(ctx, m.Account, id)
	if !ok {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	s.serveCardRec(w, r, rec, rec.Account == m.Account)
}

type personalSample struct {
	store.CardRecording
	detached bool
}

func detachedSample(o store.OwnRecording, acct int64) store.CardRecording {
	return store.CardRecording{Account: acct, ID: o.ID, Name: o.Name, Created: o.CreatedAt * 1000, Size: o.Size, Duration: o.Duration, Proxy: o.Proxy, Ext: o.Ext, Mime: o.Mime, State: "ready"}
}

// Recheck both the card and the exact source at every read. A band's own
// recordings and a different account's library never qualify.
func (s *server) cardSampleRec(ctx context.Context, viewer, id int64) (personalSample, bool) {
	c, err := s.st.CardOf(ctx, viewer, id)
	if err != nil || c.Sample != 0 || (c.SampleRec == 0 && c.SampleOwn == 0) || s.st.BlockedBy(ctx, c.Acct, viewer) || s.st.BlockedBy(ctx, viewer, c.Acct) {
		return personalSample{}, false
	}
	if c.SampleOwn != 0 {
		o, err := s.st.OwnRecordingOf(ctx, c.Acct, c.SampleOwn)
		rec := detachedSample(o, c.Acct)
		return personalSample{CardRecording: rec, detached: true}, err == nil && cardShareable(rec)
	}
	rec, err := s.st.CardRecording(ctx, c.SampleRec)
	return personalSample{CardRecording: rec}, err == nil && rec.Account == c.Acct && cardShareable(rec)
}

// serveCardRec streams the listening copy when there is one; else the
// original, to others only with its tags cut out (mp3, wav).
func (s *server) serveCardRec(w http.ResponseWriter, r *http.Request, c personalSample, owner bool) {
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("Content-Disposition", "inline")
	if c.Proxy != "" {
		path := s.cardPath(c.ID, "proxy."+c.Proxy)
		if c.detached {
			path = s.derivedPath(c.ID, "proxy."+c.Proxy)
		}
		if f, err := os.Open(path); err == nil {
			defer f.Close()
			w.Header().Set("Content-Type", "audio/webm")
			http.ServeContent(w, r, "", time.UnixMilli(c.Created), f)
			return
		}
	}
	if !owner && c.Ext != "mp3" && c.Ext != "wav" {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	var f io.ReadSeekCloser
	var err error
	if c.detached {
		f, err = s.original(r.Context(), c.ID, c.Ext)
	} else {
		f, err = s.cardOriginal(r.Context(), c.CardRecording)
	}
	if err != nil {
		audioReadError(w, err)
		return
	}
	defer f.Close()
	var rs io.ReadSeeker = f
	if !owner {
		if rs, err = strippedAudio(f, c.Ext, c.Size); err != nil {
			writeErr(w, http.StatusNotFound, "not found")
			return
		}
	}
	w.Header().Set("Content-Type", c.Mime)
	http.ServeContent(w, r, "", time.UnixMilli(c.Created), rs)
}

// cardOriginal opens the original wherever its placement keeps it. Never a
// redirect to the target.
func (s *server) cardOriginal(ctx context.Context, c store.CardRecording) (io.ReadSeekCloser, error) {
	if c.Local {
		if f, err := os.Open(s.cardPath(c.ID, c.Ext)); err == nil {
			return f, nil
		}
	}
	if c.Remote && c.Key != "" && c.Target == s.target && s.remote != nil {
		return s.remote.Get(ctx, c.Key)
	}
	if c.Remote && isVaultTarget(c.Target) {
		return nil, recstore.ErrUnavailable
	}
	return nil, os.ErrNotExist
}

// ---------- tags cut out without ffmpeg ----------

// strippedAudio is the audio of an mp3 without its ID3v2, APEv2 and ID3v1
// tags, or a wav with only its fmt and data chunks (LIST, id3 and other
// chunks dropped), as a seekable view of the original.
func strippedAudio(f io.ReadSeeker, ext string, size int64) (io.ReadSeeker, error) {
	at := readerAt(f)
	switch ext {
	case "mp3":
		start, end := int64(0), size
		head := make([]byte, 10)
		for start+10 <= end {
			if _, err := at.ReadAt(head, start); err != nil || string(head[:3]) != "ID3" {
				break
			}
			n := int64(head[6]&0x7f)<<21 | int64(head[7]&0x7f)<<14 | int64(head[8]&0x7f)<<7 | int64(head[9]&0x7f)
			start += 10 + n
			if head[5]&0x10 != 0 { // footer present
				start += 10
			}
		}
		tail := make([]byte, 128)
		if end-start >= 128 {
			if _, err := at.ReadAt(tail, end-128); err == nil && string(tail[:3]) == "TAG" {
				end -= 128
			}
		}
		ape := make([]byte, 32)
		if end-start >= 32 {
			if _, err := at.ReadAt(ape, end-32); err == nil && string(ape[:8]) == "APETAGEX" {
				n := int64(binary.LittleEndian.Uint32(ape[12:16]))
				if binary.LittleEndian.Uint32(ape[20:24])&(1<<31) != 0 {
					n += 32 // a header too
				}
				if n <= end-start {
					end -= n
				}
			}
		}
		if start >= end {
			return nil, errors.New("no audio")
		}
		return io.NewSectionReader(at, start, end-start), nil
	case "wav":
		hdr := make([]byte, 12)
		if _, err := at.ReadAt(hdr, 0); err != nil || string(hdr[:4]) != "RIFF" || string(hdr[8:12]) != "WAVE" {
			return nil, errors.New("not a RIFF wave")
		}
		var fmtChunk []byte
		var dataOff, dataLen int64 = -1, 0
		ch := make([]byte, 8)
		for off := int64(12); off+8 <= size; {
			if _, err := at.ReadAt(ch, off); err != nil {
				break
			}
			n := int64(binary.LittleEndian.Uint32(ch[4:8]))
			switch string(ch[:4]) {
			case "fmt ":
				if n > 1024 {
					return nil, errors.New("odd fmt chunk")
				}
				fmtChunk = make([]byte, 8+n)
				if _, err := at.ReadAt(fmtChunk, off); err != nil {
					return nil, err
				}
			case "data":
				dataOff, dataLen = off+8, min(n, size-off-8)
			}
			if dataOff >= 0 && fmtChunk != nil {
				break
			}
			off += 8 + n + n%2
		}
		if fmtChunk == nil || dataOff < 0 {
			return nil, errors.New("no fmt or data chunk")
		}
		out := append([]byte("RIFF\x00\x00\x00\x00WAVE"), fmtChunk...)
		if len(fmtChunk)%2 == 1 {
			out = append(out, 0)
		}
		out = append(out, "data\x00\x00\x00\x00"...)
		binary.LittleEndian.PutUint32(out[len(out)-4:], uint32(dataLen))
		binary.LittleEndian.PutUint32(out[4:8], uint32(int64(len(out))-8+dataLen))
		return newConcat(bytes.NewReader(out), int64(len(out)), io.NewSectionReader(at, dataOff, dataLen), dataLen), nil
	}
	return nil, errors.New("no tag stripping for " + ext)
}

// readerAt turns a ReadSeeker into a ReaderAt (an S3 object has no ReadAt).
func readerAt(f io.ReadSeeker) io.ReaderAt {
	if ra, ok := f.(io.ReaderAt); ok {
		return ra
	}
	return &seekAt{f: f}
}

type seekAt struct {
	mu sync.Mutex
	f  io.ReadSeeker
}

func (s *seekAt) ReadAt(p []byte, off int64) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, err := s.f.Seek(off, io.SeekStart); err != nil {
		return 0, err
	}
	return io.ReadFull(s.f, p)
}

// concat is two seekable parts read as one.
type concat struct {
	parts [2]io.ReadSeeker
	sizes [2]int64
	pos   int64
}

func newConcat(a io.ReadSeeker, an int64, b io.ReadSeeker, bn int64) *concat {
	return &concat{parts: [2]io.ReadSeeker{a, b}, sizes: [2]int64{an, bn}}
}

func (c *concat) Read(p []byte) (int, error) {
	total := c.sizes[0] + c.sizes[1]
	if c.pos >= total {
		return 0, io.EOF
	}
	i, off := 0, c.pos
	if off >= c.sizes[0] {
		i, off = 1, off-c.sizes[0]
	}
	if _, err := c.parts[i].Seek(off, io.SeekStart); err != nil {
		return 0, err
	}
	n, err := c.parts[i].Read(p[:min(int64(len(p)), c.sizes[i]-off)])
	c.pos += int64(n)
	if err == io.EOF && c.pos < total {
		err = nil
	}
	return n, err
}

func (c *concat) Seek(off int64, whence int) (int64, error) {
	switch whence {
	case io.SeekCurrent:
		off += c.pos
	case io.SeekEnd:
		off += c.sizes[0] + c.sizes[1]
	}
	if off < 0 {
		return 0, errors.New("negative position")
	}
	c.pos = off
	return off, nil
}

// ---------- the server's work: measure, waveform, listening copy, placement ----------

// queueCardWork asks the card worker to look at id (the hourly pass picks
// up what a full queue dropped).
func (s *server) queueCardWork(id int64) {
	if s.cardWork == nil {
		return
	}
	select {
	case s.cardWork <- id:
	default:
	}
}

// startCardWork runs the worker: one card recording at a time.
func (s *server) startCardWork() {
	s.cardWork = make(chan int64, 64)
	s.jobs.wg.Add(1)
	go func() {
		defer s.jobs.wg.Done()
		ctx := s.jobs.ctx
		s.queueCardBacklog(ctx)
		for {
			select {
			case <-ctx.Done():
				return
			case id := <-s.cardWork:
				s.deriveCard(ctx, id)
				s.placeCard(ctx, id)
			}
		}
	}()
}

// queueCardBacklog queues recordings not yet worked on.
func (s *server) queueCardBacklog(ctx context.Context) {
	ids, _ := s.st.CardRecordingsUnderived(ctx)
	for _, id := range ids {
		s.queueCardWork(id)
	}
}

func (s *server) deriveCard(ctx context.Context, id int64) {
	c, err := s.st.CardRecording(ctx, id)
	if err != nil || c.State != "ready" || c.Derived {
		return
	}
	var dur float64
	var peaks json.RawMessage
	proxy := c.Proxy
	file := s.cardPath(c.ID, c.Ext)
	if _, serr := os.Stat(file); s.ffEnabled() && serr == nil {
		tctx, cancel := context.WithTimeout(ctx, s.jobs.timeout(c.Duration))
		defer cancel()
		if s.ff.ffprobe != "" {
			if d, _, err := s.ff.probe(tctx, file); err == nil {
				dur = d
			}
		}
		level := func(spp int) string { return s.cardPath(c.ID, "peaks."+strconv.Itoa(spp)) }
		if n, err := s.ff.peaks(tctx, file, level, func(int64) {}); err == nil && n > 0 {
			if dur == 0 {
				dur = float64(n) / peakRate
			}
			coarse, _ := os.ReadFile(level(peakLevels[len(peakLevels)-1]))
			peaks, _ = json.Marshal(overview(coarse, overviewPairs))
		}
		for _, spp := range peakLevels {
			os.Remove(level(spp))
			os.Remove(level(spp) + ".part")
		}
		if err := s.roomFor(int64(max(c.Duration, dur, 60) * 24000)); err == nil {
			out := s.cardPath(c.ID, "proxy.webm")
			if err := s.ff.proxy(tctx, file, out, 0, func(float64) {}); err == nil {
				proxy = "webm"
				// Card processing runs locally, just like its normal listening copy.
				if s.roomFor(int64(max(c.Duration, dur, 60)*12000)) == nil {
					_ = s.ff.mp().ListeningCopy(tctx, file, s.cardPath(c.ID, "rlow.webm"), 0, true, func(float64) {})
				}
			} else if ctx.Err() == nil {
				slog.Warn("card recording: no listening copy", "id", c.ID)
			}
		}
	}
	if err := s.st.SetCardDerived(ctx, c.ID, roundMS(dur), peaks, proxy); err != nil && ctx.Err() == nil {
		slog.Error("card recording: storing its derived files failed", "err", err)
	}
}

// overview reduces int8 min/max pairs to at most n pairs.
func overview(b []byte, n int) []int {
	pairs := len(b) / 2
	if pairs == 0 {
		return []int{}
	}
	if pairs < n {
		n = pairs
	}
	out := make([]int, 0, 2*n)
	for i := 0; i < n; i++ {
		lo, hi := 127, -128
		for p := i * pairs / n; p < (i+1)*pairs/n; p++ {
			lo, hi = min(lo, int(int8(b[2*p]))), max(hi, int(int8(b[2*p+1])))
		}
		out = append(out, lo, hi)
	}
	return out
}

// placeCard puts the original under the recordings data class: with a
// remote target and a policy other than local, a verified copy there; with
// the policy s3, the local original goes once the copy is verified (the
// listening copy stays local).
func (s *server) placeCard(ctx context.Context, id int64) {
	if s.remote == nil {
		return
	}
	policy := s.st.Setting(ctx, "recording_storage")
	if policy == "" || policy == "local" {
		return
	}
	unlock := s.cardLocks.lock(id)
	defer unlock()
	c, err := s.st.CardRecording(ctx, id)
	if err != nil || c.State != "ready" || !c.Local {
		return
	}
	path := s.cardPath(c.ID, c.Ext)
	if !(c.Remote && c.Target == s.target) {
		f, err := os.Open(path)
		if err != nil {
			return
		}
		defer f.Close()
		sum, err := digest(f, c.Size)
		if err != nil {
			return
		}
		if c.Key == "" || c.Target != s.target {
			c.Key = rand.Text()
		}
		c.Target, c.Digest = s.target, sum
		if err := s.st.SetCardCopy(ctx, c); err != nil { // the key is known before any byte leaves
			return
		}
		if err := s.mirror(ctx, c.Key, f, c.Size, sum, false); err != nil {
			if ctx.Err() == nil {
				slog.Warn("card recording: copy to the recordings target failed", "id", c.ID)
			}
			return
		}
		if _, err := s.st.CardRecording(ctx, c.ID); errors.Is(err, store.ErrNotFound) {
			s.remote.Delete(ctx, c.Key) // deleted with its card or account meanwhile
			return
		}
		c.Remote = true
		if err := s.st.SetCardCopy(ctx, c); err != nil {
			return
		}
	}
	if policy != "s3" {
		return
	}
	c.Local = false
	if err := s.st.SetCardCopy(ctx, c); err == nil {
		os.Remove(path)
	}
}

// ---------- files ----------

var cardFile = regexp.MustCompile(`^([1-9][0-9]*)\.[a-z0-9.]+$`)

// removeCardFiles removes a card recording's local files.
func (s *server) removeCardFiles(id int64) {
	matches, _ := filepath.Glob(filepath.Join(s.cardDir(), strconv.FormatInt(id, 10)+".*"))
	for _, f := range matches {
		os.Remove(f)
	}
}

// sweepCardFiles drops uploads abandoned for a week and removes local files
// of card recordings that are gone (an account or card deleted elsewhere,
// or work that finished after a deletion).
func (s *server) sweepCardFiles(ctx context.Context) {
	if s.recDir == "" {
		return
	}
	if err := s.st.DeleteAbandonedCardUploads(ctx, time.Now().Add(-abandonedAfter).UnixMilli()); err != nil {
		return
	}
	entries, err := os.ReadDir(s.cardDir())
	if err != nil {
		return
	}
	ids, err := s.st.CardRecordingIDs(ctx)
	if err != nil {
		return
	}
	for _, e := range entries {
		m := cardFile.FindStringSubmatch(e.Name())
		if m == nil || !e.Type().IsRegular() {
			continue
		}
		if id, _ := strconv.ParseInt(m[1], 10, 64); !ids[id] && !strings.HasSuffix(e.Name(), ".tmp") {
			os.Remove(filepath.Join(s.cardDir(), e.Name()))
		}
	}
	s.queueCardBacklog(ctx)
}

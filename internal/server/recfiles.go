package server

import (
	"context"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// What exists for one recording or photo or video, where it is kept and how
// big it is (DESIGN §9, "Bestanden"). Rows come from files and rows that
// exist, not from jobs. Only the uploader and the helpers of a recording
// (the uploader of a media item) see them and may make a derived file again
// or clean up chapter downloads. The original is listed but never touched
// here: deleting it is the recording's own "Bron verwijderen". Places are
// "server" (this server) and "storage" (the operator's storage); members
// never learn machine names.
//
//	GET    /api/recordings/{id}/files          {files:[fileRow], total}
//	POST   /api/recordings/{id}/files/{kind}   peaks | proxy | rlow | short: make it again -> 202 job
//	DELETE /api/recordings/{id}/files/{kind}   chapter: remove the chapter downloads now -> {removed}
//	GET    /api/media/{id}/files               {files:[fileRow], total}
//	POST   /api/media/{id}/files/{kind}        stream: make the video copy again -> 202
//
// "Make again" deletes nothing first: the old file is served until the new
// one is installed by the job.

type fileRow struct {
	Kind     string `json:"kind"`
	Count    int    `json:"count,omitempty"`
	Bytes    int64  `json:"bytes"`
	Where    string `json:"where"`              // server | server+storage | storage
	Verified bool   `json:"verified,omitempty"` // the storage copy was checked
	Action   string `json:"action,omitempty"`   // regenerate | clean
	Expires  int64  `json:"expires,omitempty"`  // unix ms: removed automatically from then on
	Busy     bool   `json:"busy,omitempty"`     // being made right now
}

type filesView struct {
	Files []fileRow `json:"files"`
	Total int64     `json:"total"`
}

type remakeKey struct {
	rec, media int64
	kind       string
}

// remakeLimit allows one "make again" per file kind and subject per
// retryEvery, so a member cannot keep this server's encoder busy.
type remakeLimit struct {
	mu sync.Mutex
	at map[remakeKey]time.Time
}

func (l *remakeLimit) allow(k remakeKey) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.at == nil {
		l.at = map[remakeKey]time.Time{}
	}
	for key, t := range l.at {
		if time.Since(t) >= retryEvery {
			delete(l.at, key)
		}
	}
	if _, ok := l.at[k]; ok {
		return false
	}
	l.at[k] = time.Now()
	return true
}

func (l *remakeLimit) forget(k remakeKey) {
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.at, k)
}

// regenKinds are the recording derivations a member may make again.
var regenKinds = []string{"peaks", "proxy", "rlow", "short"}

func (s *server) recFileRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/recordings/{id}/files", s.auth(s.recEnabled(s.listRecordingFiles)))
	mux.Handle("POST /api/recordings/{id}/files/{kind}", s.auth(s.recEnabled(s.remakeRecordingFile)))
	mux.Handle("DELETE /api/recordings/{id}/files/{kind}", s.auth(s.recEnabled(s.cleanRecordingFiles)))
	mux.Handle("GET /api/media/{id}/files", s.auth(s.mediaOn(s.mediaFiles)))
	mux.Handle("POST /api/media/{id}/files/{kind}", s.auth(s.mediaOn(s.remakeMediaFile)))
}

// fileOwner loads a complete recording the member may manage files of:
// 404 for whoever may not see it (s.recording), 403 for a bandmate who is
// not its uploader or a helper.
func (s *server) fileOwner(w http.ResponseWriter, r *http.Request) (store.Recording, bool) {
	rec, ok := s.recording(w, r)
	if !ok {
		return rec, false
	}
	if rec.Parent != 0 || rec.State == "uploading" {
		writeErr(w, http.StatusNotFound, "not found")
		return rec, false
	}
	if !partsEditor(rec, member(r).ID) {
		writeErr(w, http.StatusForbidden, "only the uploader and helpers manage files")
		return rec, false
	}
	return rec, true
}

func fileSize(path string) (int64, time.Time, bool) {
	st, err := os.Lstat(path)
	if err != nil || !st.Mode().IsRegular() {
		return 0, time.Time{}, false
	}
	return st.Size(), st.ModTime(), true
}

// chapterFiles are the recording's rendered chapter downloads.
func (s *server) chapterFiles(id int64) []string {
	matches, _ := filepath.Glob(filepath.Join(s.recDir, strconv.FormatInt(id, 10)+".*chapter-*.webm"))
	var out []string
	for _, f := range matches {
		if chapterRender.MatchString(filepath.Base(f)) {
			out = append(out, f)
		}
	}
	return out
}

// placeOf turns a placement policy into a place members may read.
func placeOf(policy string) string {
	switch {
	case policy == "s3":
		return "storage"
	case strings.Contains(policy, "s3"):
		return "server+storage"
	}
	return "server"
}

func (s *server) recordingFileRows(ctx context.Context, ws int64, rec store.Recording, viewer int64) filesView {
	busy := map[string]bool{}
	if js, err := s.st.RecordingJobs(ctx, rec.ID, time.Now().UnixMilli()); err == nil {
		for _, j := range js {
			if j.State == "queued" || j.State == "leased" {
				busy[j.Kind] = true
			}
		}
	}
	regen := func(kind string) string {
		if s.derives(kind) {
			return "regenerate"
		}
		return ""
	}
	var rows []fileRow
	// The original: where the placement says it is.
	orig := fileRow{Kind: "original", Bytes: rec.Size, Where: "server"}
	if n, _, ok := fileSize(filepath.Join(s.recDir, localKey(rec.ID, rec.Ext, rec.LocalToken))); ok {
		orig.Bytes = n
	}
	if p, err := s.st.Placement(ctx, rec.ID); err == nil && p.Remote {
		orig.Where, orig.Verified = "server+storage", true
		if !p.Local {
			orig.Where = "storage"
		}
	}
	rows = append(rows, orig)
	// The listening copy and the waveform levels, always on this server.
	if n, _, ok := fileSize(s.derivedPath(rec.ID, "proxy.webm")); ok || rec.Proxy != "" || busy["proxy"] {
		rows = append(rows, fileRow{Kind: "proxy", Bytes: n, Where: "server", Action: regen("proxy"), Busy: busy["proxy"]})
	}
	if n, _, ok := fileSize(s.derivedPath(rec.ID, "rlow.webm")); ok || rec.RLow || busy["rlow"] {
		rows = append(rows, fileRow{Kind: "rlow", Bytes: n, Where: "server", Action: regen("rlow"), Busy: busy["rlow"]})
	}
	var peaks int64
	var levels int
	for _, spp := range peakLevels {
		if n, _, ok := fileSize(s.derivedPath(rec.ID, "peaks."+strconv.Itoa(spp))); ok {
			peaks += n
			levels++
		}
	}
	if levels > 0 || busy["peaks"] {
		rows = append(rows, fileRow{Kind: "peaks", Count: levels, Bytes: peaks, Where: "server", Action: regen("peaks"), Busy: busy["peaks"]})
	}
	if rec.Short != nil {
		n := rec.Short.Size
		if m, _, ok := fileSize(filepath.Join(s.recDir, localKey(rec.Short.ID, rec.Short.Ext, rec.Short.LocalToken))); ok {
			n = m
		}
		rows = append(rows, fileRow{Kind: "short", Bytes: n, Where: "server", Action: regen("short"), Busy: busy["short"]})
	}
	// Chapter downloads: removed a day after they were made.
	if fs := s.chapterFiles(rec.ID); len(fs) > 0 {
		row := fileRow{Kind: "chapter", Where: "server", Action: "clean"}
		for _, f := range fs {
			if n, at, ok := fileSize(f); ok {
				row.Count++
				row.Bytes += n
				if exp := at.Add(chapterKeep).UnixMilli(); row.Expires == 0 || exp < row.Expires {
					row.Expires = exp
				}
			}
		}
		if row.Count > 0 {
			rows = append(rows, row)
		}
	}
	// Partijen: one generation, kept as the band's placement says.
	if p, err := s.st.Parts(ctx, ws, rec.ID, viewer); err == nil && p.Gen > 0 {
		rows = append(rows, fileRow{Kind: "parts", Bytes: p.Bytes, Where: placeOf(p.Policy), Verified: p.Policy != "local" && p.Digest != ""})
	}
	// Published takes: each its own recording with its own file.
	if takes, err := s.st.SourceTakes(ctx, ws, rec.ID); err == nil && len(takes) > 0 {
		row := fileRow{Kind: "takes", Where: "server"}
		for _, t := range takes {
			row.Count++
			if n, _, ok := fileSize(filepath.Join(s.recDir, localKey(t.ID, t.Ext, t.LocalToken))); ok {
				row.Bytes += n
			} else {
				row.Bytes += t.Size
			}
		}
		rows = append(rows, row)
	}
	v := filesView{Files: rows}
	for _, f := range rows {
		v.Total += f.Bytes
	}
	return v
}

func (s *server) listRecordingFiles(w http.ResponseWriter, r *http.Request) {
	rec, ok := s.fileOwner(w, r)
	if !ok {
		return
	}
	m := member(r)
	writeJSON(w, http.StatusOK, s.recordingFileRows(r.Context(), m.Workspace.ID, rec, m.ID))
}

// remakeRecordingFile queues a derivation again for the uploader or a
// helper. It deletes nothing: the old file keeps being served until the
// job installs the new one. Once per kind and recording per retryEvery.
func (s *server) remakeRecordingFile(w http.ResponseWriter, r *http.Request) {
	rec, ok := s.fileOwner(w, r)
	if !ok {
		return
	}
	kind := r.PathValue("kind")
	if !slices.Contains(regenKinds, kind) {
		writeErr(w, http.StatusBadRequest, "only the waveform, the listening copy and the condensed version can be made again")
		return
	}
	if !s.derives(kind) {
		writeErr(w, http.StatusServiceUnavailable, "no ffmpeg on this server or its processing worker")
		return
	}
	m := member(r)
	key := remakeKey{rec: rec.ID, kind: kind}
	if !s.remakes.allow(key) {
		writeErr(w, http.StatusTooManyRequests, "made again recently")
		return
	}
	in := store.JobInput{By: m.ID}
	if kind == "short" {
		in.Rev = rec.Rev
		s.recAudience(w, r, rec)
	}
	v, err := s.jobs.enqueue(store.JobSpec{Workspace: m.Workspace.ID, Recording: rec.ID, Kind: kind, Input: in})
	if err != nil {
		s.remakes.forget(key)
		if errors.Is(err, store.ErrNotFound) {
			writeErr(w, http.StatusNotFound, "not found")
			return
		}
		serverErr(w, err)
		return
	}
	vs := []jobView{v}
	s.annotate(r.Context(), vs)
	s.publishJob(&job{jobView: vs[0], ws: m.Workspace.ID}, true)
	writeJSON(w, http.StatusAccepted, vs[0])
}

// cleanRecordingFiles removes what the sweep would remove anyway: the
// chapter downloads. Any other kind, the original above all, is refused.
func (s *server) cleanRecordingFiles(w http.ResponseWriter, r *http.Request) {
	rec, ok := s.fileOwner(w, r)
	if !ok {
		return
	}
	if r.PathValue("kind") != "chapter" {
		writeErr(w, http.StatusBadRequest, "only chapter downloads can be cleaned up")
		return
	}
	removed := 0
	for _, f := range s.chapterFiles(rec.ID) {
		if os.Remove(f) == nil {
			removed++
		}
	}
	writeJSON(w, http.StatusOK, map[string]int{"removed": removed})
}

// mediaOwner loads an item only its uploader manages files of.
func (s *server) mediaOwner(w http.ResponseWriter, r *http.Request) (store.Media, bool) {
	if s.media == nil {
		writeErr(w, http.StatusNotFound, "not found")
		return store.Media{}, false
	}
	it, v, ok := s.item(w, r)
	if !ok {
		return it, false
	}
	if it.State == "uploading" {
		writeErr(w, http.StatusNotFound, "not found")
		return it, false
	}
	if it.Uploader != v.id {
		writeErr(w, http.StatusForbidden, "only the uploader manages files")
		return it, false
	}
	return it, true
}

func (s *server) mediaFiles(w http.ResponseWriter, r *http.Request) {
	it, ok := s.mediaOwner(w, r)
	if !ok {
		return
	}
	busy := false
	if js, err := s.st.MediaJobs(r.Context(), []int64{it.ID}); err == nil {
		for _, j := range js {
			busy = busy || j.Kind == "mstream" && (j.State == "queued" || j.State == "leased")
		}
	}
	rows := []fileRow{{Kind: "original", Bytes: s.media.Size(mOrig(it.ID, it.Ext)), Where: "server"}}
	if p, err := s.st.MediaPlacement(r.Context(), it.ID); err == nil && p.Remote && s.storeAt(p.Target) != nil {
		rows[0].Where, rows[0].Verified = "server+storage", true
		if !p.Local {
			rows[0].Where, rows[0].Bytes = "storage", p.Size
		}
	}
	if rows[0].Bytes == 0 {
		rows[0].Bytes = it.Size
	}
	add := func(kind, name string, has bool) {
		if has {
			rows = append(rows, fileRow{Kind: kind, Bytes: s.media.Size(name), Where: "server"})
		}
	}
	add("display", mDisplay(it.ID), it.Display)
	add("thumb", mThumb(it.ID), it.Thumb)
	add("poster", mPoster(it.ID), it.Poster)
	add("low", mLow(it.ID), it.LowCopy)
	if it.Kind == "video" && (it.Stream == "copy" || busy) {
		row := fileRow{Kind: "stream", Bytes: s.media.Size(mStream(it.ID)), Where: "server", Busy: busy}
		if s.mediaFF() && it.Warn == "" {
			row.Action = "regenerate"
		}
		rows = append(rows, row)
	}
	v := filesView{Files: rows}
	for _, f := range rows {
		v.Total += f.Bytes
	}
	writeJSON(w, http.StatusOK, v)
}

// remakeMediaFile makes a video's playback copy again. The original and
// its other copies stay as they are.
func (s *server) remakeMediaFile(w http.ResponseWriter, r *http.Request) {
	it, ok := s.mediaOwner(w, r)
	if !ok {
		return
	}
	if r.PathValue("kind") != "stream" || it.Kind != "video" || it.Stream != "copy" {
		writeErr(w, http.StatusBadRequest, "only a video copy can be made again")
		return
	}
	if !s.mediaFF() {
		writeErr(w, http.StatusServiceUnavailable, "no ffmpeg on this server")
		return
	}
	key := remakeKey{media: it.ID, kind: "mstream"}
	if !s.remakes.allow(key) {
		writeErr(w, http.StatusTooManyRequests, "made again recently")
		return
	}
	v, err := s.jobs.enqueue(store.JobSpec{Workspace: it.Workspace, Media: it.ID, Kind: "mstream", Input: store.JobInput{By: member(r).ID}})
	if err != nil {
		s.remakes.forget(key)
		serverErr(w, err)
		return
	}
	s.announce(nil, it)
	writeJSON(w, http.StatusAccepted, v)
}

// derivedBand is one band's derived files for the admin, in bytes. No
// titles and no per-recording list: only totals per kind.
type derivedBand struct {
	ID      int64  `json:"id"`
	Band    string `json:"band"`
	Proxy   int64  `json:"proxy"`
	Peaks   int64  `json:"peaks"`
	Short   int64  `json:"short"`
	Chapter int64  `json:"chapter"`
	Video   int64  `json:"video"`
	Images  int64  `json:"images"` // display copies, thumbnails and posters
}

// adminDerived shows what derived files take per band, and queues what
// existing recordings and media items still miss.
//
//	GET  /api/admin/storage/derived   {bands:[derivedBand]}
//	POST /api/admin/storage/derived   make what is missing -> 202
func (s *server) adminDerived(w http.ResponseWriter, r *http.Request) {
	if r.Method == "POST" {
		if s.recDir != "" && s.jobs != nil {
			go s.deriveScan()
		}
		if s.media != nil && s.jobs != nil {
			go s.deriveMedia()
		}
		w.WriteHeader(http.StatusAccepted)
		return
	}
	out, err := s.derivedTotals(r.Context())
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"bands": out})
}

func (s *server) derivedTotals(ctx context.Context) ([]derivedBand, error) {
	rows, err := s.st.DB.QueryContext(ctx, `SELECT id,name FROM workspaces ORDER BY name COLLATE NOCASE,id`)
	if err != nil {
		return nil, err
	}
	bands := map[int64]*derivedBand{}
	var out []*derivedBand
	for rows.Next() {
		b := &derivedBand{}
		if err := rows.Scan(&b.ID, &b.Band); err != nil {
			rows.Close()
			return nil, err
		}
		bands[b.ID] = b
		out = append(out, b)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if s.recDir != "" {
		// Which band each recording belongs to, and which are condensed versions.
		owner := map[int64]int64{}
		short := map[int64]bool{}
		rows, err := s.st.DB.QueryContext(ctx, `SELECT id,coalesce(workspace_id,0),parent_id IS NOT NULL FROM recordings`)
		if err != nil {
			return nil, err
		}
		for rows.Next() {
			var id, ws int64
			var child bool
			if err := rows.Scan(&id, &ws, &child); err != nil {
				rows.Close()
				return nil, err
			}
			owner[id], short[id] = ws, child
		}
		rows.Close()
		entries, _ := os.ReadDir(s.recDir)
		for _, e := range entries {
			n := e.Name()
			head, _, _ := strings.Cut(n, ".")
			id, err := strconv.ParseInt(head, 10, 64)
			b := bands[owner[id]]
			if err != nil || b == nil || !e.Type().IsRegular() {
				continue
			}
			info, err := e.Info()
			if err != nil {
				continue
			}
			switch {
			case chapterRender.MatchString(n):
				b.Chapter += info.Size()
			case publicCopyName.MatchString(n) || derivedAudio.MatchString(n) && strings.HasSuffix(n, ".webm"): // listening and public copies
				b.Proxy += info.Size()
			case derivedAudio.MatchString(n):
				b.Peaks += info.Size()
			case short[id] && !strings.HasSuffix(n, ".part") && !scratchName.MatchString(n):
				b.Short += info.Size()
			}
		}
	}
	if s.media != nil {
		rows, err := s.st.DB.QueryContext(ctx, `SELECT id,coalesce(workspace_id,0),thumb,display,poster,stream='copy',low_copy FROM media`)
		if err != nil {
			return nil, err
		}
		type item struct {
			id, ws                              int64
			thumb, display, poster, stream, low bool
		}
		var items []item
		for rows.Next() {
			var it item
			if err := rows.Scan(&it.id, &it.ws, &it.thumb, &it.display, &it.poster, &it.stream, &it.low); err != nil {
				rows.Close()
				return nil, err
			}
			items = append(items, it)
		}
		rows.Close()
		for _, it := range items {
			b := bands[it.ws]
			if b == nil {
				continue
			}
			if it.thumb {
				b.Images += s.media.Size(mThumb(it.id))
			}
			if it.display {
				b.Images += s.media.Size(mDisplay(it.id))
			}
			if it.poster {
				b.Images += s.media.Size(mPoster(it.id))
			}
			if it.low {
				b.Video += s.media.Size(mLow(it.id))
			}
			if it.stream {
				b.Video += s.media.Size(mStream(it.id))
			}
		}
	}
	res := make([]derivedBand, 0, len(out))
	for _, b := range out {
		res = append(res, *b)
	}
	return res, nil
}

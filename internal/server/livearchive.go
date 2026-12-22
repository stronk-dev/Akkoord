package server

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	fw "github.com/stronk-dev/akkoord/internal/frameworks"
	"github.com/stronk-dev/akkoord/internal/store"
)

var errArchiveWaiting = errors.New("awaiting recording finalization")

// Long transfers run independently of signalling, chat and connector health.
// All state needed to resume after a restart is in the stream or selection.
func (s *server) startArchives() {
	if s.media == nil {
		return
	}
	s.jobs.wg.Add(1)
	go func() {
		defer s.jobs.wg.Done()
		s.recoverArchives(s.jobs.ctx)
		t := time.NewTicker(2 * time.Second)
		defer t.Stop()
		for {
			select {
			case <-s.jobs.ctx.Done():
				return
			case <-t.C:
				s.archiveTick(s.jobs.ctx)
			}
		}
	}()
}

func (s *server) archiveTick(ctx context.Context) {
	a, err := s.st.NextArchive(ctx)
	if err != nil {
		return
	}
	work, cancel := context.WithTimeout(ctx, 2*time.Hour)
	err = s.runArchive(work, a)
	cancel()
	if err == nil {
		return
	}
	s.archiveFailure(ctx, a, err)
}

func (s *server) archiveFailure(parent context.Context, a store.ArchiveWork, err error) {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(parent), 10*time.Second)
	defer cancel()
	issue, delay := "archive", int64(90)
	switch {
	case errors.Is(err, errArchiveWaiting):
		issue, delay = "", 10
	case errors.Is(err, errPlanLimit), errors.Is(err, store.ErrCardQuota):
		issue, delay = "quota", 600
	case errors.Is(err, store.ErrForbidden), errors.Is(err, store.ErrNotFound):
		if a.Moment != 0 {
			s.st.CancelSelection(ctx, a)
			return
		}
		issue, delay = "owner", 600
	}
	// No chapter IDs, filenames or provider error strings in logs or in Beheer.
	s.st.DeferArchive(ctx, a, delay, issue)
}

func (s *server) runArchive(ctx context.Context, a store.ArchiveWork) error {
	b, err := s.st.LiveStream(ctx, a.Stream)
	if err != nil {
		return err
	}
	if !b.Record || b.Trial || b.Started <= 0 {
		return store.ErrNotFound
	}
	if a.Phase == "placing" {
		items, err := s.st.ArchivedMedia(ctx, b.ID)
		if err != nil {
			return err
		}
		// Ready to watch back within the band: tell them now, not after placement.
		s.tellReplayReady(ctx, b)
		for _, it := range items {
			if it.State != "ready" {
				return errArchiveWaiting
			}
			ok, err := s.st.ArchivePlaced(ctx, it)
			if err != nil {
				return err
			}
			if !ok {
				return errArchiveWaiting
			}
			p, err := s.st.MediaPlacement(ctx, it.ID)
			if err != nil {
				return err
			}
			if p.Local {
				sum, err := fileSHA(s.media.Path(mOrig(it.ID, it.Ext)))
				if err != nil {
					return err
				}
				if sum != it.SHA {
					return fw.Invalid
				}
			}
		}
		if err = s.st.CompleteArchive(ctx, b); errors.Is(err, store.ErrStale) {
			return errArchiveWaiting
		}
		return err
	}
	if s.media == nil || !s.mediaFF() && a.Moment != 0 {
		return errArchiveWaiting
	}
	if err = s.media.Ensure(); err != nil {
		return err
	}
	dir, err := os.MkdirTemp(s.media.Path(""), ".akkoord-fwfetch-")
	if err != nil {
		return err
	}
	defer s.releaseArchiveDir(ctx, dir)
	var paths []string
	var items []store.Media
	var template store.Media
	if a.Source != 0 {
		// A post-event selection uses the verified original, even after the replay
		// has been removed. No connector is needed for a locally retained item.
		v, err := s.st.MediaByIDAny(ctx, a.Source)
		if err != nil {
			return err
		}
		if v.SourceStream != a.Stream || v.SourceMoment != 0 || v.Warn != "" || v.State != "ready" {
			return store.ErrNotFound
		}
		template.Workspace, template.Night, template.TakenAt = v.Workspace, v.Night, v.TakenAt+a.From
		if err = s.archiveOwner(ctx, &template, a.Account); err != nil {
			return err
		}
		if v.CardVideo {
			if _, err = s.st.OwnMediaOf(ctx, a.Account, v.ID); err != nil {
				return err
			}
		} else if v.Uploader != template.Uploader && v.SharedAt == 0 {
			return store.ErrForbidden
		}
		f, err := s.mediaOriginal(ctx, v)
		if err != nil {
			return err
		}
		defer f.Close()
		path := filepath.Join(dir, "0.video")
		if !s.archiveSpace(v.Size) {
			return errPlanLimit
		}
		if err = archiveCopy(path, f, v.Size); err != nil {
			return err
		}
		paths = []string{path}
	} else {
		template.Workspace, template.TakenAt = b.Workspace, b.Started*1000
		if b.Workspace != 0 {
			e, err := s.st.SceneEvent(ctx, b.Event)
			if err != nil {
				return err
			}
			if e.Band != b.Workspace {
				return store.ErrForbidden
			}
			template.Night = store.Night{Day: e.Day, Part: e.Part, Event: b.Event}
		}
		if err = s.archiveOwner(ctx, &template, a.Account); err != nil {
			return err
		}
		if b.Workspace == 0 && b.Streamer != a.Account {
			return store.ErrForbidden
		}
		c, err := s.st.Frameworks(ctx)
		if err != nil {
			return err
		}
		if !c.Ready() {
			return errArchiveWaiting
		}
		api, key, err := s.broadcastClient(ctx, c)
		if err != nil {
			return err
		}
		if b.State == "ended" && b.Object.Remote != "" {
			// Some encoders finish their last recording after EndPublisher returns.
			if err = s.collectBroadcastParts(ctx, c, api, key, b); err != nil && !errors.Is(err, fw.Missing) {
				return err
			}
		}
		parts, err := s.st.ArchiveParts(ctx, b.ID)
		if err != nil {
			return err
		}
		if len(parts) == 0 {
			return errArchiveWaiting
		}
		var chapters []fw.DVRChapter
		for _, part := range parts {
			rows, err := api.DVRChapters(ctx, part.Remote)
			if err != nil {
				return err
			}
			if len(rows) == 0 || !rows[len(rows)-1].Complete && (a.Moment == 0 || rows[len(rows)-1].To < a.To) {
				return errArchiveWaiting
			}
			if a.Moment == 0 {
				// Pin the original while placement is pending. A tier cap may lower the
				// requested retention. In that case fetch immediately while it exists.
				days := c.DVRDays
				if b.Replay == "30d" {
					days = 30
				}
				if b.Replay == "always" {
					days = 0
				}
				// Kijklinks that let their holders watch back keep it to their date.
				if hold := s.st.KijkHold(ctx, b.ID); b.Replay == "none" && hold > 0 && days > 0 {
					days = max(days, min(31, int((hold-time.Now().Unix()+86399)/86400)))
				}
				if err = api.RetainDVR(ctx, part.Remote, days); err != nil && !errors.Is(err, fw.Invalid) {
					return err
				}
			}
			chapters = append(chapters, rows...)
			if a.Moment != 0 && rows[len(rows)-1].To >= a.To {
				break
			}
		}
		if a.Moment != 0 {
			template.TakenAt = a.From
			chapters, a.From, a.To = clipChapters(chapters, a.LiveMoment)
			if a.To <= a.From {
				if b.State == "ended" {
					return store.ErrNotFound
				}
				return errArchiveWaiting
			}
		}
		var total int64
		for i, ch := range chapters {
			f, n, err := api.DownloadChapter(ctx, ch.ID)
			if err != nil {
				return err
			}
			path := filepath.Join(dir, fmt.Sprintf("%d.mkv", i))
			total += n
			if n <= 0 || total < 0 || s.mediaMax > 0 && n > s.mediaMax || !s.archiveSpace(total) {
				f.Close()
				return errPlanLimit
			}
			err = archiveCopy(path, f, n)
			f.Close()
			if err != nil {
				return err
			}
			if err = checkChapter(path); err != nil {
				return err
			}
			paths = append(paths, path)
			if !s.mediaFF() {
				// Matroska may still contain metadata. Keep it private and local,
				// owner-downloadable, never route it to a worker or a public player.
				it := template
				it.SourcePart = i + 1
				it.Name = fmt.Sprintf("Uitzending · deel %d.mkv", i+1)
				it.Kind, it.State, it.Ext, it.Mime, it.Warn = "video", "ready", "mkv", "video/x-matroska", "meta"
				it.Duration, it.TakenAt = float64(ch.To-ch.From)/1000, ch.From
				items = append(items, it)
			}
		}
	}
	if s.mediaFF() {
		out, it, err := s.remuxArchive(ctx, dir, paths, template, a)
		if err != nil {
			return err
		}
		paths = []string{out}
		items = []store.Media{it}
	}
	return s.installArchive(ctx, a, paths, items)
}

// Clip times are in wall time. Collapse gaps between DVR chapters only
// after selecting the right chapters, never before.
func clipChapters(ch []fw.DVRChapter, m store.LiveMoment) ([]fw.DVRChapter, int64, int64) {
	if len(ch) == 0 || !ch[len(ch)-1].Complete && ch[len(ch)-1].To < m.To {
		return nil, 0, 0
	}
	var used []fw.DVRChapter
	var from, to, elapsed int64
	for _, p := range ch {
		if p.To <= m.From || p.From >= m.To {
			continue
		}
		if len(used) == 0 {
			from = max(0, m.From-p.From)
		}
		to = elapsed + min(m.To, p.To) - p.From
		elapsed += p.To - p.From
		used = append(used, p)
	}
	return used, from, to
}

func (s *server) archiveOwner(ctx context.Context, it *store.Media, account int64) error {
	owner := account
	if it.Workspace != 0 {
		owner = 0
		members, err := s.st.AccountMembers(ctx, account)
		if err != nil {
			return err
		}
		for _, m := range members {
			if m.Workspace.ID == it.Workspace && store.Full(m.Tier) {
				it.Uploader = m.ID
				break
			}
		}
		if it.Uploader == 0 {
			return store.ErrForbidden
		}
	}
	f, err := s.st.LiveBudget(ctx, it.Workspace, owner)
	if err != nil {
		return err
	}
	if !f.Video {
		return errPlanLimit
	}
	return nil
}

func (s *server) archiveSpace(n int64) bool {
	free, ok := s.media.Free()
	return n > 0 && (!ok || (free > diskReserve && uint64(n) < (free-diskReserve)/2))
}

func checkChapter(path string) error {
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close()
	var header [4]byte
	if _, err = io.ReadFull(f, header[:]); err != nil {
		return err
	}
	if string(header[:]) != "\x1a\x45\xdf\xa3" {
		return fw.Invalid
	}
	return nil
}

// Verify the advertised length, then read the written bytes back against
// the digest of the response. A short transfer never becomes an original.
func archiveCopy(path string, r io.Reader, size int64) error {
	if size <= 0 {
		return fw.Invalid
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	h := sha256.New()
	n, err := io.Copy(io.MultiWriter(f, h), io.LimitReader(r, size+1))
	if err == nil {
		err = f.Sync()
	}
	if e := f.Close(); err == nil {
		err = e
	}
	if err != nil {
		return err
	}
	if n != size {
		return fw.Invalid
	}
	sum, err := fileSHA(path)
	if err != nil {
		return err
	}
	if sum != hex.EncodeToString(h.Sum(nil)) {
		return fw.Invalid
	}
	return nil
}

func (s *server) remuxArchive(ctx context.Context, dir string, paths []string, it store.Media, a store.ArchiveWork) (string, store.Media, error) {
	var files strings.Builder
	for _, p := range paths {
		fmt.Fprintf(&files, "file '%s'\n", filepath.Base(p))
	}
	list := filepath.Join(dir, "input.txt")
	if err := os.WriteFile(list, []byte(files.String()), 0600); err != nil {
		return "", it, err
	}
	out := filepath.Join(dir, "archive.mp4")
	args := []string{"-protocol_whitelist", "file", "-f", "concat", "-safe", "1", "-i", list, "-map_metadata", "-1", "-map_chapters", "-1", "-map", "0:v:0", "-map", "0:a:0?"}
	it.Name = "Uitzending.mp4"
	if a.Moment != 0 {
		it.Name = "Fragment.mp4"
		args = append(args, "-ss", fmt.Sprintf("%.3f", float64(a.From)/1000), "-t", fmt.Sprintf("%.3f", float64(a.To-a.From)/1000), "-c:v", "libx264", "-preset", "veryfast", "-threads", "2", "-c:a", "aac")
	} else {
		args = append(args, "-c", "copy")
	}
	if err := s.ff.mp().Run(ctx, nil, append(args, "-movflags", "+faststart", out)...); err != nil {
		return "", it, err
	}
	if _, err := blankMovMeta(out); err != nil {
		return "", it, err
	}
	meta, err := s.ff.mp().ProbeVideo(ctx, out)
	if err != nil {
		return "", it, err
	}
	if meta.Duration <= 0 || meta.Width <= 0 || meta.Height <= 0 {
		return "", it, fw.Invalid
	}
	it.Width, it.Height, it.Duration = meta.Width, meta.Height, meta.Duration
	it.Kind, it.State, it.Ext, it.Mime = "video", "processing", "mp4", "video/mp4"
	return out, it, nil
}

func (s *server) installArchive(ctx context.Context, a store.ArchiveWork, paths []string, items []store.Media) error {
	if len(items) == 0 || len(paths) != len(items) {
		return store.ErrBadChoice
	}
	ws := items[0].Workspace
	limit := s.mediaMax
	if ws != 0 {
		var err error
		if limit, err = s.st.MaxFile(ctx, ws, limit); err != nil {
			return err
		}
	}
	var size int64
	for i, p := range paths {
		st, err := os.Stat(p)
		if err != nil {
			return err
		}
		if st.Size() == 0 || limit > 0 && st.Size() > limit {
			return errPlanLimit
		}
		items[i].Size = st.Size()
		size += st.Size()
		if items[i].SHA, err = fileSHA(p); err != nil {
			return err
		}
	}
	s.recAdmission.Lock()
	defer s.recAdmission.Unlock()
	if ws != 0 {
		q, err := s.st.UploadQuota(ctx, ws, s.mediaQuota)
		if err != nil {
			return err
		}
		if q.MediaLimit > 0 && size > q.MediaLimit-q.MediaUsed || q.Limit > 0 && size > q.Limit-q.Used {
			return errPlanLimit
		}
	}
	// A hard link keeps an unambiguous rollback handle until SQLite
	// confirms the entire set, including the final COMMIT. Never remove by
	// numeric id alone: another upload may already have reused that id.
	if err := s.st.InstallArchive(ctx, a, items, func(i int, it store.Media) error {
		name := mOrig(it.ID, it.Ext)
		staged := filepath.Join(filepath.Dir(paths[i]), name)
		if err := os.Rename(paths[i], staged); err != nil {
			return err
		}
		link := archiveLink{staged: staged, target: s.media.Path(name)}
		if err := os.Link(link.staged, link.target); err != nil {
			return err
		}
		return s.media.Commit(name)
	}); err != nil {
		return err
	}
	for _, it := range items {
		if it.State == "processing" {
			s.jobs.addMedia(ws, it.ID, "mprep")
		}
		if s.hub != nil {
			s.hub.publishAccount(a.Account, liveEvent{Type: "changed", Topic: "media"})
		}
	}
	return nil
}

type archiveLink struct {
	staged, target string
}

func (s *server) recoverArchives(ctx context.Context) {
	root := s.media.Path("")
	entries, err := os.ReadDir(root)
	if err != nil {
		return
	}
	for _, e := range entries {
		if ctx.Err() != nil {
			return
		}
		suffix, ours := strings.CutPrefix(e.Name(), ".akkoord-fwfetch-")
		if _, err := strconv.ParseUint(suffix, 10, 64); ours && err == nil && e.IsDir() {
			s.releaseArchiveDir(ctx, filepath.Join(root, e.Name()))
		}
	}
}

// Staging directories are also the recovery journal for a process exit
// between file installation and database commit. Leave the journal intact
// when the database or disk is unavailable so startup can retry cleanup.
func (s *server) releaseArchiveDir(parent context.Context, dir string) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(parent), 10*time.Second)
	defer cancel()
	for _, e := range entries {
		raw, ext, ok := strings.Cut(e.Name(), ".o.")
		id, err := strconv.ParseInt(raw, 10, 64)
		if !ok || err != nil || id <= 0 || ext != "mp4" && ext != "mkv" || e.Name() != mOrig(id, ext) {
			continue
		}
		link := archiveLink{staged: filepath.Join(dir, e.Name()), target: s.media.Path(e.Name())}
		if err = s.st.CleanupArchiveLink(ctx, id, link.removeIfSame); err != nil {
			return
		}
	}
	_ = os.RemoveAll(dir)
}

func (l archiveLink) removeIfSame() error {
	f, err := os.Lstat(l.target)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	staged, err := os.Lstat(l.staged)
	if err != nil {
		return err
	}
	if !os.SameFile(staged, f) {
		return nil
	}
	return os.Remove(l.target)
}

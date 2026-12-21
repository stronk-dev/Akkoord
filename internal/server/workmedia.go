package server

import (
	"bytes"
	"context"
	"crypto/rand"
	"errors"
	"io"
	"log/slog"
	"math"
	"net/http"
	"os"
	"regexp"
	"time"

	"github.com/stronk-dev/akkoord/internal/mediaproc"
	"github.com/stronk-dev/akkoord/internal/store"
)

// Media and alignment work on machines (DESIGN §9, "Every kind can be
// placed"). A machine gets a photo or video only once its location was
// removed here: the claim SQL skips any item that stays (warn, or a HEIC
// without a finished mclean), and a HEIC is checked once more before it
// leaves. Every output is checked here before it is installed: a JPEG is
// decoded and written again without metadata, a video copy must be an MP4
// of the item's length, an envelope must be whole amplitudes in 0..1 of
// the source's length.

// claimMedia hands out a claimed mprep or mstream job, or settles it when
// there is nothing for a machine to do.
func (s *server) claimMedia(w http.ResponseWriter, ctx context.Context, m store.Machine, runner store.LocalRunner, c store.Job) {
	it, err := s.st.MediaForJob(ctx, c.Workspace, c.Media)
	if errors.Is(err, store.ErrNotFound) || err == nil && it.State == "uploading" {
		runner.FailReason(ctx, c, "processing failed", "input", false)
		w.WriteHeader(204)
		return
	}
	if err != nil {
		runner.Yield(ctx, c, time.Minute)
		w.WriteHeader(503)
		return
	}
	done := func() {
		runner.Complete(ctx, c, 0)
		w.WriteHeader(204)
	}
	recipe := map[string]any{}
	switch {
	case it.Warn != "":
		// The claim SQL keeps these here; never hand one out.
		runner.Yield(ctx, c, 0)
		w.WriteHeader(204)
		return
	case c.Kind == "mprep" && it.Kind == "photo" && it.Ext == "heic":
		if !heicClean(s.media.Path(mOrig(it.ID, it.Ext))) {
			// Not blanked after all (an upload from before mclean, or a
			// file changed since): it stays here, where mprep converts it.
			it.Warn = "meta"
			if err := s.st.SaveMedia(ctx, it); err != nil {
				slog.Warn("media kept here", "media", it.ID, "err", err)
			}
			runner.Yield(ctx, c, 0)
			s.jobs.signal()
			w.WriteHeader(204)
			return
		}
		recipe["photo"] = true
	case c.Kind == "mprep" && it.Kind == "video":
		keep, _ := s.st.VideoCopies(ctx, it.ID)
		recipe["poster"] = !it.Poster && keep
		recipe["at"] = min(1, it.Duration/3)
	case c.Kind == "mprep":
		done() // a JPEG, PNG or WebP was made ready at upload
		return
	case c.Kind == "mstream":
		main, low := s.streamTargets(ctx, it, c.Input.By)
		recipe["low"] = low
		recipe["lowOnly"] = !main
		if !main && !low {
			done()
			return
		}
		if free, ok := s.media.Free(); ok && free < uint64(it.Size)*2+diskReserve {
			runner.Yield(ctx, c, time.Minute)
			w.WriteHeader(204)
			return
		}
	}
	open := func(ctx context.Context, from int64) (io.Reader, func(), error) {
		path, cleanup, err := s.mediaSource(ctx, it)
		if err != nil {
			return nil, nil, err
		}
		f, err := os.Open(path)
		if err != nil {
			cleanup()
			return nil, nil, err
		}
		if _, err := f.Seek(from, io.SeekStart); err != nil {
			f.Close()
			cleanup()
			return nil, nil, err
		}
		return f, func() { f.Close(); cleanup() }, nil
	}
	size := int64(0)
	if r, release, err := open(ctx, 0); err == nil {
		size, _ = r.(io.Seeker).Seek(0, io.SeekEnd)
		release()
	}
	if size <= 0 {
		runner.Yield(ctx, c, time.Minute)
		w.WriteHeader(503)
		return
	}
	life, cancel := context.WithCancel(s.parts.ctx)
	q := &job{jobView: viewOf(c), ws: c.Workspace, media: c.Media, attempt: c.Attempt, failures: c.Failures, rev: c.Input.Rev, by: c.Input.By, cancel: cancel}
	a := &stemAttempt{machine: m.ID, lease: rand.Text(), claim: c, q: q, ctx: life, size: size, duration: it.Duration, ext: it.Ext,
		kind: c.Kind, media: it, runner: runner, deadline: time.Now().Add(jobBaseTimeout + 4*time.Duration(it.Duration*float64(time.Second))),
		outputs: map[string]string{}, src: open}
	s.handOut(w, a, recipe, it.Size)
}

// alignSource is what an alignment job decodes: the original for the mix,
// or the vocals inside the Partijen set (nil: the original). ErrStale and
// friends (alignmentRetired) when the job no longer matches.
func (s *server) alignSource(ctx context.Context, c store.Job, rec store.Recording) (func(context.Context, int64) (io.Reader, func(), error), int64, error) {
	if _, err := s.alignmentCurrent(ctx, c); err != nil {
		return nil, 0, err
	}
	if c.Kind == "align" {
		return nil, rec.Size, nil
	}
	p, err := s.st.Parts(ctx, c.Workspace, c.Recording, 0)
	if err != nil {
		return nil, 0, err
	}
	if p.Gen != c.Input.Gen || p.Model == fakeModel && !s.fakeParts {
		return nil, 0, store.ErrStale
	}
	part, ok := p.Files["vocals"]
	if !ok || part.Size <= 0 || part.Offset < 0 || part.Offset > p.Bytes-part.Size {
		return nil, 0, store.ErrStale
	}
	open := func(ctx context.Context, from int64) (io.Reader, func(), error) {
		f, err := s.openParts(ctx, p)
		if err != nil {
			return nil, nil, err
		}
		if _, err := f.Seek(part.Offset+from, io.SeekStart); err != nil {
			f.Close()
			return nil, nil, err
		}
		return io.LimitReader(f, part.Size-from), func() { f.Close() }, nil
	}
	return open, part.Size, nil
}

// workAlignInstall checks a machine's envelope and makes the proposal
// from it here, against the current sheet.
func (s *server) workAlignInstall(ctx context.Context, a *stemAttempt, rec store.Recording, path string) error {
	raw, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	amps, err := mediaproc.ParseEnvelope(raw)
	if err != nil || len(amps) > int(maxRecDuration/envelopeStep)+2 {
		return errInvariant
	}
	// The decoded length is the source's duration, within a second.
	if d := rec.Duration; rec.Probed && d > 0 && math.Abs(float64(len(amps))*envelopeStep-d) > 1+0.01*d {
		return errInvariant
	}
	al, err := s.alignmentCurrent(ctx, a.claim)
	if alignmentRetired(err) {
		return nil
	}
	if err != nil {
		return err
	}
	env := playEnvelope(al, amps, envelopeStep)
	if len(env) == 0 {
		return errInvariant // shorter than the part of the recording it should cover
	}
	err = s.st.SavePerformanceProposal(ctx, a.claim.Workspace, al, env, envelopeStep, a.kind == "align-vocal")
	if alignmentRetired(err) {
		return nil
	}
	return err
}

// isMP4: the file starts with an ftyp box.
func isMP4(path string) bool {
	head := make([]byte, 8)
	f, err := os.Open(path)
	if err != nil {
		return false
	}
	_, err = io.ReadFull(f, head)
	f.Close()
	return err == nil && bytes.Equal(head[4:8], []byte("ftyp"))
}

var codecName = regexp.MustCompile(`^[a-z0-9_]{0,32}$`)

// cleanJPEG writes the JPEG at in to out without metadata (the
// orientation aside, as for an upload) and checks that it decodes as a
// JPEG of at most edge px on its long side (0: any).
func cleanJPEG(in, out string, edge int) (exifInfo, error) {
	src, err := os.Open(in)
	if err != nil {
		return exifInfo{}, err
	}
	defer src.Close()
	dst, err := os.OpenFile(out, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o600)
	if err != nil {
		return exifInfo{}, err
	}
	info, err := stripJPEG(src, dst)
	if cerr := dst.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return info, errInvariant
	}
	cfg, format, err := imageConfig(out)
	if err != nil || format != "jpeg" || edge > 0 && max(cfg.Width, cfg.Height) > edge {
		return info, errInvariant
	}
	return info, nil
}

// workMediaInstall checks and installs what a machine made of a media
// item, as runMediaJob does for this server's own lane.
func (s *server) workMediaInstall(ctx context.Context, a *stemAttempt, m workManifest, staged map[string]string) error {
	it, err := s.st.MediaForJob(ctx, a.claim.Workspace, a.claim.Media)
	if errors.Is(err, store.ErrNotFound) {
		return errGone
	}
	if err != nil {
		return err
	}
	if it.Warn != "" {
		return errInvariant
	}
	local := func(name string) string { return a.q.temp(s.media.Path(name)) }
	var outputs []string // media names whose local() file is installed
	defer func() {
		for _, name := range outputs {
			os.Remove(local(name))
		}
	}()
	var remove, next string
	switch {
	case a.kind == "mstream":
		main, low := s.streamTargets(ctx, it, a.claim.Input.By)
		take := func(path, name string, small bool) error {
			if !isMP4(path) {
				return errInvariant
			}
			if s.ff.ffprobe != "" {
				vm, err := s.ff.probeVideo(ctx, path)
				if err != nil || vm.Codec != "h264" || small && min(vm.Width, vm.Height) > 480 ||
					it.Duration > 0 && vm.Duration > 0 && math.Abs(vm.Duration-it.Duration) > 1 {
					return errInvariant
				}
			}
			if err := os.Rename(path, local(name)); err != nil {
				return err
			}
			outputs = append(outputs, name)
			return nil
		}
		if main {
			if err := take(staged["stream.mp4"], mStream(it.ID), false); err != nil {
				return err
			}
			it.Stream = "copy"
		}
		if path := staged["low.mp4"]; low && path != "" {
			if err := take(path, mLow(it.ID), true); err != nil {
				return err
			}
			it.LowCopy = true
		}
		if len(outputs) == 0 {
			return nil
		}
	case it.Kind == "photo":
		if it.Ext != "heic" {
			return nil // converted already (an earlier attempt, or here)
		}
		jpg, display, thumb := mOrig(it.ID, "jpg"), mDisplay(it.ID), mThumb(it.ID)
		outputs = append(outputs, jpg, display, thumb)
		info, err := cleanJPEG(staged["photo.jpg"], local(jpg), 0)
		if err != nil {
			return err
		}
		s.imgSem <- struct{}{}
		w, h, err := photoCopies(local(jpg), local(display), local(thumb), max(info.Orientation, 1))
		<-s.imgSem
		if err != nil {
			return errInvariant
		}
		remove = s.media.Path(mOrig(it.ID, it.Ext))
		it.Width, it.Height, it.Display, it.Thumb = w, h, true, true
		it.Ext, it.Mime, it.State, it.Error = "jpg", "image/jpeg", "ready", ""
	default: // mprep of a video
		vm := videoMeta{Duration: m.Meta.Duration, Width: m.Meta.Width, Height: m.Meta.Height, Codec: m.Meta.Codec, PixFmt: m.Meta.PixFmt, HDR: m.Meta.HDR, Audio: m.Meta.Audio}
		if vm.Width <= 0 || vm.Height <= 0 || vm.Width > 16384 || vm.Height > 16384 || vm.Codec == "" ||
			!codecName.MatchString(vm.Codec) || !codecName.MatchString(vm.PixFmt) || !codecName.MatchString(vm.Audio) ||
			math.IsNaN(vm.Duration) || vm.Duration < 0 || vm.Duration > maxRecDuration ||
			it.Duration > 0 && vm.Duration > 0 && math.Abs(vm.Duration-it.Duration) > 1 {
			return errInvariant
		}
		if path, ok := staged["poster.jpg"]; ok && !it.Poster {
			if _, err := cleanJPEG(path, local(mPoster(it.ID)), mediaproc.PosterEdge); err != nil {
				return err
			}
			outputs = append(outputs, mPoster(it.ID))
			if _, _, err := thumbFrom(local(mPoster(it.ID)), local(mThumb(it.ID))); err != nil {
				return errInvariant
			}
			outputs = append(outputs, mThumb(it.ID))
			it.Poster, it.Thumb = true, true
		}
		it.Width, it.Height = vm.Width, vm.Height
		if vm.Duration > 0 {
			it.Duration = vm.Duration
		}
		it.State, it.Error = "ready", ""
		if it.Stream == "" && playsAsIs(vm, it.Ext) {
			it.Stream = "orig"
		}
		if main, low := s.streamTargets(ctx, it, a.claim.Input.By); main || low {
			next = "mstream"
		}
	}
	err = s.st.SaveProcessedMedia(ctx, it, func(m *store.Media) error {
		for _, name := range outputs {
			if err := os.Rename(local(name), s.media.Path(name)); err != nil {
				return err
			}
			if err := s.media.Commit(name); err != nil {
				return err
			}
		}
		m.Bytes = s.itemBytes(*m)
		return nil
	})
	if err != nil {
		return err
	}
	outputs = nil
	if remove != "" {
		os.Remove(remove)
	}
	if next != "" {
		s.jobs.addMedia(it.Workspace, it.ID, next)
	}
	if it.State == "ready" && it.Warn == "" {
		s.jobs.placeMedia(it.ID)
	}
	return nil
}

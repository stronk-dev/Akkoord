package server

import (
	"context"
	"errors"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func (s *server) archiveSession(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	m := member(r)
	it, err := s.st.MediaByID(r.Context(), m.Workspace.ID, id)
	if err != nil || !store.Full(m.Tier) || it.Uploader != m.ID || it.SourceStream == 0 {
		writeErr(w, 404, "not found")
		return
	}
	a, err := s.st.SessionAudio(r.Context(), it)
	if err != nil {
		storeErr(w, err)
		return
	}
	night := ""
	if a.Night.Day != "" {
		night = a.Night.Key()
	}
	writeJSON(w, 200, map[string]any{"status": a.Status, "recording": a.SessionRecording, "night": night, "waiting": a.Waiting})
}

// A separate single-file lane: a slow archive fetch cannot hold up an
// already delivered video or a browser upload finishing after reconnect.
func (s *server) startSessionAudio() {
	if s.media == nil || s.recDir == "" {
		return
	}
	s.jobs.wg.Add(1)
	go func() {
		defer s.jobs.wg.Done()
		t := time.NewTicker(2 * time.Second)
		defer t.Stop()
		for {
			select {
			case <-s.jobs.ctx.Done():
				return
			case <-t.C:
				s.sessionAudioTick(s.jobs.ctx)
			}
		}
	}()
}

func (s *server) sessionAudioTick(ctx context.Context) {
	a, err := s.st.NextSessionAudio(ctx)
	if err != nil || a.Status != "pending" {
		return
	}
	if a.Waiting {
		s.st.DeferSessionAudio(ctx, a, true)
		return
	}
	job, cancel := context.WithTimeout(ctx, 2*time.Hour)
	defer cancel()
	var id int64
	if a.Device != 0 {
		id, err = s.st.FinishSessionAudio(job, a, 0, 0, nil)
	} else {
		id, err = s.extractSession(job, a)
	}
	if err != nil {
		if ctx.Err() == nil && !errors.Is(err, store.ErrStale) {
			s.st.DeferSessionAudio(ctx, a, false)
		}
		return
	}
	if a.Device == 0 {
		s.derive(a.Workspace, id)
	}
	// Only the uploader may learn about this recording. In particular,
	// the video may already have been shared with the band.
	s.hub.publishTo(a.Workspace, liveEvent{Type: "changed", Topic: "recordings", Path: "/api/recordings/" + strconv.FormatInt(id, 10)}, func(m int64) bool { return m == a.Uploader })
}

func (s *server) extractSession(ctx context.Context, a store.SessionAudio) (int64, error) {
	if a.Warn != "" || !s.ffEnabled() || s.ff.ffprobe == "" || a.Duration <= 0 || a.Duration > maxRecDuration {
		return 0, store.ErrBadChoice
	}
	maxFile, err := s.st.MaxFile(ctx, a.Workspace, s.recMax)
	if err != nil {
		return 0, err
	}
	// A bounded AAC copy of the first audio stream. Keep the reservation
	// floor for uploads and never accept a silently truncated file.
	limit := int64(a.Duration*40000) + (1 << 20)
	if maxFile > 0 {
		limit = min(limit, maxFile)
	}
	space, err := s.recordingSpace(ctx)
	if err != nil {
		return 0, err
	}
	if !space.fits(uint64(limit)) {
		return 0, errDiskFull
	}
	source, done, err := s.mediaSource(ctx, a.Media)
	if err != nil {
		return 0, err
	}
	defer done()
	if err = os.MkdirAll(s.recDir, 0700); err != nil {
		return 0, err
	}
	dir, err := os.MkdirTemp(s.recDir, ".session-")
	if err != nil {
		return 0, err
	}
	defer os.RemoveAll(dir)
	out := filepath.Join(dir, "sound.m4a")
	duration, info, err := s.extractVideoSound(ctx, source, out, limit, a.Duration)
	if err != nil {
		return 0, err
	}
	a.Name = cleanName(strings.TrimSuffix(a.Name, filepath.Ext(a.Name)), 120)
	s.recAdmission.Lock()
	defer s.recAdmission.Unlock()
	q, err := s.st.UploadQuota(ctx, a.Workspace, 0)
	if err != nil {
		return 0, err
	}
	if q.Limit > 0 && info.Size() > q.Limit-q.Used {
		return 0, errPlanLimit
	}
	linked := ""
	id, err := s.st.FinishSessionAudio(ctx, a, info.Size(), roundMS(duration), func(id int64) error {
		dest := s.audioPath(id, "m4a")
		if err := os.Link(out, dest); err != nil {
			return err
		}
		linked = dest
		return syncDirectory(s.recDir)
	})
	if err != nil && linked != "" {
		os.Remove(linked)
	}
	return id, err
}

// Map just one audio stream. Never keep video frames, attachments, chapters or source tags.
func (s *server) extractVideoSound(ctx context.Context, source, out string, limit int64, expected float64) (float64, os.FileInfo, error) {
	ff := s.ff.mp()
	if err := ff.Run(ctx, nil, "-protocol_whitelist", "file", "-i", source, "-map", "0:a:0", "-vn", "-map_metadata", "-1", "-map_chapters", "-1", "-c:a", "aac", "-ac", "2", "-b:a", "192k", "-fs", strconv.FormatInt(limit, 10), out); err != nil {
		return 0, nil, err
	}
	duration, _, err := ff.Probe(ctx, out, maxRecDuration)
	if err != nil {
		return 0, nil, err
	}
	info, err := os.Stat(out)
	if err != nil {
		return 0, nil, err
	}
	if info.Size() <= 0 || info.Size() >= limit || duration <= 0 || math.Abs(duration-expected) > endTol(expected) {
		return 0, nil, store.ErrBadChoice
	}
	return duration, info, nil
}

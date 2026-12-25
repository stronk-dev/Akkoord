package server

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func syncDirectory(path string) error {
	dir, err := os.Open(path)
	if err != nil {
		return err
	}
	defer dir.Close()
	return dir.Sync()
}

func syncInstalled(path string) error {
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close()
	if err = f.Sync(); err != nil {
		return err
	}
	return syncDirectory(filepath.Dir(path))
}

func installSynced(src, dest string) error {
	if err := os.Rename(src, dest); err != nil {
		return err
	}
	return syncInstalled(dest)
}

func (s *server) linkRender(src, ext string) func(int64, string) error {
	return func(id int64, token string) error {
		dest := filepath.Join(s.recDir, localKey(id, ext, token))
		if err := os.Link(src, dest); err != nil {
			return err
		}
		return syncInstalled(dest)
	}
}

func removeRegular(path string) error {
	info, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() {
		return os.ErrInvalid
	}
	if err = os.Remove(path); errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return err
}

var takeNamePattern = regexp.MustCompile(`^[1-9][0-9]*\.(take-[A-Z2-7]{26}\.)?(webm|mp3|wav|ogg|flac|aac|m4a)$`)

func (s *server) sweepTakeFiles(ctx context.Context) {
	err := s.st.SweepTakeFiles(ctx, func(id int64, token, ext string) error {
		name := localKey(id, ext, token)
		if !takeNamePattern.MatchString(name) {
			return os.ErrInvalid
		}
		err := removeRegular(filepath.Join(s.recDir, name))
		if err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
		return syncDirectory(s.recDir)
	})
	if err != nil && ctx.Err() == nil {
		slog.Warn("take cleanup deferred", "err", err)
	}
}

// Strictly disposable workspace names. Never match a resumable upload,
// original, installed bundle or unknown file. Preserve live job attempts.
var scratchName = regexp.MustCompile(`^(?:\.(?:copy|parts|pub)-[0-9]+|restore-[0-9a-f]{52}|[1-9][0-9]*\.(?:peaks\.[0-9]+|(?:proxy|rlow)\.webm|take\.webm|short\.webm|render\.webm|envelope\.f32|take-[a-zA-Z0-9_-]+\.webm|(?:rev-[1-9][0-9]*\.)?chapter-[a-zA-Z0-9_-]+\.webm)\.job-([0-9]+)-([0-9]+)(?:\.part)?)$`)

func (s *server) sweepScratch(ctx context.Context, now time.Time) {
	dir, err := os.Open(s.recDir)
	if err != nil {
		return
	}
	defer dir.Close()
	for ctx.Err() == nil {
		batch, err := dir.ReadDir(128)
		for _, e := range batch {
			m := scratchName.FindStringSubmatch(e.Name())
			if m == nil {
				continue
			}
			info, statErr := e.Info()
			if statErr != nil || !info.Mode().IsRegular() || now.Sub(info.ModTime()) < 24*time.Hour {
				continue
			}
			if m[1] != "" {
				var leased bool
				if err := s.st.DB.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM jobs WHERE id=? AND attempt=? AND state='leased' AND lease_until>?)", m[1], m[2], now.UnixMilli()).Scan(&leased); err != nil || leased {
					continue
				}
			}
			if err := os.Remove(filepath.Join(s.recDir, e.Name())); err != nil && !errors.Is(err, os.ErrNotExist) {
				slog.Warn("recording scratch cleanup deferred")
			}
		}
		if err != nil {
			return
		}
	}
}

// An older SQLite snapshot can have a lower high-water mark than its
// accompanying directory. Leave unmatched files alone and skip their IDs.
func (s *server) reserveExistingNumbers() error {
	dir, err := os.Open(s.recDir)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	defer dir.Close()
	var highest int64
	for {
		entries, err := dir.ReadDir(256)
		for _, entry := range entries {
			n := entry.Name()
			prefix, suffix, ok := strings.Cut(n, ".")
			if !ok || !(suffix == "part" || takeNamePattern.MatchString(n) || chapterRender.MatchString(n) || derivedAudio.MatchString(n)) {
				continue
			}
			if id, e := strconv.ParseInt(prefix, 10, 64); e == nil && id > highest {
				highest = id
			}
		}
		if err == io.EOF {
			break
		}
		if err != nil {
			return err
		}
	}
	_, err = s.st.DB.Exec("UPDATE recording_id_clock SET last_id=? WHERE last_id<?", highest, highest)
	return err
}

func (s *server) startFileMaintenance() {
	if err := s.reserveExistingNumbers(); err != nil {
		slog.Warn("could not check existing recording numbers", "err", err)
	}
	s.jobs.wg.Add(1)
	go func() {
		defer s.jobs.wg.Done()
		ctx := s.jobs.ctx
		tick := time.NewTicker(time.Hour)
		defer tick.Stop()
		for {
			s.purgeAbandoned(ctx, time.Now())
			s.resumeAccountPurges(ctx) // account deletions cut short (ROB-10, datarights.go)
			s.sweepLessonInbox(ctx) // pupil takes past their date or their link (lessoninbox.go)
			s.sweepDeletedRecordings(ctx)
			s.sweepTakeFiles(ctx)
			s.sweepScratch(ctx, time.Now())
			s.sweepCardFiles(ctx)
			select {
			case <-ctx.Done():
				return
			case <-tick.C:
			}
		}
	}()
}

var chapterRender = regexp.MustCompile(`^[1-9][0-9]*\.(?:rev-[1-9][0-9]*\.)?chapter-[a-zA-Z0-9_-]+\.webm$`)
var derivedAudio = regexp.MustCompile(`^[1-9][0-9]*\.(?:peaks\.[0-9]+|(?:proxy|rlow)\.webm|pub\.(?:webm|mp3|wav|ogg|flac|aac|m4a))$`)

// publicCopyName: the public copy of a recording (pubcopy.go), a derived file.
var publicCopyName = regexp.MustCompile(`^[1-9][0-9]*\.pub\.[a-z0-9]+$`)

// A prefix alone proves neither ownership nor generation. Leave other
// tokens, unrecognized files and leased scratch for their own reconciler.
func (s *server) recordingFiles(rec store.Recording, derivedOnly bool) []string {
	var paths []string
	prefix := strconv.FormatInt(rec.ID, 10) + "."
	audio := localKey(rec.ID, rec.Ext, rec.LocalToken)
	dir, err := os.Open(s.recDir)
	if err != nil {
		return nil
	}
	defer dir.Close()
	for {
		entries, err := dir.ReadDir(128)
		for _, entry := range entries {
			n := entry.Name()
			if !strings.HasPrefix(n, prefix) || !entry.Type().IsRegular() {
				continue
			}
			if chapterRender.MatchString(n) || derivedAudio.MatchString(n) ||
				(!derivedOnly && (rec.State == "uploading" && n == prefix+"part" || n == audio && takeNamePattern.MatchString(n))) {
				paths = append(paths, filepath.Join(s.recDir, n))
			}
		}
		if err != nil {
			return paths
		}
	}
}

// Collect derivative names in one pass, outside the SQLite writer lock.
// Re-read each receipt under the lock before unlinking anything.
func (s *server) sweepDeletedRecordings(ctx context.Context) {
	ids, err := s.st.PendingRecordingCleanup(ctx)
	if err != nil {
		if ctx.Err() == nil {
			slog.Warn("recording cleanup scan deferred", "err", err)
		}
		return
	}
	s.cleanupRecordings(ctx, ids)
}

func (s *server) cleanupRecordings(ctx context.Context, ids []int64) {
	if len(ids) == 0 || s.recDir == "" {
		return
	}
	names := make(map[int64][]string, len(ids))
	for _, id := range ids {
		names[id] = nil
	}
	dir, err := os.Open(s.recDir)
	if err != nil {
		return
	}
	defer dir.Close()
	for ctx.Err() == nil {
		entries, err := dir.ReadDir(128)
		for _, entry := range entries {
			n := entry.Name()
			prefix, _, _ := strings.Cut(n, ".")
			id, parseErr := strconv.ParseInt(prefix, 10, 64)
			if _, ok := names[id]; parseErr == nil && ok && (chapterRender.MatchString(n) || derivedAudio.MatchString(n)) {
				names[id] = append(names[id], n)
			}
		}
		if err == io.EOF {
			break
		}
		if err != nil {
			return
		}
	}
	for id, derived := range names {
		err := s.st.FinishRecordingCleanup(ctx, id, func(r store.Recording) error {
			s.jobs.forget(id)
			audio := localKey(id, r.Ext, r.LocalToken)
			final := filepath.Join(s.recDir, audio)
			if takeNamePattern.MatchString(audio) {
				if fi, e := os.Lstat(final); e == nil && fi.Size() != r.Size {
					return os.ErrInvalid
				}
			}
			if r.State == "uploading" {
				// If both paths exist after a failed link, an unrelated final
				// file is not ours. Keep the receipt and partial for inspection.
				part := s.partPath(id)
				if takeNamePattern.MatchString(audio) {
					if fi, e := os.Lstat(final); e == nil {
						if r.LocalToken == "" && r.Received != r.Size {
							return os.ErrInvalid
						}
						if pi, e := os.Lstat(part); e == nil && !os.SameFile(pi, fi) {
							return os.ErrExist
						} else if e != nil && !errors.Is(e, os.ErrNotExist) {
							return e
						}
					} else if !errors.Is(e, os.ErrNotExist) {
						return e
					}
				}
				if err := removeRegular(part); err != nil {
					return err
				}
			}
			if takeNamePattern.MatchString(audio) {
				if err := removeRegular(final); err != nil {
					return err
				}
			}
			for _, n := range derived {
				if err := removeRegular(filepath.Join(s.recDir, n)); err != nil {
					return err
				}
			}
			return syncDirectory(s.recDir)
		})
		if err != nil && ctx.Err() == nil {
			slog.Warn("recording cleanup deferred", "recording", id, "err", err)
		}
	}
}

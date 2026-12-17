package server

import (
	"context"
	"errors"
	"log/slog"
	"os"
	"path/filepath"
	"regexp"
	"time"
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

var takeNamePattern = regexp.MustCompile(`^[1-9][0-9]*\.(take-[A-Z2-7]{26}\.)?(webm|mp3|wav|ogg|flac|aac|m4a)$`)

func (s *server) sweepTakeFiles(ctx context.Context) {
	err := s.st.SweepTakeFiles(ctx, func(id int64, token, ext string) error {
		name := localKey(id, ext, token)
		if !takeNamePattern.MatchString(name) {
			return os.ErrInvalid
		}
		err := os.Remove(filepath.Join(s.recDir, name))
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
var scratchName = regexp.MustCompile(`^(?:\.(?:copy|parts)-[0-9]+|restore-[0-9a-f]{52}|[1-9][0-9]*\.(?:peaks\.[0-9]+|proxy\.webm|take\.webm|short\.webm|chapter-[a-zA-Z0-9_-]+\.webm)\.job-([0-9]+)-([0-9]+)(?:\.part)?)$`)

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

func (s *server) startFileMaintenance() {
	s.jobs.wg.Add(1)
	go func() {
		defer s.jobs.wg.Done()
		ctx := s.jobs.ctx
		tick := time.NewTicker(time.Hour)
		defer tick.Stop()
		for {
			s.sweepTakeFiles(ctx)
			s.sweepScratch(ctx, time.Now())
			select {
			case <-ctx.Done():
				return
			case <-tick.C:
			}
		}
	}()
}

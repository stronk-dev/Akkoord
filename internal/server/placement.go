package server

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/recstore"
	"github.com/stronk-dev/akkoord/internal/store"
)

func WithS3(t *recstore.S3) Option {
	return func(s *server) {
		if t != nil {
			// The same bucket may keep backups under a prefix of its own,
			// whatever the recordings do (DESIGN §9, Backups as a policy).
			s.backupS3 = t.Backups()
			if err := s.st.CheckTarget(context.Background(), t.ID); err != nil {
				slog.Error("existing storage worker must be restored locally before switching targets")
				s.st.SetMirrorOnly(true)
				return
			}
			s.remote = t
			s.target = t.ID
			// Originals on the bucket are sealed like a machine's store,
			// under storage settings next to the database (objectseal.go).
			data := ""
			if f := s.st.DBFile(context.Background()); f != "" {
				data = filepath.Dir(f)
			}
			if data == "" {
				slog.Warn("S3 originals stay unencrypted: no data folder for their keys")
				return
			}
			seal, err := openS3Seal(t, filepath.Join(data, "storage"))
			if err != nil {
				slog.Error("S3 originals are paused: check the storage settings folder next to the database", "err", err)
				s.st.SetMirrorOnly(true)
				s.remote, s.target = nil, ""
				return
			}
			s.s3seal = seal
			s.remote = seal.codec
		}
	}
}
func (s *server) adminStorage(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodGet && r.URL.Query().Get("audit") == "local" {
		s.auditStorage(w, r)
		return
	}
	if r.Method == http.MethodPut {
		var q struct {
			Band    int64  `json:"band"`
			Policy  string `json:"policy"`
			Session string `json:"session"`
		}
		if !readJSON(w, r, &q) {
			return
		}
		// A pre-pairing (or stale) admin page cannot approve a different
		// destination. Clearing a band override can also enable remote copies.
		if q.Policy != "local" && (s.vault == nil && q.Session != "" ||
			s.vault != nil && (q.Session == "" || q.Session != s.vault.session)) {
			writeErr(w, 409, "storage session changed")
			return
		}
		if s.recDir == "" || strings.Contains(q.Policy, "s3") && (s.remote == nil || s.vault != nil && !s.vaultReport().Healthy) {
			writeErr(w, 400, "target unavailable")
			return
		}
		// An older page cannot retire local copies by setting a raw policy,
		// including by removing an override under a machine-only default.
		if s.vault != nil && (q.Policy == "s3" || q.Policy == "" && s.st.ServerPolicy(r.Context()) == "s3") {
			writeErr(w, 400, "review the change on the machine card")
			return
		}
		// Accept old clients without creating new remote-first worker rules.
		if s.vault != nil && q.Policy == "s3+local" {
			q.Policy = "local+s3"
		}
		if err := s.st.SetPlacement(r.Context(), s.actor(r), q.Band, q.Policy); err != nil {
			if errors.Is(err, store.ErrConflict) {
				writeErr(w, 400, "invalid policy")
				return
			}
			serverErr(w, err)
			return
		}
		if s.remote != nil {
			s.jobs.place(0)
			s.jobs.placeMedia(0)
		}
	}
	report, err := s.st.PlacementReport(r.Context(), s.target)
	if err != nil {
		serverErr(w, err)
		return
	}
	space, err := s.recordingSpace(r.Context())
	if err != nil {
		serverErr(w, err)
		return
	}
	if s.vault != nil {
		report.S3 = false
	}
	writeJSON(w, 200, struct {
		store.PlacementReport
		Space  recordingSpace `json:"space"`
		Worker *vaultReport   `json:"worker,omitempty"`
		Seal   *sealReport    `json:"encryption,omitempty"`
	}{report, space, s.vaultReport(), s.sealReport(storeCopies(report))})
}

// storeCopies: how many verified copies the database knows on the store
// away from this server (originals, Partijen sets, media).
func storeCopies(r store.PlacementReport) int64 {
	var n int64
	for _, b := range r.Bands {
		n += b.Remote + b.RemoteSets + b.RemoteMedia
	}
	return n
}

func (j *jobRunner) place(id int64) {
	if j.s.transfers == nil {
		return
	}
	if err := j.s.st.ScheduleStorage(j.ctx, id); err != nil {
		if j.ctx.Err() == nil {
			slog.Error("scheduling storage", "err", err)
		}
		return
	}
	j.s.transfers.signal()
}

// After a user deletion, replacement or return to local, delete only the
// retired opaque key on the original target. Retain tombstones on failure.
func (s *server) cleanRetired(ctx context.Context) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	keys, err := s.st.RetiredCopies(ctx, s.target)
	if err != nil {
		return
	}
	for _, key := range keys {
		if ctx.Err() != nil {
			return
		}
		if !s.st.BeginRetirement(ctx, s.target, key.Key) {
			continue
		}
		// A policy retirement is conditional on a live verified successor.
		// Explicit deletion and audio replacement have no remaining source.
		if key.ID != 0 {
			sum, err := checksum(ctx, s.localStore(), localKey(key.ID, key.Ext, key.LocalToken), key.Size)
			if err != nil || sum != key.Digest {
				// A second policy change may already have moved the same
				// original back to S3 using a fresh key.
				p, e := s.st.Placement(ctx, key.ID)
				if e != nil || !p.Remote || p.Key == key.Key || p.Target != s.target || p.Digest != key.Digest {
					continue
				}
				if got, e := checksum(ctx, s.remote, p.Key, key.Size); e != nil || got != key.Digest {
					continue
				}
			}
		}
		if err := s.remote.Delete(ctx, key.Key); err == nil {
			_ = s.st.ForgetRetired(ctx, s.target, key.Key)
		}
	}
}
func (s *server) localStore() recstore.Storage { return recstore.Local(s.recDir) }
func localKey(id int64, ext, token string) string {
	if token != "" {
		return fmt.Sprintf("%d.take-%s.%s", id, token, ext)
	}
	return fmt.Sprintf("%d.%s", id, ext)
}

// Applications always enforce their own visibility check before opening.
// Never redirect to S3 or let a policy change reinterpret an old key.
func (s *server) original(ctx context.Context, id int64, ext string) (io.ReadSeekCloser, error) {
	p, err := s.st.Placement(ctx, id)
	if err != nil {
		return nil, err
	}
	local := func() (io.ReadSeekCloser, error) { return s.localStore().Get(ctx, localKey(id, ext, p.LocalToken)) }
	if !p.Remote || p.Target != s.target || s.remote == nil {
		if p.Local {
			return local()
		}
		if isVaultTarget(p.Target) {
			return nil, recstore.ErrUnavailable
		}
		return nil, os.ErrNotExist
	}
	preferLocal := p.Local && (isVaultTarget(p.Target) || strings.HasPrefix(p.Policy, "local"))
	if preferLocal {
		if f, err := local(); err == nil {
			return f, nil
		} else if errors.Is(err, os.ErrNotExist) && s.st.MissingLocal(ctx, id, p.Key) == nil {
			s.jobs.place(id)
		}
	}
	f, err := s.remote.Get(ctx, p.Key)
	if err != nil && p.Local && !preferLocal {
		fallback, localErr := local()
		if localErr == nil && errors.Is(err, os.ErrNotExist) && s.st.MissingRemote(ctx, id, p.Key) == nil {
			s.jobs.place(id)
		}
		return fallback, localErr
	}
	return f, err
}

var errTarget = errors.New("S3 target changed")
var errChecksum = errors.New("recording checksum mismatch")

func digest(f io.Reader, size int64) (string, error) {
	h := sha256.New()
	n, err := io.Copy(h, f)
	if err != nil {
		return "", err
	}
	if n != size {
		return "", errChecksum
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}
func checksum(ctx context.Context, t recstore.Storage, key string, size int64) (string, error) {
	var f io.ReadSeekCloser
	var err error
	if direct, ok := t.(interface {
		GetUncached(context.Context, string) (io.ReadSeekCloser, error)
	}); ok {
		f, err = direct.GetUncached(ctx, key)
	} else {
		f, err = t.Get(ctx, key)
	}
	if err != nil {
		return "", err
	}
	defer f.Close()
	return digest(f, size)
}

// Stage into an unguessable scratch file for ffmpeg or local restoration.
// Never expose it at the original's path until read-back has succeeded.
func (s *server) stage(ctx context.Context, p store.Placement, size int64) (string, error) {
	if !p.Remote || p.Target != s.target || s.remote == nil {
		return "", os.ErrNotExist
	}
	if err := s.roomFor(size); err != nil {
		return "", err
	}
	f, err := s.remote.Get(ctx, p.Key)
	if err != nil {
		return "", err
	}
	defer f.Close()
	key := fmt.Sprintf("restore-%x", rand.Text())
	if err = s.localStore().Put(ctx, key, f, size, p.Digest); err != nil {
		return "", err
	}
	path := filepath.Join(s.recDir, key)
	sum, err := checksum(ctx, s.localStore(), key, size)
	if err != nil || sum != p.Digest {
		os.Remove(path)
		return "", errChecksum
	}
	return path, nil
}

func (s *server) runStorage(ctx context.Context, q *job) error {
	ctx, cancel := context.WithTimeout(ctx, 6*time.Hour)
	defer cancel()
	if err := s.runOriginalStorage(ctx, q); err != nil {
		return err
	}
	return s.moveParts(ctx, q)
}

func (s *server) runOriginalStorage(ctx context.Context, q *job) error {
	rec, err := s.st.Recording(ctx, q.ws, q.Recording)
	if err != nil {
		return err
	}
	if rec.Parent != 0 || rec.State == "uploading" {
		return errGone
	}
	p, err := s.st.Placement(ctx, rec.ID)
	if err != nil {
		return err
	}
	if p.Key != "" && p.Target != s.target {
		return errTarget
	}
	// A transfer for a newly generated part set should not re-download an
	// already verified original on every attempt.
	if p.Local && p.Remote && dualPolicy(p.Policy) || p.Remote && !p.Local && p.Policy == "s3" {
		return nil
	}
	if p.Policy == "local" && p.Key == "" {
		return nil
	}
	if p.Key != "" && p.Policy != "local" && !p.Remote {
		if err := s.probeMirror(ctx, p.Key); err != nil {
			return err
		}
	}
	l, key := s.localStore(), localKey(rec.ID, rec.Ext, p.LocalToken)
	// Hash and upload the same open file. A take replacement can atomically
	// swap the path between verification and the PUT for this generation.
	f, err := l.Get(ctx, key)
	var sum string
	if err == nil {
		defer f.Close()
		sum, err = digest(f, rec.Size)
	}
	if err != nil || p.Digest != "" && sum != p.Digest {
		// Missing/corrupt local data can never overwrite the backup.
		if !p.Remote {
			return errChecksum
		}
		if p.Policy == "s3" {
			verified, e := checksum(ctx, s.remote, p.Key, rec.Size)
			if e != nil {
				return e
			}
			if verified != p.Digest {
				return errChecksum
			}
			p.Local = false
			return s.st.UpdateCopy(ctx, rec.ID, p, func() error { return l.Delete(ctx, key) })
		}
		tmp, err := s.stage(ctx, p, rec.Size)
		if err != nil {
			return err
		}
		defer os.Remove(tmp)
		p.Local = true
		return s.st.UpdateCopy(ctx, rec.ID, p, func() error { return installSynced(tmp, filepath.Join(s.recDir, key)) })
	}
	p.Local = true
	if p.Policy == "local" {
		return s.st.UpdateCopy(ctx, rec.ID, p, nil)
	}
	newKey := p.Key == ""
	if newKey {
		p.Key, p.Digest, p.Target = rand.Text(), sum, s.target
		if err := s.st.ReserveCopy(ctx, q.ws, rec.ID, p); err != nil {
			return err
		}
	}
	if !p.Remote {
		if err = s.mirror(ctx, p.Key, f, rec.Size, p.Digest, !newKey); err != nil {
			return err
		}
	} else {
		remoteSum, err := checksum(ctx, s.remote, p.Key, rec.Size)
		if err != nil {
			// Moving to S3-only can discover a lost backup before playback.
			if errors.Is(err, os.ErrNotExist) {
				if e := s.st.MissingRemote(ctx, rec.ID, p.Key); e != nil {
					return e
				}
			}
			return err
		}
		if remoteSum != p.Digest {
			return errChecksum
		}
	}
	p.Remote = true
	// Commit proof first. Even a crash while retiring the local original
	// leaves the verified remote generation addressable on restart.
	if err = s.st.UpdateCopy(ctx, rec.ID, p, nil); err != nil {
		return err
	}
	if p.Policy != "s3" {
		return nil
	}
	p.Local = false
	return s.st.UpdateCopy(ctx, rec.ID, p, func() error { return l.Delete(ctx, key) })
}

// Fail fast on a retry while the bucket is down. Rehashing hours of
// audio on every delayed attempt would compete with local playback.
func (s *server) probeMirror(ctx context.Context, key string) error {
	_, err := s.remote.Stat(ctx, key)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return err
}

// mirror writes only if the immutable key has no verified copy yet. A retry
// after a lost response must not overwrite a successful upload.
func (s *server) mirror(ctx context.Context, key string, f io.ReadSeeker, size int64, want string, checkExisting bool) error {
	if checkExisting {
		sum, err := checksum(ctx, s.remote, key, size)
		if err == nil && sum == want {
			return nil
		}
		if err != nil && !errors.Is(err, os.ErrNotExist) && !errors.Is(err, errChecksum) {
			return err
		}
	}
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return err
	}
	if err := s.remote.Put(ctx, key, f, size, want); err != nil {
		return err
	}
	sum, err := checksum(ctx, s.remote, key, size)
	if err != nil {
		return err
	}
	if sum != want {
		return errChecksum
	}
	return nil
}

// Serve the same temporary status for an authorised original or a part.
// Access checks and the public part exclusion happen before opening storage.
func audioReadError(w http.ResponseWriter, err error) {
	if errors.Is(err, recstore.ErrUnavailable) || errors.Is(err, context.DeadlineExceeded) {
		w.Header().Set("Retry-After", "30")
		writeErr(w, http.StatusServiceUnavailable, "audio temporarily unavailable")
		return
	}
	writeErr(w, http.StatusNotFound, "file missing")
}

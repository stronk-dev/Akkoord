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
			s.backupS3 = t
			s.s3raw = t
		}
	}
}

// setupStores opens the stores that hold originals away from this server,
// once every option is known (stores.go): the recordings machine's codec
// first, then the S3 bucket, both at once when both are configured (M65).
func (s *server) setupStores() {
	if s.backupS3 != nil {
		s.backupS3 = s.backupS3.Backups()
	}
	// The bucket's settings folder first: S3 keys an earlier version kept
	// in storage/ move to storage/s3 before the machine's codec reads
	// storage/ as its own.
	s3dir := ""
	if s.s3raw != nil {
		if f := s.st.DBFile(context.Background()); f != "" {
			s3dir = s3SealDir(context.Background(), s.st, filepath.Dir(f))
		}
	}
	if v := s.vault; v != nil {
		s.st.SetMirrorOnly(true)
		var also []string
		if s.s3raw != nil {
			also = append(also, s.s3raw.ID)
		}
		if err := s.configureVault(v, also...); err != nil {
			slog.Error("recordings on a machine are disabled; check the storage settings folder", "err", err)
		}
	}
	if t := s.s3raw; t != nil {
		s.openS3(t, s3dir)
	}
	s.refreshMirrorOnly()
}

// refreshMirrorOnly: "only away from this server" needs the machine's
// Alleen op switch while the machine holds recordings. Beside S3 without
// a recordings machine, S3 alone decides, as before machines (M65).
func (s *server) refreshMirrorOnly() {
	v := s.vault
	if v == nil {
		return
	}
	if v.storage == nil {
		// No machine store: S3 alone when it opened, else nothing away.
		s.st.SetMirrorOnly(s.remote == nil)
		return
	}
	s.mirrorOnlyWith(v.remoteOnly.Load())
}

// mirrorOnlyWith applies the rule for the machine's switch remoteOnly;
// the caller may hold vault.mu.
func (s *server) mirrorOnlyWith(remoteOnly bool) {
	s.st.SetMirrorOnly(!remoteOnly && (s.s3store == nil || s.classHolder("recordings") != ""))
}

// openS3 checks and seals the bucket: the store away from this server, or
// the second store beside the recordings machine. dir: its settings
// folder ("" without a data folder).
func (s *server) openS3(t *recstore.S3, dir string) {
	var also []string
	if s.target != "" {
		also = append(also, s.target)
	}
	if err := s.st.CheckTarget(context.Background(), t.ID, also...); err != nil {
		slog.Error("existing storage worker must be restored locally before switching targets")
		s.st.SetMirrorOnly(true)
		return
	}
	// Originals on the bucket are sealed like a machine's store, under
	// storage settings of their own next to the database (objectseal.go).
	var store recstore.Storage = t
	if dir == "" {
		slog.Warn("S3 originals stay unencrypted: no data folder for their keys")
	} else {
		seal, err := openS3Seal(t, dir)
		if err != nil {
			slog.Error("S3 originals are paused: check the storage settings folder next to the database", "err", err)
			if s.remote == nil {
				s.st.SetMirrorOnly(true)
			}
			return
		}
		s.s3seal = seal
		store = seal.codec
	}
	if s.remote == nil {
		s.remote, s.target = store, t.ID
	} else {
		s.s3store, s.s3target = store, t.ID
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
		machine := s.vaultInUse()
		if q.Policy != "local" && (!machine && q.Session != "" && s.vault == nil ||
			machine && (q.Session == "" || q.Session != s.vault.session)) {
			writeErr(w, 409, "storage session changed")
			return
		}
		if s.recDir == "" || strings.Contains(q.Policy, "s3") && (s.remote == nil || machine && !s.vaultReport().Healthy) {
			writeErr(w, 400, "target unavailable")
			return
		}
		// An older page cannot retire local copies by setting a raw policy,
		// including by removing an override under a machine-only default.
		if machine && (q.Policy == "s3" || q.Policy == "" && s.st.ServerPolicy(r.Context()) == "s3") {
			writeErr(w, 400, "review the change on the machine card")
			return
		}
		// Accept old clients without creating new remote-first worker rules.
		if machine && q.Policy == "s3+local" {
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
	report, err := s.st.PlacementReport(r.Context(), s.target, s.s3target)
	if err != nil {
		serverErr(w, err)
		return
	}
	space, err := s.recordingSpace(r.Context())
	if err != nil {
		serverErr(w, err)
		return
	}
	var worker *vaultReport
	if s.vaultInUse() {
		report.S3 = false
		worker = s.vaultReport()
	}
	out := struct {
		store.PlacementReport
		Space  recordingSpace `json:"space"`
		Worker *vaultReport   `json:"worker,omitempty"`
		Seal   *sealReport    `json:"encryption,omitempty"`
		// Both stores at once (stores.go): the store choices and, per band,
		// the verified copies in S3 beside those on the machine.
		Both         bool             `json:"both"`
		StoreDefault string           `json:"store_default,omitempty"`
		StoreBands   map[int64]string `json:"store_bands,omitempty"`
		S3Copies     []s3Band         `json:"s3_copies,omitempty"`
		SealS3       *sealReport      `json:"encryption_s3,omitempty"`
	}{PlacementReport: report, Space: space, Worker: worker, Seal: s.sealReport("", storeCopies(report))}
	if s.bothStores() {
		out.Both = true
		if out.StoreDefault, out.StoreBands, err = s.st.StoreChoices(r.Context()); err != nil {
			serverErr(w, err)
			return
		}
		second, err := s.st.PlacementReport(r.Context(), s.s3target, s.target)
		if err != nil {
			serverErr(w, err)
			return
		}
		out.S3Copies = make([]s3Band, 0, len(second.Bands))
		for _, b := range second.Bands {
			out.S3Copies = append(out.S3Copies, s3Band{ID: b.ID, Remote: b.Remote, RemoteBytes: b.RemoteBytes, RemoteSets: b.RemoteSets, RemotePartBytes: b.RemotePartBytes, RemoteMedia: b.RemoteMedia, RemoteMediaBytes: b.RemoteMediaBytes})
		}
		out.SealS3 = s.sealReport("s3", storeCopies(second))
	}
	writeJSON(w, 200, out)
}

// s3Band: one band's verified copies in S3 when both stores are open.
type s3Band struct {
	ID               int64 `json:"id"`
	Remote           int64 `json:"remote"`
	RemoteBytes      int64 `json:"remote_bytes"`
	RemoteSets       int64 `json:"remote_sets"`
	RemotePartBytes  int64 `json:"remote_part_bytes"`
	RemoteMedia      int64 `json:"remote_media"`
	RemoteMediaBytes int64 `json:"remote_media_bytes"`
}

// adminStorageStore saves which store holds originals away from this
// server, for the server (band 0) or one band ("" follows the server),
// when both the recordings machine and the S3 backend are open (M65).
// Copies in a store the choice no longer names move on their next check.
//
//	PUT /api/admin/storage/store {band, store, session} → 204
func (s *server) adminStorageStore(w http.ResponseWriter, r *http.Request) {
	var q struct {
		Band    int64  `json:"band"`
		Store   string `json:"store"`
		Session string `json:"session"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	if !s.bothStores() {
		writeErr(w, 400, "target unavailable")
		return
	}
	if q.Session == "" || q.Session != s.vault.session {
		writeErr(w, 409, "storage session changed")
		return
	}
	if err := s.st.SetStoreChoice(r.Context(), s.actor(r), q.Band, q.Store); err != nil {
		if errors.Is(err, store.ErrConflict) {
			writeErr(w, 400, "invalid store")
			return
		}
		serverErr(w, err)
		return
	}
	s.transfers.signal()
	w.WriteHeader(204)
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
// Each open store sweeps its own tombstones (stores.go).
func (s *server) cleanRetired(ctx context.Context) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	for _, target := range s.storeTargets() {
		s.cleanRetiredOn(ctx, target)
	}
}

func (s *server) cleanRetiredOn(ctx context.Context, target string) {
	st := s.storeAt(target)
	keys, err := s.st.RetiredCopies(ctx, target)
	if err != nil || st == nil {
		return
	}
	for _, key := range keys {
		if ctx.Err() != nil {
			return
		}
		if !s.st.BeginRetirement(ctx, target, key.Key) {
			continue
		}
		// A policy retirement is conditional on a live verified successor.
		// Explicit deletion and audio replacement have no remaining source.
		if key.ID != 0 {
			sum, err := checksum(ctx, s.localStore(), localKey(key.ID, key.Ext, key.LocalToken), key.Size)
			if err != nil || sum != key.Digest {
				// A second policy change may already have moved the same
				// original back to a store using a fresh key.
				p, e := s.st.Placement(ctx, key.ID)
				next := s.storeAt(p.Target)
				if e != nil || !p.Remote || p.Key == key.Key || next == nil || p.Digest != key.Digest {
					continue
				}
				if got, e := checksum(ctx, next, p.Key, key.Size); e != nil || got != key.Digest {
					continue
				}
			}
		}
		if err := st.Delete(ctx, key.Key); err == nil {
			_ = s.st.ForgetRetired(ctx, target, key.Key)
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
	remote := s.storeAt(p.Target)
	if !p.Remote || remote == nil {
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
	f, err := remote.Get(ctx, p.Key)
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
	remote := s.storeAt(p.Target)
	if !p.Remote || remote == nil {
		return "", os.ErrNotExist
	}
	if err := s.roomFor(size); err != nil {
		return "", err
	}
	f, err := remote.Get(ctx, p.Key)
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
	if p.Key != "" && s.storeAt(p.Target) == nil {
		return errTarget
	}
	// A copy in a store the band's choice no longer names moves: this
	// server's verified original first, then a fresh copy where the choice
	// points (stores.go).
	if p.Key != "" && p.Policy != "local" && !s.acceptsTarget(p.Store, p.Target) {
		if err := s.rehomeOriginal(ctx, rec, &p); err != nil {
			return err
		}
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
		if err := s.probeMirror(ctx, p.Target, p.Key); err != nil {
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
			verified, e := checksum(ctx, s.storeAt(p.Target), p.Key, rec.Size)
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
		p.Key, p.Digest, p.Target = rand.Text(), sum, s.pickTarget(p.Store, rec.Size)
		if err := s.st.ReserveCopy(ctx, q.ws, rec.ID, p); err != nil {
			return err
		}
	}
	if !p.Remote {
		if err = s.mirror(ctx, p.Target, p.Key, f, rec.Size, p.Digest, !newKey); err != nil {
			return err
		}
	} else {
		remoteSum, err := checksum(ctx, s.storeAt(p.Target), p.Key, rec.Size)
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

// rehomeOriginal frees an original from a store its band's choice no
// longer names: it makes sure this server holds the verified original
// (fetching it back when only the old store had it), then retires the old
// copy, which the cleanup deletes only after checking that original or a
// verified successor. p becomes a placement without a copy, so the caller
// places a fresh one where the choice points.
func (s *server) rehomeOriginal(ctx context.Context, rec store.Recording, p *store.Placement) error {
	l, key := s.localStore(), localKey(rec.ID, rec.Ext, p.LocalToken)
	good := false
	if p.Local {
		if sum, err := checksum(ctx, l, key, rec.Size); err == nil && sum == p.Digest {
			good = true
		}
	}
	if !good {
		if !p.Remote {
			return errChecksum
		}
		tmp, err := s.stage(ctx, *p, rec.Size)
		if err != nil {
			return err
		}
		defer os.Remove(tmp)
		p.Local = true
		if err := s.st.UpdateCopy(ctx, rec.ID, *p, func() error { return installSynced(tmp, filepath.Join(s.recDir, key)) }); err != nil {
			return err
		}
	}
	if err := s.st.RetireCopy(ctx, rec.ID, p.Key); err != nil {
		return err
	}
	p.Key, p.Target, p.Digest, p.Remote, p.Local = "", "", "", false, true
	return nil
}

// Fail fast on a retry while the bucket is down. Rehashing hours of
// audio on every delayed attempt would compete with local playback.
func (s *server) probeMirror(ctx context.Context, target, key string) error {
	remote := s.storeAt(target)
	if remote == nil {
		return errTarget
	}
	_, err := remote.Stat(ctx, key)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return err
}

// mirror writes only if the immutable key has no verified copy yet. A retry
// after a lost response must not overwrite a successful upload.
func (s *server) mirror(ctx context.Context, target, key string, f io.ReadSeeker, size int64, want string, checkExisting bool) error {
	remote := s.storeAt(target)
	if remote == nil {
		return errTarget
	}
	if checkExisting {
		sum, err := checksum(ctx, remote, key, size)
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
	if err := remote.Put(ctx, key, f, size, want); err != nil {
		return err
	}
	sum, err := checksum(ctx, remote, key, size)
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

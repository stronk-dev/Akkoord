package server

// Object encryption per store (DESIGN §9, "Encryption at rest"): each
// store that holds originals away from this server, the recordings
// machine's store and the S3 bucket (one or both, stores.go), seals new
// objects by default under its own key set, and an admin may switch that
// off and on per store in Beheer → Machines → Opslag van opnames. The
// switch changes only what is written next: every object carries its own
// header and stays readable either way, and originals the bucket held
// before it was sealed are read as they are. The keys stay in the storage
// settings folders next to the database (the machine's in storage/, the
// bucket's in storage/s3/, each config.json and keys/), go into every
// sealed backup and never into a response, export or log.
//
//	PUT  /api/admin/storage/encryption        {on, session, store?} → {on}
//	POST /api/admin/storage/encryption/count  {store?} → 202 (the count shows in GET /api/admin/storage)
//
// store is "machine" or "s3"; without it, the machine's store when there
// is one, else the bucket's. The machine's store needs the page's storage
// session.

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"time"

	"github.com/stronk-dev/akkoord/internal/recstore"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/vaultcodec"
	"github.com/stronk-dev/akkoord/internal/vaultlink"
)

// s3Seal seals originals on the S3 bucket with the same codec as a
// machine's store, under its own storage settings folder.
type s3Seal struct {
	dir   string
	mu    sync.Mutex
	cfg   vaultlink.Config
	codec *vaultcodec.Storage
}

// openS3Seal wraps the bucket in the codec: storage settings in dir (made
// on first use, encryption on), legacy plain originals readable as they
// are.
func openS3Seal(t *recstore.S3, dir string) (*s3Seal, error) {
	cfg, err := vaultlink.ReadConfig(dir)
	if errors.Is(err, os.ErrNotExist) {
		if err = os.MkdirAll(dir, 0o700); err == nil {
			cfg, err = vaultlink.InitConfig(dir)
		}
	}
	if err != nil {
		return nil, err
	}
	codec, err := vaultcodec.New(t, vaultcodec.Config{Target: t.ID, KeyDir: filepath.Join(dir, "keys"), ActiveKey: cfg.ActiveKey, AllowPlain: true})
	if err != nil {
		return nil, err
	}
	return &s3Seal{dir: dir, cfg: cfg, codec: codec}, nil
}

// s3SealDir is the S3 originals' settings folder, storage/s3 next to the
// database: a key set of its own beside the machine's in storage/ (M65).
// A server that sealed S3 originals before kept them in storage/ itself;
// when no recordings machine is bound to that folder, it moves into
// storage/s3 once, so the keys stay with the originals they sealed.
func s3SealDir(ctx context.Context, st *store.Store, data string) string {
	old := filepath.Join(data, "storage")
	dir := filepath.Join(old, "s3")
	if _, err := os.Stat(filepath.Join(dir, "config.json")); err == nil {
		return dir
	}
	cfg, err := vaultlink.ReadConfig(old)
	if err != nil || st.WorkerBinding(ctx) == "worker-"+cfg.ID {
		return dir
	}
	if err := adoptS3Settings(old, dir); err != nil {
		slog.Error("moving the S3 storage settings into storage/s3", "err", err)
	}
	return dir
}

// adoptS3Settings moves config.json and keys/ from old into dir. Each key
// file is copied and synced before the old one goes, and the config last.
func adoptS3Settings(old, dir string) error {
	if err := os.MkdirAll(filepath.Join(dir, "keys"), 0o700); err != nil {
		return err
	}
	keys, _ := filepath.Glob(filepath.Join(old, "keys", "*.key"))
	for _, k := range keys {
		if err := copySynced(k, filepath.Join(dir, "keys", filepath.Base(k))); err != nil {
			return err
		}
	}
	if err := copySynced(filepath.Join(old, "config.json"), filepath.Join(dir, "config.json")); err != nil {
		return err
	}
	for _, k := range keys {
		os.Remove(k)
	}
	return os.Remove(filepath.Join(old, "config.json"))
}

func copySynced(from, to string) error {
	in, err := os.Open(from)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(to, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	_, err = io.Copy(out, in)
	if e := out.Sync(); err == nil {
		err = e
	}
	if e := out.Close(); err == nil {
		err = e
	}
	return err
}

// sealTarget is a store whose encryption Beheer switches: its kind
// ("machine" or "s3"), settings folder, the lock over its settings, the
// codec that writes to it and its last count.
type sealTarget struct {
	kind  string
	dir   string
	mu    *sync.Mutex
	cfg   *vaultlink.Config
	codec *vaultcodec.Storage
	count *sealCounter
}

// sealTarget: the store of this kind; "" is the machine's when there is
// one, else the bucket's.
func (s *server) sealTarget(kind string) *sealTarget {
	if v := s.vault; v != nil && v.storage != nil && (kind == "machine" || kind == "" && s.vaultInUse()) {
		return &sealTarget{kind: "machine", dir: v.dir, mu: &v.mu, cfg: &v.cfg, codec: v.storage, count: &s.sealCount}
	}
	if c := s.s3seal; c != nil && s.s3Target() != "" && (kind == "" || kind == "s3") {
		return &sealTarget{kind: "s3", dir: c.dir, mu: &c.mu, cfg: &c.cfg, codec: c.codec, count: &s.sealCountS3}
	}
	return nil
}

// sealReport is what Beheer shows: whether new objects are sealed and the
// last count of the objects in the store. Never a key or key id.
type sealReport struct {
	Store       string `json:"store"`
	On          bool   `json:"on"`
	Counted     bool   `json:"counted"`
	Running     bool   `json:"running"`
	Sealed      int    `json:"sealed"`
	Plain       int    `json:"plain"`
	Failed      int    `json:"failed"`
	At          int64  `json:"at,omitempty"`
	Unavailable bool   `json:"unavailable,omitempty"`
}

// sealCounter counts the objects of the store by their header: sealed or
// plain. One count at a time; a request during a count runs one more.
type sealCounter struct {
	mu             sync.Mutex
	running, again bool
	at, tried      time.Time
	// copies: the database's count of copies on the store when the last
	// count started; a different number makes the next look count again.
	copies, wantCopies    int64
	sealed, plain, failed int
	unavailable           bool
}

// sealReport is the store's state for Beheer. copies is the database's
// count of copies on the store: a store in use counts itself on the first
// look and again when that number changed since, so the count shown is
// never older than the copies Beheer reports; an unused store gets no
// requests.
func (s *server) sealReport(kind string, copies int64) *sealReport {
	t := s.sealTarget(kind)
	if t == nil || kind == "" && s.bothStores() && t.kind != "machine" {
		return nil
	}
	t.mu.Lock()
	on := t.cfg.ActiveKey != ""
	t.mu.Unlock()
	c := t.count
	c.mu.Lock()
	defer c.mu.Unlock()
	// After a failed count, a minute later.
	c.wantCopies = copies
	if copies > 0 && !c.running && (c.at.IsZero() && time.Since(c.tried) > time.Minute || !c.at.IsZero() && copies != c.copies) {
		s.startSealCount(t)
	}
	r := &sealReport{Store: t.kind, On: on, Running: c.running, Counted: !c.at.IsZero(), Sealed: c.sealed, Plain: c.plain, Failed: c.failed, Unavailable: c.unavailable}
	if !c.at.IsZero() {
		r.At = c.at.Unix()
	}
	return r
}

// startSealCount runs a count in the background; c.mu is held.
func (s *server) startSealCount(t *sealTarget) {
	c := t.count
	if c.running {
		c.again = true
		return
	}
	if s.jobs == nil {
		return
	}
	c.running, c.tried, c.copies = true, time.Now(), c.wantCopies
	ctx := s.jobs.ctx
	s.jobs.wg.Add(1)
	go func() {
		defer s.jobs.wg.Done()
		for {
			sealed, plain, failed, err := countSealed(ctx, t.codec)
			c.mu.Lock()
			if err == nil {
				c.sealed, c.plain, c.failed, c.at, c.unavailable = sealed, plain, failed, time.Now(), false
			} else {
				c.unavailable = true
			}
			if !c.again || ctx.Err() != nil {
				c.running = false
				c.mu.Unlock()
				return
			}
			c.again, c.copies = false, c.wantCopies
			c.mu.Unlock()
		}
	}()
}

// countSealed reads the header of every object in the store. An object
// that cannot be read now counts as failed, never as plain.
func countSealed(ctx context.Context, codec *vaultcodec.Storage) (sealed, plain, failed int, err error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Minute)
	defer cancel()
	keys, err := codec.List(ctx)
	if err != nil {
		return 0, 0, 0, err
	}
	for _, k := range keys {
		if ctx.Err() != nil {
			return 0, 0, 0, ctx.Err()
		}
		info, err := codec.Inspect(ctx, k)
		switch {
		case errors.Is(err, os.ErrNotExist):
		case err != nil:
			failed++
		case info.KeyID != "":
			sealed++
		default:
			plain++
		}
	}
	return sealed, plain, failed, nil
}

func (s *server) adminSealCount(w http.ResponseWriter, r *http.Request) {
	var q struct {
		Store string `json:"store"`
	}
	if r.ContentLength > 0 && !readJSON(w, r, &q) {
		return
	}
	t := s.sealTarget(q.Store)
	if t == nil {
		writeErr(w, 400, "target unavailable")
		return
	}
	t.count.mu.Lock()
	s.startSealCount(t)
	t.count.mu.Unlock()
	w.WriteHeader(202)
}

// adminSeal switches encryption of new objects for the store on or off.
// The machine's store needs the storage session of the page, as the other
// storage switches do.
func (s *server) adminSeal(w http.ResponseWriter, r *http.Request) {
	var q struct {
		On      bool   `json:"on"`
		Session string `json:"session"`
		Store   string `json:"store"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	t := s.sealTarget(q.Store)
	if t == nil {
		writeErr(w, 400, "target unavailable")
		return
	}
	if t.kind == "machine" && (q.Session == "" || q.Session != s.vault.session) {
		writeErr(w, 409, "storage session changed")
		return
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	if q.On != (t.cfg.ActiveKey != "") {
		if err := s.setSeal(r, t, q.On); err != nil {
			slog.Error("storage encryption switch failed", "store", t.kind, "err", err)
			serverErr(w, errors.New("storage encryption switch failed"))
			return
		}
	}
	writeJSON(w, 200, map[string]bool{"on": q.On})
}

// setSeal applies and keeps the switch; t.mu is held.
func (s *server) setSeal(r *http.Request, t *sealTarget, on bool) error {
	next := ""
	if on {
		id, err := vaultlink.EncryptionKey(t.dir)
		if err != nil {
			return err
		}
		next = id
	}
	prev := t.cfg.ActiveKey
	if err := t.codec.SetActiveKey(next); err != nil {
		return err
	}
	cfg := *t.cfg
	cfg.ActiveKey = next
	if err := vaultlink.WriteConfig(t.dir, cfg); err != nil {
		t.codec.SetActiveKey(prev)
		return err
	}
	*t.cfg = cfg
	detail := t.kind + " off"
	if on {
		detail = t.kind + " on"
	}
	if err := s.st.LogEncryption(r.Context(), s.actor(r), detail); err != nil {
		slog.Error("logging storage encryption switch", "err", err)
	}
	return nil
}

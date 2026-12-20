package vaultlink

import (
	"context"
	"crypto/rand"
	"errors"
	"io"
	"net/http"
	"os"
	"slices"
	"sync"
	"time"

	"github.com/stronk-dev/akkoord/internal/recstore"
	"github.com/stronk-dev/akkoord/internal/version"
)

type Status struct {
	Version   string `json:"version,omitempty"`
	ID        string `json:"id"`
	Connected bool   `json:"connected"`
	Healthy   bool   `json:"healthy"`
	Ready     bool   `json:"ready"`
	Seen      int64  `json:"seen"`
	Free      int64  `json:"free"`
	Used      int64  `json:"used"`
	Missing   int    `json:"missing"`
	Unknown   int    `json:"unknown"`
	// Capabilities the current worker boot advertised: objects,
	// catalogue or both.
	Caps []string `json:"caps,omitempty"`
	// The backups pool's capacity, when the machine holds backups.
	BackupFree int64 `json:"backup_free,omitempty"`
	BackupUsed int64 `json:"backup_used,omitempty"`
}
type request struct {
	ctx   context.Context
	boot  string
	cmd   frame
	reply chan frame
}

// Hub is the app's end of one machine's objects and catalogue lanes. It
// has no listener of its own: the machine listener authenticates the
// machine (mutual TLS, its duties) and hands the request here. The machine
// polls for commands; the app never dials a machine.
type Hub struct {
	target  string
	ctx     context.Context
	cancel  context.CancelFunc
	lane    map[string]chan *request
	mu      sync.Mutex
	boot    string
	epoch   uint64
	status  Status
	pending map[string]*request
	notify  chan struct{}
}

// NewHub serves one machine; target is the id it sends in X-Target.
func NewHub(target string) *Hub {
	ctx, cancel := context.WithCancel(context.Background())
	return &Hub{target: target, ctx: ctx, cancel: cancel, notify: make(chan struct{}, 1), status: Status{ID: target},
		lane: map[string]chan *request{bulk: make(chan *request), listen: make(chan *request), control: make(chan *request),
			catalog: make(chan *request), query: make(chan *request)}, pending: make(map[string]*request)}
}

// Close ends every pending and future call with ErrUnavailable.
func (h *Hub) Close() { h.cancel() }

// Epoch changes when the machine restarts or loses its healthy session.
// A pending decision may not outlive the session it inspected.
func (h *Hub) Epoch() uint64 {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.epoch
}

func (h *Hub) Status() Status {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.snapshot()
}
func (h *Hub) snapshot() Status {
	v := h.status
	v.Connected = h.ctx.Err() == nil && time.Now().Unix()-v.Seen < 16 && v.Seen > 0
	v.Healthy = v.Connected && v.Healthy
	v.Ready = v.Healthy && v.Ready
	return v
}

// Caller holds mu. Never hold the transfer lane for an entire verification
// timeout when a worker disappears without sending a final health report.
func (h *Hub) interruptPending() {
	for token, p := range h.pending {
		delete(h.pending, token)
		p.reply <- frame{Code: "unavailable"}
	}
}

// ServeHTTP answers one lane request of the authenticated machine. Paths
// are relative to the lane's mount point (protocol + status|poll|reply).
func (h *Hub) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if h.ctx.Err() != nil || r.Method != "POST" || r.Header.Get("Origin") != "" || r.Header.Get("X-Target") != h.target {
		w.WriteHeader(403)
		return
	}
	boot := r.Header.Get("X-Session")
	if !validKey.MatchString(boot) {
		w.WriteHeader(400)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/octet-stream")
	if r.URL.Path == protocol+"status" {
		f, err := decode(r.Body, 0)
		if err != nil || f.Free < 0 || f.Used < 0 || f.BFree < 0 || f.BUsed < 0 {
			w.WriteHeader(400)
			return
		}
		h.mu.Lock()
		healthy := f.Code == ""
		reset := h.boot != boot || !h.snapshot().Healthy || !healthy
		if reset {
			h.status.Ready = false
			h.boot = boot
			h.epoch++
			h.interruptPending()
		}
		h.status.Version = version.Reported(f.Version)
		h.status.Healthy = healthy
		h.status.Free, h.status.Used, h.status.Seen = f.Free, f.Used, time.Now().Unix()
		h.status.Caps = capabilities(f.Caps)
		h.status.BackupFree, h.status.BackupUsed = f.BFree, f.BUsed
		h.mu.Unlock()
		if reset && healthy {
			select {
			case h.notify <- struct{}{}:
			default:
			}
		}
		w.WriteHeader(204)
		return
	}
	h.mu.Lock()
	valid := h.boot == boot && h.snapshot().Healthy
	h.mu.Unlock()
	if !valid {
		w.WriteHeader(409)
		return
	}
	if r.URL.Path == protocol+"reply" {
		token := r.Header.Get("X-Request")
		h.mu.Lock()
		p := h.pending[token]
		h.mu.Unlock()
		if p == nil || p.boot != boot {
			w.WriteHeader(409)
			return
		}
		var limit int64
		switch p.cmd.Op {
		case "list":
			limit = maxList
		case "read":
			limit = p.cmd.Size
		}
		if catalogueOps[p.cmd.Op] != "" {
			limit = maxBody
		}
		f, err := decode(r.Body, limit)
		if err != nil || f.Token != token {
			w.WriteHeader(400)
			return
		}
		h.mu.Lock()
		if h.pending[token] != p || !h.snapshot().Healthy || p.ctx.Err() != nil {
			h.mu.Unlock()
			w.WriteHeader(409)
			return
		}
		delete(h.pending, token)
		p.reply <- f
		h.mu.Unlock()
		w.WriteHeader(204)
		return
	}
	lane := r.Header.Get("X-Lane")
	ch := h.lane[lane]
	if r.URL.Path != protocol+"poll" || ch == nil {
		w.WriteHeader(404)
		return
	}
	select {
	case <-h.ctx.Done():
		w.WriteHeader(503)
	case <-r.Context().Done():
		return
	case <-time.After(8 * time.Second):
		w.WriteHeader(204)
	case p := <-ch:
		h.mu.Lock()
		if p.boot != boot || boot != h.boot || !h.snapshot().Healthy || p.ctx.Err() != nil || p.cmd.Op == "delete" && p.cmd.Pool == "" && !h.status.Ready {
			h.mu.Unlock()
			p.reply <- frame{Code: "unavailable"}
			w.WriteHeader(409)
			return
		}
		h.pending[p.cmd.Token] = p
		h.mu.Unlock()
		_, _ = io.Copy(w, p.cmd.reader())
	}
}

func (h *Hub) call(ctx context.Context, lane string, f frame) (frame, error) {
	h.mu.Lock()
	ready := h.snapshot()
	boot := h.boot
	h.mu.Unlock()
	// Deleting a recording waits for a fresh inventory; backups are only
	// ever deleted by retention, from the app's own list.
	if !ready.Healthy || f.Op == "delete" && f.Pool == "" && !ready.Ready {
		return frame{}, recstore.ErrUnavailable
	}
	switch f.Pool {
	case "":
	case PoolBackups:
		if catalogueOps[f.Op] != "" {
			return frame{}, os.ErrInvalid
		}
		if !slices.Contains(ready.Caps, "backups") {
			return frame{}, ErrNoBackups
		}
	default:
		return frame{}, os.ErrInvalid
	}
	if want := catalogueOps[f.Op]; want != "" {
		if want != lane || f.Key != "" || len(f.Data) > maxBody {
			return frame{}, os.ErrInvalid
		}
		if !slices.Contains(ready.Caps, "catalogue") {
			return frame{}, ErrNoCatalogue
		}
	} else if f.Op != "list" && !validKey.MatchString(f.Key) {
		return frame{}, os.ErrInvalid
	}
	timeout := 25 * time.Second
	if f.Op == "commit" || f.Op == "begin" || f.Op == "list" {
		timeout = 30 * time.Minute
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	f.Token = rand.Text()
	p := &request{ctx: ctx, boot: boot, cmd: f, reply: make(chan frame, 1)}
	// Bound dispatch separately. A stopped worker may still have a recent heartbeat.
	select {
	case <-h.ctx.Done():
		return frame{}, recstore.ErrUnavailable
	case <-time.After(8 * time.Second):
		return frame{}, recstore.ErrUnavailable
	case <-ctx.Done():
		return frame{}, ctx.Err()
	case h.lane[lane] <- p:
	}
	defer func() { h.mu.Lock(); delete(h.pending, f.Token); h.mu.Unlock() }()
	select {
	case <-h.ctx.Done():
		return frame{}, recstore.ErrUnavailable
	case <-ctx.Done():
		return frame{}, ctx.Err()
	case out := <-p.reply:
		switch out.Code {
		case "":
			return out, nil
		case "missing":
			return frame{}, os.ErrNotExist
		case "conflict":
			return frame{}, ErrIntegrity
		case "stale":
			return frame{}, ErrStale
		case "refused":
			return frame{}, ErrRefused
		default:
			return frame{}, recstore.ErrUnavailable
		}
	}
}

var ErrIntegrity = errors.New("worker rejected object integrity")

// Catalogue outcomes. None of them is ever read as "no results".
var (
	ErrNoCatalogue = errors.New("storage worker offers no catalogue")
	ErrStale       = errors.New("storage worker catalogue revision differs")
	ErrRefused     = errors.New("storage worker refused the catalogue")
	ErrNoBackups   = errors.New("machine offers no backups pool")
)

var knownCaps = []string{"objects", "catalogue", "backups"}

// Keep only known capability names, once each, in a fixed order.
func capabilities(in []string) []string {
	var out []string
	for _, c := range knownCaps {
		if slices.Contains(in, c) {
			out = append(out, c)
		}
	}
	return out
}

// HasCatalogue reports whether the connected worker boot offers the
// catalogue service. A v1 worker never does.
func (h *Hub) HasCatalogue() bool {
	s := h.Status()
	return s.Healthy && slices.Contains(s.Caps, "catalogue")
}

// HasBackups reports whether the connected machine boot holds the
// backups pool.
func (h *Hub) HasBackups() bool {
	s := h.Status()
	return s.Healthy && slices.Contains(s.Caps, "backups")
}

// Catalogue sends one catalogue or query operation with a JSON body and
// returns the worker's JSON reply. The caller bounds the time.
func (h *Hub) Catalogue(ctx context.Context, op string, body []byte) ([]byte, error) {
	lane := catalogueOps[op]
	if lane == "" {
		return nil, os.ErrInvalid
	}
	out, err := h.call(ctx, lane, frame{Op: op, Data: body})
	if err != nil {
		return nil, err
	}
	return out.Data, nil
}

// Reconcile runs independently of playback. A new boot cannot inherit a
// previous inventory receipt. An unknown object is never a deletion request.
func (h *Hub) Reconcile(ctx context.Context, check func(context.Context, []string) (int, int, error)) {
	tick := time.NewTicker(5 * time.Second)
	defer tick.Stop()
	var next time.Time
	for {
		select {
		case <-ctx.Done():
			return
		case <-h.ctx.Done():
			return
		case <-h.notify:
		case <-tick.C:
			h.mu.Lock()
			if !h.snapshot().Healthy {
				h.status.Ready = false
				h.interruptPending()
			}
			h.mu.Unlock()
			if time.Now().Before(next) {
				continue
			}
		}
		h.mu.Lock()
		boot := h.boot
		h.status.Ready = false
		h.mu.Unlock()
		keys, err := h.inventory(ctx, true)
		if err != nil {
			next = time.Now().Add(10 * time.Second)
			continue
		}
		missing, unknown, err := check(ctx, keys)
		if err != nil {
			next = time.Now().Add(10 * time.Second)
			continue
		}
		h.mu.Lock()
		if h.boot == boot && h.snapshot().Healthy {
			h.status.Missing, h.status.Unknown = missing, unknown
			h.status.Ready = missing == 0
		}
		h.mu.Unlock()
		next = time.Now().Add(15 * time.Minute)
		if missing > 0 {
			next = time.Now().Add(time.Minute)
		}
	}
}

package stemload

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Each hour retains a decaying count of blocked and total observations.
// A two-week half-life, with no forecast for an hour unseen for four weeks,
// keeps the prediction sensitive to a changed rehearsal or streaming pattern.
type hour struct {
	At             int64
	Blocked, Total float64
}
type profile [168]hour

func slot(t time.Time) int { return ((int(t.Weekday())+6)%7)*24 + t.Hour() }

func (h *hour) record(t time.Time, blocked bool) {
	age := t.Unix() - h.At
	if age > 28*86400 || age < 0 {
		*h = hour{}
	}
	f := math.Exp2(-float64(max(0, age)) / (14 * 86400))
	h.At = t.Unix()
	h.Blocked *= f
	if blocked {
		h.Blocked++
	}
	h.Total = h.Total*f + 1
}

func (p *profile) week(t time.Time) (w [168]int8) {
	for i, h := range p {
		w[i] = -1
		if age := t.Unix() - h.At; age >= 0 && age <= 28*86400 && h.Total >= 2 && h.Blocked >= 0 && h.Blocked <= h.Total {
			w[i] = int8(math.Round(100 * h.Blocked / h.Total))
		}
	}
	return
}

type reading struct {
	ID, uuid                             string
	busy, encode, decode, free, sessions int
	known                                bool
}

// cpuBusyAt is the host CPU utilisation (percent) from which Partijen,
// derivations and software video wait. Always 50 on a real machine. A test
// host that runs other suites beside the one under test sets
// AKKOORD_TEST_CPU_BUSY (51-101; 101: never busy) on its machine process,
// because that load is not the machine's own band work.
var cpuBusyAt = testCPUBusy(os.Getenv("AKKOORD_TEST_CPU_BUSY"))

func testCPUBusy(v string) int {
	if n, err := strconv.Atoi(v); err == nil && n > 50 && n <= 101 {
		return n
	}
	return 50
}

// vetoes lists every reason that applies, most fundamental first: a busy
// CPU stays busy on a host that is also short of memory.
func (r reading) vetoes() []string {
	if !r.known {
		return []string{"unknown"}
	}
	var v []string
	if r.encode > 0 || r.decode > 0 {
		v = append(v, "video")
	}
	if r.free < 8192 {
		v = append(v, "memory")
	}
	if r.ID == "cpu" && r.busy >= cpuBusyAt || r.ID != "cpu" && r.busy >= 30 {
		v = append(v, "busy")
	}
	return v
}

// veto is the first of the vetoes, the one Reason names.
func (r reading) veto() string {
	if v := r.vetoes(); len(v) > 0 {
		return v[0]
	}
	return ""
}

type deviceState struct {
	r           reading
	last, until time.Time
	reason      string
	vetoes      []string
}

func (d *deviceState) observe(now time.Time, r reading, own bool) {
	prev := d.r
	reason := r.veto()
	if own && reason != "video" && reason != "unknown" {
		// While our own model runs, compute load and allocated memory include
		// ourselves. Only evaluate these with inference paused at a checkpoint.
		return
	}
	first := d.last.IsZero() || d.last.After(now) || !prev.known
	if first || reason != "" || r.busy >= prev.busy+10 {
		d.until = now.Add(time.Minute)
		if reason == "" {
			reason = "rising"
			if first {
				reason = "measuring"
			}
		}
	}
	if reason == "" && now.Before(d.until) {
		reason = "rising"
		if d.reason == "measuring" {
			reason = "measuring"
		}
	}
	d.r, d.last, d.reason, d.vetoes = r, now, reason, r.vetoes()
}

type Monitor struct {
	sampleMu          sync.Mutex
	mu                sync.Mutex
	path, mode        string
	indices           []string
	profiles          map[string]*profile // keyed by the physical GPU UUID, not its current ordinal
	devices           map[string]*deviceState
	active, activeKey string
	last              time.Time
	snapshot          []Device
}

// New uses a private, worker-owned directory. auto picks CPU only on
// CPU-only systems. Unavailable GPU telemetry must never mean "idle".
func New(path, devices string) (*Monitor, error) {
	m := &Monitor{path: path, mode: devices, profiles: map[string]*profile{}, devices: map[string]*deviceState{}}
	switch devices {
	case "auto":
		m.mode = "cuda"
		if _, err := exec.LookPath("nvidia-smi"); errors.Is(err, exec.ErrNotFound) {
			m.mode = "cpu"
		}
	case "cuda", "cpu":
	default:
		seen := map[string]bool{}
		for _, id := range strings.Split(devices, ",") {
			if !validIndex(id) || seen[id] || len(seen) >= 32 {
				return nil, errors.New("expected auto, cpu, cuda or a list of GPU indices")
			}
			seen[id] = true
			m.indices = append(m.indices, id)
		}
	}
	data, err := os.ReadFile(path)
	if err == nil {
		if err = json.Unmarshal(data, &m.profiles); err != nil || m.profiles == nil {
			return nil, errors.New("invalid usage profile")
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	return m, nil
}

func (m *Monitor) save() error {
	data, err := json.Marshal(m.profiles)
	if err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(m.path), ".profile-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, err = f.Write(data)
	if e := f.Close(); err == nil {
		err = e
	}
	if err != nil {
		return err
	}
	return os.Rename(f.Name(), m.path)
}

// Run samples independently of claims, including while idle or waiting.
// The lease goroutine also calls Allow at every segment boundary.
func (m *Monitor) Run(ctx context.Context) {
	ticker := time.NewTicker(30 * time.Second)
	defer ticker.Stop()
	for {
		m.sampleMu.Lock()
		m.sample(ctx, false)
		m.sampleMu.Unlock()
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func (m *Monitor) sample(ctx context.Context, checkpoint bool) {
	samples := m.probe(ctx)
	if ctx.Err() != nil {
		return
	}
	m.mu.Lock()
	m.update(time.Now(), samples, checkpoint)
	m.mu.Unlock()
	if !checkpoint {
		if err := m.save(); err != nil {
			slog.Warn("cannot persist device usage profile")
		}
	}
}

func (m *Monitor) update(now time.Time, samples []reading, checkpoint bool) {
	var snapshot []Device
	for _, r := range samples {
		p := m.profiles[r.uuid]
		if p == nil {
			p = &profile{}
			m.profiles[r.uuid] = p
		}
		d := m.devices[r.ID]
		if d == nil || d.r.uuid != r.uuid {
			d = &deviceState{}
			m.devices[r.ID] = d
		}
		own := m.active == r.ID && !checkpoint
		d.observe(now, r, own)
		// Periodic samples have equal weight. Exclude our own inference.
		if !checkpoint && r.known && (!own || r.encode+r.decode > 0) && (r.ID != "cpu" || m.active == "") {
			p[slot(now)].record(now, r.veto() != "")
		}
		v := Device{ID: r.ID, Busy: r.busy, Encode: r.encode, Decode: r.decode, Free: r.free, Week: p.week(now), Reason: d.reason, Vetoes: d.vetoes}
		if r.ID == "cpu" && m.mode != "cpu" {
			v.Reason = "disabled"
		}
		if own && r.encode+r.decode == 0 && r.known {
			v.Reason, v.Vetoes = "", nil
		}
		snapshot = append(snapshot, v)
	}
	m.snapshot, m.last = snapshot, now
}

func (m *Monitor) Active(device string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.active, m.activeKey = device, ""
	if d := m.devices[device]; d != nil {
		m.activeKey = d.r.uuid
	}
}

func (m *Monitor) UUID(device string) string {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.active == device {
		return m.activeKey
	}
	if d := m.devices[device]; d != nil {
		return d.r.uuid
	}
	return ""
}

func (m *Monitor) Status() Status {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.status(time.Now())
}

func (m *Monitor) status(now time.Time) Status {
	s := Status{Slot: slot(now), Devices: append([]Device(nil), m.snapshot...)}
	best := math.MaxInt
	for i := range s.Devices {
		d := &s.Devices[i]
		if now.Sub(m.last) > 50*time.Second {
			d.Reason, d.Vetoes = "unknown", []string{"unknown"}
		}
		if m.active != "" {
			if d.ID == m.active {
				s.Active = true
				s.Device = d.ID
			}
			continue
		}
		if d.Reason != "" {
			continue
		}
		cost := score(*d, s.Slot)
		short := cost >= 40
		if short {
			d.Reason = "short"
		}
		// Prefer known quiet hours, breaking ties on the current load.
		rank := cost*101 + d.Busy
		if rank < best {
			best = rank
			s.Device = d.ID
			s.Short = short
		}
	}
	return s
}

func score(d Device, h int) int {
	// A new installation may take long work after the warm-up. The live
	// veto is still checked at each checkpoint, even in a quiet hour.
	current := int(d.Week[h])
	if current < 0 {
		current = 20
	}
	return current
}

func (m *Monitor) Allow(ctx context.Context, device string, long bool) bool {
	if device == "" {
		return false
	}
	if device != "cpu" {
		// The separator releases its sessions before requesting continuation.
		// Wait out the previous nvidia-smi utilisation interval (up to 1s).
		select {
		case <-ctx.Done():
			return false
		case <-time.After(1100 * time.Millisecond):
		}
	}
	m.sampleMu.Lock()
	defer m.sampleMu.Unlock()
	m.sample(ctx, true)
	m.mu.Lock()
	defer m.mu.Unlock()
	return ctx.Err() == nil && m.allow(time.Now(), device, long)
}

func (m *Monitor) allow(now time.Time, device string, long bool) bool {
	if m.active != "" && (m.active != device || m.devices[device] == nil || m.devices[device].r.uuid != m.activeKey) {
		return false
	}
	for _, d := range m.snapshot {
		if d.ID == device {
			return d.Reason == "" && (!long || score(d, slot(now)) < 40)
		}
	}
	return false
}

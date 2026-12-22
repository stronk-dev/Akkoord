package stemload

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

func monitor(t *testing.T, mode string) *Monitor {
	t.Helper()
	m, err := New(filepath.Join(t.TempDir(), "profile.json"), mode)
	if err != nil {
		t.Fatal(err)
	}
	return m
}

func TestSelection(t *testing.T) {
	m := monitor(t, "cuda")
	t0 := time.Date(2026, 12, 14, 9, 0, 0, 0, time.UTC)
	if slot(t0) != 9 || slot(t0.Add(-10*time.Hour)) != 167 {
		t.Fatal("Monday-based hours")
	}
	a := reading{ID: "cuda:0", uuid: "physical A", busy: 1, known: true, free: 16000}
	b := reading{ID: "cuda:1", uuid: "physical B", busy: 5, known: true, free: 13000}
	cpu := reading{ID: "cpu", uuid: "cpu", known: true, free: 16000}
	sample := func(dt time.Duration) Status {
		now := t0.Add(dt)
		m.update(now, []reading{a, b, cpu}, false)
		s := m.status(now)
		if !s.Valid() {
			t.Fatal("invalid snapshot")
		}
		return s
	}
	if sample(0).Device != "" {
		t.Fatal("waiting for baseline")
	}
	sample(30 * time.Second)
	if sample(time.Minute).Device != a.ID {
		t.Fatal("prefer lower current load")
	}
	a.busy = 13
	if s := sample(90 * time.Second); s.Device != b.ID || s.Devices[0].Reason != "rising" {
		t.Fatal("rising load")
	}
	a.busy = 1
	b.encode = 2
	if s := sample(2 * time.Minute); s.Device != "" || s.Devices[1].Reason != "video" {
		t.Fatal("cooldown and active encoder")
	}
	a.free = 4096
	b.decode = 1
	if s := sample(3 * time.Minute); s.Device != "" || s.Devices[0].Reason != "memory" {
		t.Fatal("low memory")
	}
	a.free = 16000
	b.decode, b.encode = 0, 0
	a.busy = 30
	if s := sample(4 * time.Minute); s.Device != b.ID || s.Devices[0].Reason != "busy" {
		t.Fatal("compute contention")
	}
	a.busy = 1
	for i := range 7 {
		m.profiles[a.uuid][9].record(t0.Add(4*time.Minute), true)
		if i < 5 {
			m.profiles[b.uuid][9].record(t0.Add(4*time.Minute), true)
		}
	}
	if s := sample(5 * time.Minute); s.Device != b.ID || !s.Short {
		t.Fatalf("predicted busy hour for both cards: %+v", s)
	}
	if m.allow(t0.Add(5*time.Minute), b.ID, true) || !m.allow(t0.Add(5*time.Minute), b.ID, false) {
		t.Fatal("long work veto")
	}
	if s := m.status(t0.Add(6 * time.Minute)); s.Device != "" {
		t.Fatal("stale telemetry")
	}
}

func TestExcludesOwnWorkAndChecksBeforeResume(t *testing.T) {
	m := monitor(t, "cuda")
	now := time.Now().Truncate(time.Hour)
	a := reading{ID: "cuda:2", uuid: "A", busy: 1, known: true, free: 15000}
	m.update(now, []reading{a}, false)
	m.update(now.Add(time.Minute), []reading{a}, false)
	m.Active(a.ID)
	before := *m.profiles["A"]
	a.busy, a.free = 99, 3500
	m.update(now.Add(2*time.Minute), []reading{a}, false)
	if s := m.status(now.Add(2 * time.Minute)); !s.Active || s.Device != a.ID || s.Devices[0].Reason != "" || *m.profiles["A"] != before {
		t.Fatal("worker penalised itself")
	}
	a.busy, a.free = 1, 15000
	m.update(now.Add(3*time.Minute), []reading{a}, true)
	if !m.allow(now.Add(3*time.Minute), a.ID, true) {
		t.Fatal("should resume")
	}
	a.decode = 5
	m.update(now.Add(4*time.Minute), []reading{a}, false)
	a.decode = 0
	m.update(now.Add(4*time.Minute+time.Second), []reading{a}, true)
	if m.allow(now.Add(4*time.Minute+time.Second), a.ID, false) {
		t.Fatal("video spike veto")
	}
	a.uuid = "B"
	m.update(now.Add(5*time.Minute), []reading{a}, true)
	m.update(now.Add(6*time.Minute), []reading{a}, true)
	if m.UUID(a.ID) != "A" || m.allow(now.Add(6*time.Minute), a.ID, false) {
		t.Fatal("card changed")
	}
	m.Active("")
	if m.UUID(a.ID) != "B" {
		t.Fatal("new mapping")
	}
}

func TestCPUPersistence(t *testing.T) {
	m := monitor(t, "cpu")
	now := time.Now().Truncate(time.Hour)
	cpu := reading{ID: "cpu", uuid: "cpu", known: true, free: 12000, busy: 70}
	for i := range 5 {
		m.update(now.Add(time.Duration(i)*30*time.Second), []reading{cpu}, false)
	}
	if s := m.status(now.Add(2 * time.Minute)); s.Device != "" || s.Devices[0].Reason != "busy" {
		t.Fatal("CPU contention")
	}
	if err := m.save(); err != nil {
		t.Fatal(err)
	}
	st, err := os.Stat(m.path)
	if err != nil || st.Mode().Perm()&0077 != 0 {
		t.Fatal("private profile file")
	}
	recovered, err := New(m.path, "cpu")
	if err != nil {
		t.Fatal(err)
	}
	cpu.busy = 1
	next := now.AddDate(0, 0, 7)
	recovered.update(next, []reading{cpu}, false)
	recovered.update(next.Add(time.Minute), []reading{cpu}, false)
	s := recovered.status(next.Add(time.Minute))
	if !s.Short || s.Device != "cpu" {
		t.Fatal("previous week missing")
	}
	for i := range 12 {
		recovered.update(next.Add(time.Duration(i+2)*time.Minute), []reading{cpu}, false)
	}
	if recovered.status(next.Add(13 * time.Minute)).Short {
		t.Fatal("prediction did not adapt")
	}
	if v := recovered.profiles["cpu"].week(next.AddDate(0, 0, 29))[slot(next)]; v != -1 {
		t.Fatal("stale forecast")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if m.Allow(ctx, "cpu", false) {
		t.Fatal("cancelled worker")
	}
}
func TestProbeAndStatus(t *testing.T) {
	const id = "GPU-12345678-abcd-1234-abcd-000000000001"
	csv := "0, " + id + ", 1, 0, N/A, 12000\n2, " + strings.Replace(id, "0001", "0002", 1) + ", 13, 0, 0, 10000\n"
	got := gpuReadings(csv, []string{"2", "0", "4"})
	if len(got) != 3 || !got[0].known || got[0].ID != "cuda:2" || got[0].busy != 13 || got[1].known || got[2].known {
		t.Fatal(got)
	}
	m := monitor(t, "2,0,4")
	m.update(time.Now(), got, false)
	s := m.Status()
	out, err := json.Marshal(s)
	if !s.Valid() || err != nil || strings.Contains(string(out), "GPU-") {
		t.Fatal("UUID leaked")
	}
	for _, bad := range []string{"-1", "1,1", "0,", "cuda:1", "cpu,0"} {
		if _, err := New(m.path, bad); err == nil {
			t.Fatal("accepted " + bad)
		}
	}
	for _, bad := range []Status{{Device: "secret"}, {Progress: 1.2}, {Devices: []Device{{ID: "cuda:4", Reason: "private"}}}, {Devices: []Device{{ID: "cpu", Week: [168]int8{101}}}}, {Devices: []Device{{ID: "cpu"}, {ID: "cpu"}}}} {
		if bad.Valid() {
			t.Fatal("accepted invalid status")
		}
	}
}


// Every veto that applies is reported: a busy CPU on a host with little free
// memory still counts as busy, also where the CPU is not a Partijen device.
func TestEveryVetoCounts(t *testing.T) {
	for _, mode := range []string{"cpu", "cuda"} {
		m, err := New(filepath.Join(t.TempDir(), "profile.json"), mode)
		if err != nil {
			t.Fatal(err)
		}
		now := time.Now()
		m.update(now, []reading{{ID: "cpu", uuid: "cpu", busy: 90, free: 4096, known: true}}, false)
		s := m.status(now)
		d := s.Devices[0]
		if !slices.Equal(d.Vetoes, []string{"memory", "busy"}) || !s.Valid() {
			t.Fatalf("%s: vetoes %v reason %q valid %v", mode, d.Vetoes, d.Reason, s.Valid())
		}
		m.update(now.Add(time.Second), []reading{{ID: "cpu", uuid: "cpu", busy: 10, free: 16384, known: true}}, false)
		if d := m.status(now.Add(time.Second)).Devices[0]; len(d.Vetoes) != 0 {
			t.Fatalf("%s: a quiet host has no veto: %v", mode, d.Vetoes)
		}
	}
}

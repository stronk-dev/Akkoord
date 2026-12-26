package server

import (
	"bytes"
	"context"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
	"github.com/stronk-dev/akkoord/internal/machine"
	"github.com/stronk-dev/akkoord/internal/version"
)

// recoveryMachine keeps only the worker's own state across stops. Both
// machines dial the real private listener. The disk runs its actual store.
// The test drives the processing protocol to interrupt a precise attempt.
type recoveryMachine struct {
	dir, duty, id string
	stop          func()
	mu            sync.Mutex
	current       machine.Assignment
}

func (m *recoveryMachine) assignment() machine.Assignment {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.current
}

func (m *recoveryMachine) start(r *machineRig, name string) {
	t := r.t
	t.Helper()
	code := ""
	if m.id == "" {
		code = r.code(name)
	}
	logs := &syncBuf{}
	stop, enrolled := r.startWith(code, m.dir, func(c *machine.Config) {
		c.Log = slog.New(slog.NewTextHandler(logs, nil))
		var lanes *machine.Lanes
		if m.duty == "class:recordings" {
			c.Processing = &machine.Processing{}
			lanes = &machine.Lanes{Store: machine.StoreConfig{Root: c.Store, BudgetMiB: 32}}
		} else {
			c.Store = ""
			c.Processing = &machine.Processing{Kinds: []string{"peaks"}, Checks: []machine.Check{{Name: "ffmpeg", OK: true}}}
		}
		c.Lanes = func(ctx context.Context, a machine.Assignment) {
			m.mu.Lock()
			m.current = a
			m.mu.Unlock()
			if lanes != nil {
				lanes.Run(ctx, a)
			} else {
				<-ctx.Done()
			}
			m.mu.Lock()
			m.current = machine.Assignment{}
			m.mu.Unlock()
		}
	})
	m.stop = stop
	if m.id == "" {
		select {
		case m.id = <-enrolled:
		case <-time.After(10 * time.Second):
			t.Fatal("machine did not enroll")
		}
		r.until(name+" connected", func() bool {
			return r.link.connected()[m.id] && strings.Contains(string(r.machine(m.id).Offers), strings.Split(m.duty, ":")[1])
		})
		r.duty(m.id, m.duty, true, 200)
	} else if r.link == nil {
		// Workers first: ensure an actual failed dial before starting the app.
		r.until(name+" waiting", func() bool { return strings.Contains(logs.String(), "machine link down") })
	}
}

// TestThreeRoleRecovery reopens the current app state on both passes.
// This verifies a handback with compatible code, not a backup or downgrade.
func TestThreeRoleRecovery(t *testing.T) {
	ctx := t.Context()
	t.Setenv("AKKOORD_S3_ENDPOINT", "")
	ff := filepath.Join(fakeTools(t), "ffmpeg")
	local, storage, path := t.TempDir(), t.TempDir(), filepath.Join(t.TempDir(), "app.db")
	r := &machineRig{t: t, now: time.Now, logs: &syncBuf{}}
	webAddr := "127.0.0.1:0"
	privateAddr := netip.MustParseAddrPort("127.0.0.1:0")
	var stopApp func()
	boot := func() {
		t.Helper()
		if r.link != nil {
			t.Fatal("second writable app")
		}
		conn, err := dbtest.Open(ctx, path)
		if err != nil {
			t.Fatal(err)
		}
		h := New(conn, WithRecordings(local, 8<<20), WithStorageWorker(storage), WithFFmpeg(ff, ""), WithMachines([]netip.AddrPort{privateAddr})).(Handler)
		ln, err := net.Listen("tcp4", webAddr)
		if err != nil {
			h.Close()
			conn.Close()
			t.Fatal(err)
		}
		ts := &httptest.Server{Listener: ln, Config: &http.Server{Handler: h}}
		ts.Start()
		r.ts, r.link, r.st, r.h = ts, h.jobs.s.machines, h.jobs.s.st, h
		stopApp = sync.OnceFunc(func() {
			ts.Close()
			h.Close()
			conn.Close()
			r.link = nil
		})
		t.Cleanup(stopApp)
		if len(r.link.addrs) != 1 {
			t.Fatal("private listener unavailable")
		}
		privateAddr, webAddr = r.link.addrs[0], ln.Addr().String()
	}
	boot()
	ws, err := r.st.CreateWorkspace(ctx, "Quartet")
	if err != nil {
		t.Fatal(err)
	}
	r.ad = joined(t, r.ts, r.st, ws, "Dana")
	makeAdmin(t, r.st, r.ad)
	owner := joined(t, r.ts, r.st, ws, "Jules")
	peer := joined(t, r.ts, r.st, ws, "Rin")
	disk := &recoveryMachine{dir: t.TempDir(), duty: "class:recordings"}
	cpu := &recoveryMachine{dir: t.TempDir(), duty: "job:peaks"}
	disk.start(r, "Disk")
	cpu.start(r, "Compute")
	worker := fakeWorker{t, r, cpu.id, cpu.assignment}
	ready := func() {
		t.Helper()
		r.until("same duty holders", func() bool {
			return r.link.connected()[cpu.id] && cpu.assignment().Has(cpu.duty) && disk.assignment().Has(disk.duty)
		})
		// A poll from the previous boot can receive and decline the first
		// inventory request. Reconcile retries after ten seconds on a 5s tick.
		start := time.Now()
		v := r.link.s.vaultReport()
		for v != nil && !v.Ready && time.Since(start) < 35*time.Second {
			time.Sleep(100 * time.Millisecond)
			v = r.link.s.vaultReport()
		}
		if v == nil {
			t.Fatal("missing vault report")
		}
		if !v.Connected || !v.Healthy || !v.Ready || v.Machine != disk.id {
			t.Fatalf("inventory connected=%t healthy=%t ready=%t same disk=%t missing=%d unknown=%d", v.Connected, v.Healthy, v.Ready, v.Machine == disk.id, v.Missing, v.Unknown)
		}
		if v.Missing != 0 || v.Unknown != 0 || v.RemoteOnly || !v.Encrypted {
			t.Fatal("unexpected inventory or protection")
		}
		worker.status(`,"caps":{"jobs":"` + version.JobsProtocol + `","kinds":["peaks"],"slots":{"audio":1}}`)
		want(t, mustCode(laneCall(t, cpu.assignment(), "POST", "/m/v1/objects"+version.StorageProtocol+"status", nil, nil)), 403)
	}
	ready()
	want(t, r.ad.do("PUT", "/api/admin/storage", map[string]any{"band": ws, "policy": "local+s3", "session": r.link.s.vault.session}, nil), 200)
	claim := func(data []byte) (string, int64, string) {
		t.Helper()
		url, id := partUpload(t, owner, data)
		r.until("waveform queued", func() bool {
			var n int
			return r.st.DB.QueryRow("SELECT count(*) FROM jobs WHERE recording_id=? AND kind='peaks' AND state='queued'", id).Scan(&n) == nil && n == 1
		})
		d := fakeWorker{t, r, disk.id, disk.assignment}
		_, code := d.claim("peaks")
		want(t, code, 204)
		job, code := worker.claim("peaks")
		if code != 200 || job.Kind != "peaks" || job.Lease == "" {
			t.Fatalf("waveform claim %d", code)
		}
		want(t, mustCode(d.do("GET", "/source", job.Lease, nil, nil)), 409)
		want(t, mustCode(d.do("PUT", "/output/peaks.256", job.Lease, []byte{1, 2}, nil)), 409)
		code, b := worker.do("GET", "/source", job.Lease, nil, nil)
		if code != 200 || !bytes.Equal(b, data) {
			t.Fatalf("private source %d", code)
		}
		return url, id, job.Lease
	}
	checkAudio := func(url string, data []byte) {
		t.Helper()
		code, b, _ := owner.raw("GET", url+"/audio?v=o", nil, map[string]string{"Range": "bytes=40-55"})
		if code != 206 || !bytes.Equal(b, data[40:56]) {
			t.Fatalf("original range %d", code)
		}
		want(t, peer.do("GET", url+"/audio?v=o", nil, nil), 404)
	}
	checkCopy := func(url string, id int64, data, pair []byte) {
		t.Helper()
		checkAudio(url, data)
		const peaks = "/peaks?spp=256&start=0&count=1"
		want(t, peer.do("GET", url+peaks, nil, nil), 404)
		code, b, _ := owner.raw("GET", url+peaks, nil, nil)
		if code != 200 || !bytes.Equal(b, pair) {
			t.Fatalf("installed waveform %d, %x", code, b)
		}
		r.until("both original copies", func() bool {
			p, err := r.st.Placement(ctx, id)
			return err == nil && p.Remote && p.Local
		})
		p, err := r.st.Placement(ctx, id)
		if err != nil {
			t.Fatal(err)
		}
		rd, err := r.link.s.vault.storage.GetUncached(ctx, p.Key)
		if err != nil {
			t.Fatal(err)
		}
		b, err = io.ReadAll(rd)
		rd.Close()
		if err != nil || !bytes.Equal(b, data) {
			t.Fatal("disk read-back differs")
		}
	}

	const samples = 32768
	meta := map[string]any{"samples": samples}
	outputs := peaksFor(samples)
	remotePair := []byte{0xf0, 0x10}
	first := partFixture()
	url, id, lease := claim(first)
	want(t, worker.complete(lease, outputs, meta, true), 422)
	if rec, err := r.st.Recording(ctx, ws, id); err != nil || rec.PeakRate != 0 {
		t.Fatal("corrupt waveform published")
	}
	want(t, worker.complete(lease, outputs, meta, false), 204)
	checkCopy(url, id, first, remotePair)
	t.Log("separate roles, wrong certificate for duty rejected, private input and validated output")

	disk.stop()
	// Exercise the real unavailable state. A stopped service still has a
	// valid heartbeat for 16s. Check both sides of that deadline.
	checkAudio(url, first)
	deadline := time.Now().Add(20 * time.Second)
	for r.link.s.vaultReport().Connected && time.Now().Before(deadline) {
		time.Sleep(100 * time.Millisecond)
	}
	if v := r.link.s.vaultReport(); v.Connected || v.Ready || v.Healthy {
		t.Fatal("stale disk still available")
	}
	checkAudio(url, first)
	disk.start(r, "Disk")
	ready()
	checkCopy(url, id, first, remotePair)
	t.Log("disk alone interrupted, original available locally, uncached disk copy matches")

	// Only the app changes. Preserve both registered workers and both addresses.
	stopApp()
	boot()
	ready()
	checkCopy(url, id, first, remotePair)
	want(t, mustCode(worker.do("GET", "/source", lease, nil, nil)), 409)
	t.Log("app alone restarted with existing identities and original addresses")

	second := partFixture()
	second[50] ^= 1
	url2, id2, expired := claim(second)
	want(t, mustCode(worker.do("PUT", "/output/peaks.256", expired, outputs[0].data, nil)), 204)
	res, err := r.st.DB.Exec("UPDATE jobs SET lease_until=1 WHERE recording_id=? AND kind='peaks' AND state='leased' AND runner_id=?", id2, cpu.id)
	if err != nil {
		t.Fatal(err)
	}
	if n, _ := res.RowsAffected(); n != 1 {
		t.Fatal("missing active attempt")
	}
	want(t, worker.complete(expired, outputs, meta, false), 409)
	cpu.stop()
	worker.stale(r.link.s) // age only the missing worker's last report
	r.link.s.jobs.signal()
	r.until("automatic local retry", func() bool {
		var n int
		return r.st.DB.QueryRow("SELECT count(*) FROM jobs WHERE recording_id=? AND kind='peaks' AND state='done' AND runner_id='local' AND attempt>1", id2).Scan(&n) == nil && n == 1
	})
	localPair := []byte{0, 0} // fake ffmpeg produces silence
	checkCopy(url2, id2, second, localPair)
	cpu.start(r, "Compute")
	ready()
	want(t, worker.complete(expired, outputs, meta, false), 409)
	checkCopy(url2, id2, second, localPair)
	t.Log("expired result fenced before and after processing restart, app completed retry")

	for _, workersFirst := range []bool{true, false} {
		cpu.stop()
		disk.stop()
		stopApp()
		if !workersFirst {
			boot()
		}
		cpu.start(r, "Compute")
		disk.start(r, "Disk")
		if workersFirst {
			boot()
		}
		ready()
		checkCopy(url, id, first, remotePair)
		checkCopy(url2, id2, second, localPair)
		t.Logf("compatible handback retained both generations, workers first = %t", workersFirst)
	}
}

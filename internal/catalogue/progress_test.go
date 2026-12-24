package catalogue

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/netcheck"
)

// Two synthetic chord sets pinned to fixed hosts, served by a stub.
func chordFixtures(t *testing.T) (csvData, zipData []byte, pins map[string]Source) {
	t.Helper()
	csvData = []byte("id,chords,spotify_song_id\n1,C G Am F," + track + "\n")
	var buf bytes.Buffer
	z := zip.NewWriter(&buf)
	w, err := z.Create("project/partitions/isophonics/choco/jams/row_1.jams")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = io.WriteString(w, `{"file_metadata":{"title":"Licht","artist":"Band"},"annotations":[{"namespace":"chord","data":[{"value":"C"},{"value":"G:7"}]}]}`); err != nil {
		t.Fatal(err)
	}
	if err = z.Close(); err != nil {
		t.Fatal(err)
	}
	zipData = buf.Bytes()
	pins = map[string]Source{
		"chordonomicon": {ID: "chordonomicon", URL: "https://huggingface.co/fixture.csv", Digest: fmt.Sprintf("%x", sha256.Sum256(csvData)), Size: int64(len(csvData))},
		"choco":         {ID: "choco", URL: "https://zenodo.org/fixture.zip", Digest: fmt.Sprintf("%x", sha256.Sum256(zipData)), Size: int64(len(zipData))},
	}
	return
}

type liveConfig struct {
	mu sync.Mutex
	c  Config
}

func (l *liveConfig) get(context.Context) (Config, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.c, nil
}
func (l *liveConfig) set(f func(*Config)) { l.mu.Lock(); f(&l.c); l.mu.Unlock() }

// Datasets are independent jobs: both chord sets download at the same time,
// and switching one off stops only that one.
func TestCatalogueConcurrentJobs(t *testing.T) {
	ctx := t.Context()
	csvData, zipData, pins := chordFixtures(t)
	cfg := &liveConfig{c: Config{Chordonomicon: true, ChoCo: true, Scope: "links", Cadence: "monthly"}}
	arrived := make(chan string, 2)
	release := make(chan struct{})
	h := &http.Client{Transport: transport(func(r *http.Request) (*http.Response, error) {
		var b []byte
		switch r.URL.Host {
		case "huggingface.co":
			b = csvData
		case "zenodo.org":
			b = zipData
		default:
			t.Errorf("unexpected host %s", r.URL)
		}
		arrived <- r.URL.Host
		select {
		case <-release:
		case <-r.Context().Done():
			return nil, r.Context().Err()
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(b)), ContentLength: int64(len(b)), Request: r}, nil
	})}
	m := Manager{Dir: t.TempDir(), HTTP: h, Pinned: pins, Tick: 5 * time.Millisecond, Config: cfg.get,
		Free: func(string) (uint64, bool) { return 45 << 30, true }}
	done := make(chan error, 1)
	go func() { done <- m.Refresh(ctx, true) }()
	for range 2 {
		select {
		case <-arrived:
		case <-time.After(5 * time.Second):
			t.Fatal("the datasets did not build concurrently")
		}
	}
	for _, d := range m.Status(ctx)[1:] {
		if !d.Running || d.Progress == nil || d.Progress.Phase != "verify" || d.Progress.Steps != 5 || d.Progress.Started == 0 {
			t.Fatalf("running dataset without progress: %+v %+v", d, d.Progress)
		}
	}
	// Switching ChoCo off stops ChoCo, not Chordonomicon.
	cfg.set(func(c *Config) { c.ChoCo = false })
	time.Sleep(50 * time.Millisecond)
	close(release)
	err := <-done
	st := m.Status(ctx)
	if st[1].Rows != 1 || st[1].Running || st[1].Error != "" || st[1].Progress != nil {
		t.Fatalf("chordonomicon: %+v", st[1])
	}
	if st[2].Rows != 0 || st[2].Cause != causePolicy || !strings.Contains(st[2].Error, "instellingen") || err == nil {
		t.Fatalf("choco: %+v (%v)", st[2], err)
	}
	// The same dataset never builds twice at once, across processes too.
	unlock, err := m.lock(ctx, "chordonomicon")
	if err != nil {
		t.Fatal(err)
	}
	defer unlock()
	if err := m.Refresh(ctx, true); !errors.Is(err, errBusy) {
		t.Fatal("overlapping build of one dataset", err)
	}
}

// Concurrent builds are admitted against the sum of their disk needs.
func TestCatalogueAdmissionSumsNeeds(t *testing.T) {
	m := Manager{Dir: t.TempDir(), Free: func(string) (uint64, bool) { return 3 << 30, true }}
	release, err := m.admit("chordonomicon", 2<<30)
	if err != nil {
		t.Fatal(err)
	}
	var se *spaceError
	if _, err := m.admit("choco", 2<<30); !errors.As(err, &se) || se.others != 2<<30 {
		t.Fatal("second build admitted beyond the free disk", err)
	}
	if _, _, text := explain(se, "", 0); !strings.Contains(text, "andere catalogusdownloads") {
		t.Fatal(text)
	}
	release()
	if r, err := m.admit("choco", 2<<30); err != nil {
		t.Fatal(err)
	} else {
		r()
	}
}

type clock struct{ at atomic.Int64 }

func (c *clock) now() time.Time               { return time.Unix(c.at.Load(), 0) }
func (c *clock) add(d time.Duration)          { c.at.Add(int64(d / time.Second)) }
func newClock() *clock                        { c := &clock{}; c.at.Store(1_800_000_000); return c }
func (c *clock) since(t0 int64) time.Duration { return time.Duration(c.at.Load()-t0) * time.Second }

// trickle serves body one byte per read, advancing the fake clock by step
// before each byte. After stop bytes it blocks until the request ends.
type trickle struct {
	ctx  context.Context
	body []byte
	clk  *clock
	step time.Duration
	stop int
	wait time.Duration
	sent int
}

func (r *trickle) Read(b []byte) (int, error) {
	if r.sent == len(r.body) {
		return 0, io.EOF
	}
	if r.sent == r.stop {
		<-r.ctx.Done()
		return 0, r.ctx.Err()
	}
	r.clk.add(r.step)
	time.Sleep(r.wait)
	b[0] = r.body[r.sent]
	r.sent++
	return 1, nil
}

// No wall-clock limit: a build that keeps moving runs for as long as it
// takes (here more than 12 fake hours); one that stops moving is stopped
// after the stall period, with its progress and a cause in words.
func TestCatalogueStallNotTime(t *testing.T) {
	ctx := t.Context()
	csvData, _, pins := chordFixtures(t)
	for _, stalls := range []bool{false, true} {
		clk := newClock()
		start := clk.at.Load()
		cfg := &liveConfig{c: Config{Chordonomicon: true, Scope: "links", Cadence: "monthly"}}
		h := &http.Client{Transport: transport(func(r *http.Request) (*http.Response, error) {
			body := &trickle{ctx: r.Context(), body: csvData, clk: clk, step: 14 * time.Minute, stop: -1, wait: 3 * time.Millisecond}
			if stalls {
				body.step, body.stop = time.Minute, 10
			}
			return &http.Response{StatusCode: 200, Body: io.NopCloser(body), ContentLength: int64(len(csvData)), Request: r}, nil
		})}
		m := Manager{Dir: t.TempDir(), HTTP: h, Pinned: pins, Config: cfg.get, Now: clk.now, Tick: time.Millisecond,
			Free: func(string) (uint64, bool) { return 45 << 30, true }}
		done := make(chan error, 1)
		go func() { done <- m.Refresh(ctx, true) }()
		if stalls {
			// Wait until the transfer is stuck, check the live progress, then
			// let fake time pass without bytes.
			var d Dataset
			for i := 0; ; i++ {
				d = m.Status(ctx)[1]
				if d.Progress != nil && d.Progress.Phase == "download" && d.Progress.Done == 10 {
					break
				}
				if i > 2000 {
					t.Fatalf("no live progress: %+v", d.Progress)
				}
				time.Sleep(time.Millisecond)
			}
			p := d.Progress
			if !d.Running || p.Step != 3 || p.Total != int64(len(csvData)) || p.Started != start || p.PhaseStarted == 0 || p.Moved == 0 {
				t.Fatalf("progress fields: %+v", p)
			}
		}
		var err error
	wait:
		for {
			select {
			case err = <-done:
				break wait
			case <-time.After(2 * time.Millisecond):
				if stalls {
					clk.add(time.Minute)
				}
			}
			if clk.since(start) > 48*time.Hour {
				t.Fatal("build neither finished nor stalled")
			}
		}
		d := m.Status(ctx)[1]
		if !stalls {
			if err != nil || d.Rows != 1 || clk.since(start) < 12*time.Hour {
				t.Fatalf("a moving build was stopped after %s: %v %+v", clk.since(start), err, d)
			}
			continue
		}
		if !errors.Is(err, errStalled) || d.Cause != causeStalled || d.Running || d.Failed == 0 ||
			!strings.Contains(d.Error, "15 minuten") || !strings.Contains(d.Error, "downloaden") {
			t.Fatalf("stall: %v %+v", err, d)
		}
		if d.Progress == nil || d.Progress.Phase != "download" || d.Progress.Done != 10 {
			t.Fatalf("failed build lost its progress: %+v", d.Progress)
		}
		// Ten minutes of bytes, then stopped about 15 minutes after the last.
		if got := time.Duration(d.Failed-start) * time.Second; got < 25*time.Minute || got > 28*time.Minute {
			t.Fatalf("stopped after %s of fake time", got)
		}
	}
}

// Failure causes are named in words; the stored status never carries the
// raw error, a path or a URL.
func TestCatalogueCauses(t *testing.T) {
	ctx := t.Context()
	notFound := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { http.NotFound(w, r) }))
	defer notFound.Close()
	secure := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	defer secure.Close()
	closed, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	refused := "http://" + closed.Addr().String() + "/"
	closed.Close()
	noDNS := &http.Client{Transport: &http.Transport{DialContext: (&net.Dialer{Resolver: &net.Resolver{PreferGo: true,
		Dial: func(context.Context, string, string) (net.Conn, error) { return nil, errors.New("no resolver") }}}).DialContext}}
	get := func(c *http.Client, raw string) error {
		req, _ := http.NewRequestWithContext(ctx, "GET", raw, nil)
		res, err := c.Do(req)
		if err != nil {
			return &netcheck.HostError{Host: req.URL.Hostname(), Err: fmt.Errorf("catalogue server unavailable: %w", err)}
		}
		res.Body.Close()
		if res.StatusCode != 200 {
			return &netcheck.StatusError{Host: "zenodo.org", Code: res.StatusCode}
		}
		return nil
	}
	cases := []struct {
		err   error
		cause string
		want  string
	}{
		{get(http.DefaultClient, refused), netcheck.Blocked, "uitgaand verkeer geblokkeerd"},
		{get(http.DefaultClient, notFound.URL), netcheck.HTTP, "zenodo.org antwoordde met foutcode 404"},
		{get(http.DefaultClient, secure.URL), netcheck.TLS, "Beveiligde verbinding met 127.0.0.1"},
		{get(noDNS, "https://data.example.invalid/x"), netcheck.DNS, "Kan data.example.invalid niet vinden (DNS)"},
		{fmt.Errorf("x: %w", errChecksum), causeChecksum, "controlesom"},
		{&spaceError{need: 25 << 30, free: 3 << 30, known: true}, causeSpace, "nodig 26,8 GB, vrij 3,2 GB"},
		{&spaceError{}, causeSpace, "Vrije opslag onbekend"},
		{formatError("missing MusicBrainz core tables"), causeFormat, "Onverwacht formaat"},
		{fmt.Errorf("y: %w", context.Canceled), causeInterrupted, "herstart"},
		{&netcheck.HostError{Host: "zenodo.org", Err: netcheck.ErrRedirect}, netcheck.Redirect, "buiten de vaste lijst"},
		{errors.New("database is locked /var/data/x.db"), netcheck.Other, "tijdens importeren"},
	}
	dir := t.TempDir()
	for _, c := range cases {
		cause, _, text := explain(c.err, "import", DefaultStall)
		if cause != c.cause || !strings.Contains(text, c.want) {
			t.Errorf("%v: %s %q", c.err, cause, text)
		}
		raw := c.err.Error()
		if strings.Contains(text, raw) || strings.Contains(text, "/") || strings.Contains(text, "http") {
			t.Errorf("raw detail in %q", text)
		}
		// The stored status carries only the cause, host and sentence.
		m := Manager{Dir: dir}
		s := m.state("choco")
		s.Cause, s.Host, s.Error = explain(c.err, "import", DefaultStall)
		if err := m.save(s); err != nil {
			t.Fatal(err)
		}
		b, _ := json.Marshal(m.Status(ctx))
		if strings.Contains(string(b), raw) || strings.Contains(string(b), dir) {
			t.Errorf("status leaks %q: %s", raw, b)
		}
	}
	_ = os.Remove(filepath.Join(dir, "choco.json"))
}

// The database steps are watched by file growth: a merge whose files, or
// only its SQLite temp files (a long sort), keep growing runs for more than
// 12 fake hours; one where nothing grows is stopped as stalled and keeps
// its progress.
func TestCatalogueDatabaseStall(t *testing.T) {
	archive, err := base64.StdEncoding.DecodeString(lifecycleArchive)
	if err != nil {
		t.Fatal(err)
	}
	used := tempUsed
	defer func() { testMerge, sqliteTemp, tempUsed = nil, openTempBytes, used }()
	// The real disk moves with every other writer; here only the fakes do.
	tempUsed = func() int64 { return 1 << 30 }
	var temp atomic.Int64
	for _, mode := range []string{"files", "temp", "none"} {
		grows := mode != "none"
		sqliteTemp = openTempBytes
		if mode == "temp" {
			sqliteTemp = func() int64 { return temp.Load() }
		}
		clk := newClock()
		start := clk.at.Load()
		var seen atomic.Int64 // bytes the status showed during the merge
		h := &http.Client{Transport: transport(func(r *http.Request) (*http.Response, error) {
			var b []byte
			switch r.URL.String() {
			case musicBase + "LATEST":
				b = []byte("20261216-002810")
			case musicBase + "20261216-002810/SHA256SUMS":
				b = []byte(fmt.Sprintf("%x *mbdump.tar.bz2", sha256.Sum256(archive)))
			default:
				b = archive
			}
			return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(b)), ContentLength: int64(len(b)), Request: r}, nil
		})}
		cfg := &liveConfig{c: Config{MusicBrainz: true, Scope: "links", Cadence: "monthly"}}
		m := Manager{Dir: t.TempDir(), HTTP: h, Config: cfg.get, Now: clk.now, Tick: time.Millisecond,
			Free: func(string) (uint64, bool) { return 45 << 30, true }}
		testMerge = func(ctx context.Context, files []string) {
			// A file SQLite ignores outside WAL mode stands in for growth.
			wal := files[2]
			defer os.Remove(wal)
			for i := 0; ; i++ {
				if grows && i == 60 {
					return
				}
				step := time.Minute
				if grows {
					step = 14 * time.Minute
					if mode == "temp" {
						temp.Add(1024)
					} else {
						f, _ := os.OpenFile(wal, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0600)
						f.Write(make([]byte, 1024))
						f.Close()
					}
				}
				clk.add(step)
				select {
				case <-ctx.Done():
					return
				case <-time.After(3 * time.Millisecond):
				}
				if p := m.Status(ctx)[0].Progress; p != nil && p.Phase == "merge" {
					seen.Store(p.Done)
				}
			}
		}
		err := m.Refresh(t.Context(), true)
		d := m.Status(t.Context())[0]
		if grows {
			if err != nil || d.Rows != 1 || clk.since(start) < 12*time.Hour || seen.Load() < 50*1024 {
				t.Fatalf("%s: a growing merge was stopped after %s: %v %+v (seen %d)", mode, clk.since(start), err, d, seen.Load())
			}
			continue
		}
		if !errors.Is(err, errStalled) || d.Cause != causeStalled || d.Progress == nil || d.Progress.Phase != "merge" ||
			!strings.Contains(d.Error, "samenvoegen") {
			t.Fatalf("a stuck merge: %v %+v %+v", err, d, d.Progress)
		}
		if got := time.Duration(d.Failed-start) * time.Second; got < 15*time.Minute || got > 18*time.Minute {
			t.Fatalf("stopped after %s of fake time", got)
		}
	}
}

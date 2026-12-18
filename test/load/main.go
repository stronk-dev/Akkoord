// Command load is a repeatable load test for one disposable Akkoord server
// (docs/SCALE.md §1.4). It makes synthetic bands, opens live streams for
// every member's devices, and measures:
//
//   - memory per live stream (server heap and stacks, after a GC),
//   - CPU per published event and how long a band takes to hear it,
//   - p95 latency of an API mix per member (reads, song saves, chat,
//     presence, small recording uploads) while every stream is open,
//   - SQLite writer wait: how long a write transaction waits for the lock,
//   - the reconnect storm after a restart: how fast every stream is back and
//     how many come back in the busiest second.
//
// By default it runs the server itself, as a child process on a fresh
// temporary database (the same binary with -serve), so the numbers are the
// server's alone and a restart is a real one. With -url and -db it loads a
// server that is already running (still a disposable one: it adds bands and
// members to that database); the restart phase is then skipped.
//
//	go run ./test/load                                  # defaults: 100 bands × 6 members × 4 devices
//	go run ./test/load -bands 20 -members 5 -devices 2 -duration 10s -out load.json
//
// Never point it at a server people use.
package main

import (
	"bufio"
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"math"
	"math/rand/v2"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"runtime/pprof"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/server"
	"github.com/stronk-dev/akkoord/internal/store"
)

var (
	serveMode = flag.Bool("serve", false, "internal: run the server (the child process)")
	addr      = flag.String("addr", "127.0.0.1:0", "serve: listen address")
	dataPath  = flag.String("data", "", "serve: database path")
	liveMax   = flag.Int("live-max", -1, "serve: most live streams (-1: no limit, so the test finds where it bends)")

	target   = flag.String("url", "", "load a running disposable server instead of starting one (needs -db)")
	dbPath   = flag.String("db", "", "with -url: that server's database file, to add synthetic bands to")
	bands    = flag.Int("bands", 100, "synthetic bands")
	members  = flag.Int("members", 6, "members per band")
	devices  = flag.Int("devices", 4, "live streams per member (devices, or tabs without a shared stream)")
	duration = flag.Duration("duration", 30*time.Second, "length of the API mix")
	think    = flag.Duration("think", 3*time.Second, "mean pause between one member's API calls")
	events   = flag.Int("events", 300, "events published in the fan-out phase")
	restart  = flag.Bool("restart", true, "restart the server and measure the reconnect storm")
	out      = flag.String("out", "", "also write the results as JSON to this file")
	label    = flag.String("label", "", "a name for this run in the results")
)

func main() {
	flag.Parse()
	if *serveMode {
		if err := serve(); err != nil {
			fmt.Fprintln(os.Stderr, "serve:", err)
			os.Exit(1)
		}
		return
	}
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "load:", err)
		os.Exit(1)
	}
}

// ---------- the server (child process) ----------

func serve() error {
	ctx := context.Background()
	conn, err := db.Open(ctx, *dataPath)
	if err != nil {
		return err
	}
	defer conn.Close()
	opts := append(serverOpts(), server.WithRecordings(filepath.Join(filepath.Dir(*dataPath), "recordings"), 64<<20), server.WithFFmpeg("none", "none"))
	app := server.New(conn, opts...)
	mux := http.NewServeMux()
	mux.HandleFunc("GET /__load/stats", stats)
	mux.Handle("/", app)
	ln, err := net.Listen("tcp", *addr)
	if err != nil {
		return err
	}
	srv := &http.Server{Handler: mux, ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 120 * time.Second}
	if c, ok := app.(interface{ Close() }); ok {
		srv.RegisterOnShutdown(c.Close)
	}
	fmt.Println("LISTEN", ln.Addr().String())
	go srv.Serve(ln)
	sig := make(chan os.Signal, 1)
	signal.Notify(sig, syscall.SIGTERM, os.Interrupt)
	<-sig
	sctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	return srv.Shutdown(sctx)
}

type serverStats struct {
	Heap, Stack, Sys uint64
	Goroutines       int
	Threads          int
	CPU              time.Duration
}

// stats reports the process's memory (after a GC with ?gc=1) and CPU time.
func stats(w http.ResponseWriter, r *http.Request) {
	if r.URL.Query().Get("gc") == "1" {
		runtime.GC()
		runtime.GC()
	}
	var m runtime.MemStats
	runtime.ReadMemStats(&m)
	var ru syscall.Rusage
	syscall.Getrusage(syscall.RUSAGE_SELF, &ru)
	cpu := time.Duration(ru.Utime.Nano() + ru.Stime.Nano())
	json.NewEncoder(w).Encode(serverStats{Heap: m.HeapInuse, Stack: m.StackInuse, Sys: m.Sys, Goroutines: runtime.NumGoroutine(), Threads: pprof.Lookup("threadcreate").Count(), CPU: cpu})
}

// ---------- the load ----------

type member struct {
	band, conv, song int64
	rev              int64
	token            string
	name             string
}

type results struct {
	Label           string             `json:"label"`
	Bands           int                `json:"bands"`
	Members         int                `json:"members"`
	Streams         int                `json:"streams"`
	Connected       int                `json:"connected"`
	Refused503      int64              `json:"refused_503"`
	ConnectSeconds  float64            `json:"connect_seconds"`
	BytesPerStream  float64            `json:"server_bytes_per_stream"`
	GoroutinesPer   float64            `json:"server_goroutines_per_stream"`
	CPUPerEventUS   float64            `json:"cpu_per_event_us"`
	Deliveries      int64              `json:"deliveries"`
	EventP50MS      float64            `json:"event_p50_ms"`
	EventP95MS      float64            `json:"event_p95_ms"`
	API             map[string]opStats `json:"api"`
	APICPUPerReqUS  float64            `json:"api_cpu_per_request_us"`
	WriterWaitP50MS float64            `json:"writer_wait_p50_ms"`
	WriterWaitP95MS float64            `json:"writer_wait_p95_ms"`
	WriterWaitMaxMS float64            `json:"writer_wait_max_ms"`
	Restart         *stormStats        `json:"restart,omitempty"`
}

type opStats struct {
	N     int            `json:"n"`
	P50MS float64        `json:"p50_ms"`
	P95MS float64        `json:"p95_ms"`
	P99MS float64        `json:"p99_ms"`
	Codes map[string]int `json:"codes"`
}

type stormStats struct {
	BackAllSeconds float64 `json:"back_all_seconds"`
	Back95Seconds  float64 `json:"back_95_seconds"`
	PeakPerSecond  int     `json:"peak_reconnects_per_second"`
	Refused503     int64   `json:"refused_503"`
	ProbeP95MS     float64 `json:"probe_p95_ms"`
	Missing        int     `json:"missing"`
	Threads        int     `json:"server_threads"`
}

type child struct {
	cmd  *exec.Cmd
	addr string
}

func start(data, at string) (*child, error) {
	exe, err := os.Executable()
	if err != nil {
		return nil, err
	}
	cmd := exec.Command(exe, "-serve", "-data", data, "-addr", at, "-live-max", strconv.Itoa(*liveMax))
	cmd.Stderr = os.Stderr // the server's own log, and how it died if it did
	pipe, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	sc := bufio.NewScanner(pipe)
	for sc.Scan() {
		if a, ok := strings.CutPrefix(sc.Text(), "LISTEN "); ok {
			go io.Copy(io.Discard, pipe)
			return &child{cmd: cmd, addr: a}, nil
		}
	}
	cmd.Process.Kill()
	return nil, errors.New("server did not start")
}

func (c *child) stop() {
	c.cmd.Process.Signal(syscall.SIGTERM)
	c.cmd.Wait()
}

func run() error {
	ctx := context.Background()
	var (
		base string
		srv  *child
		data = *dbPath
	)
	if *target != "" {
		if data == "" {
			return errors.New("-url needs -db, the disposable server's database")
		}
		base = strings.TrimRight(*target, "/")
		*restart = false
	} else {
		dir, err := os.MkdirTemp("", "akkoord-load-")
		if err != nil {
			return err
		}
		defer os.RemoveAll(dir)
		data = filepath.Join(dir, "load.db")
		if srv, err = start(data, "127.0.0.1:0"); err != nil {
			return err
		}
		defer func() { srv.stop() }()
		base = "http://" + srv.addr
	}
	conn, err := db.Open(ctx, data)
	if err != nil {
		return err
	}
	defer conn.Close()
	st := &store.Store{DB: conn}

	res := results{Label: *label, Bands: *bands, Members: *bands * *members, Streams: *bands * *members * *devices, API: map[string]opStats{}}
	api := &http.Client{Transport: &http.Transport{MaxIdleConnsPerHost: 512, MaxConnsPerHost: 512}, Timeout: 30 * time.Second}
	sse := &http.Client{Transport: &http.Transport{MaxIdleConnsPerHost: 0, DisableCompression: true}}

	// Bands, members, a song each and the band's channel.
	fmt.Fprintf(os.Stderr, "making %d bands of %d members\n", *bands, *members)
	var ms []*member
	for b := range *bands {
		ws, err := st.CreateWorkspace(ctx, fmt.Sprintf("Loadband %d", b+1))
		if err != nil {
			return err
		}
		for i := range *members {
			tok, err := st.CreateSetup(ctx, ws, time.Hour)
			if err != nil {
				return err
			}
			sess, _, _, err := st.Join(ctx, tok, fmt.Sprintf("Lid %d-%d", b+1, i+1), 0, true)
			if err != nil {
				return err
			}
			ms = append(ms, &member{band: ws, token: sess, name: fmt.Sprintf("Lid %d-%d", b+1, i+1)})
		}
	}
	for _, m := range ms {
		var song struct{ ID, Rev int64 }
		if code := call(api, base, m, "POST", "/api/songs", map[string]string{"body": "Title: Oefenlied\n\n[Couplet]\nC G\nla la la\n"}, &song); code != 201 {
			return fmt.Errorf("make song: %d", code)
		}
		m.song, m.rev = song.ID, song.Rev
		var cs []struct {
			ID    int64
			Title string
		}
		call(api, base, m, "GET", "/api/convs?kind=channel", nil, &cs)
		for _, c := range cs {
			if c.Title == "Algemeen" {
				m.conv = c.ID
			}
		}
	}

	// Phase 1: every device opens its stream at once.
	before := getStats(base, true)
	streams := newStreams(sse, base, ms, *devices)
	go watch(&base, streams)
	t0 := time.Now()
	streams.start()
	if !streams.wait(len(streams.all), 90*time.Second) {
		fmt.Fprintf(os.Stderr, "only %d of %d streams connected\n", streams.connected.Load(), len(streams.all))
	}
	res.ConnectSeconds = time.Since(t0).Seconds()
	time.Sleep(2 * time.Second) // presence settles
	res.Connected = int(streams.connected.Load())
	res.Refused503 = streams.refused.Load()
	after := getStats(base, true)
	if before != nil && after != nil && res.Connected > 0 {
		res.BytesPerStream = float64(int64(after.Heap+after.Stack)-int64(before.Heap+before.Stack)) / float64(res.Connected)
		res.GoroutinesPer = float64(after.Goroutines-before.Goroutines) / float64(res.Connected)
	}

	// Phase 2: fan-out. One member of a random band relays an event; every
	// stream of that band should hear it.
	streams.deliveries.Store(0)
	cpu0 := getStats(base, false)
	for range *events {
		m := ms[rand.IntN(len(ms))]
		stamp := map[string]any{"data": map[string]int64{"t": time.Now().UnixNano()}}
		call(api, base, m, "POST", "/api/live", stamp, nil)
	}
	time.Sleep(time.Second)
	cpu1 := getStats(base, false)
	if cpu0 != nil && cpu1 != nil {
		res.CPUPerEventUS = float64((cpu1.CPU - cpu0.CPU).Microseconds()) / float64(*events)
	}
	res.Deliveries = streams.deliveries.Load()
	lat := streams.latencies()
	res.EventP50MS, res.EventP95MS = pct(lat, 50), pct(lat, 95)

	// Phase 3: the API mix, with the writer-wait probe alongside.
	fmt.Fprintf(os.Stderr, "API mix for %s\n", *duration)
	rec := newRecorder()
	stop := make(chan struct{})
	var wg sync.WaitGroup
	waits := probeWriter(conn, stop, &wg)
	cpu0 = getStats(base, false)
	var mixers sync.WaitGroup
	for _, m := range ms {
		mixers.Add(1)
		go func() { defer mixers.Done(); mix(api, base, m, rec, stop) }()
	}
	time.Sleep(*duration)
	close(stop)
	mixers.Wait()
	wg.Wait()
	cpu1 = getStats(base, false)
	total := 0
	for k, v := range rec.summary() {
		res.API[k] = v
		total += v.N
	}
	if cpu0 != nil && cpu1 != nil && total > 0 {
		res.APICPUPerReqUS = float64((cpu1.CPU - cpu0.CPU).Microseconds()) / float64(total)
	}
	ww := *waits
	res.WriterWaitP50MS, res.WriterWaitP95MS = pct(ww, 50), pct(ww, 95)
	if len(ww) > 0 {
		res.WriterWaitMaxMS = slices.Max(ww)
	}

	// Phase 4: restart, and every stream comes back.
	if *restart && srv != nil {
		fmt.Fprintln(os.Stderr, "restarting the server")
		at := srv.addr
		streams.refused.Store(0)
		streams.marks()
		srv.stop()
		down := time.Now()
		if srv, err = start(data, at); err != nil {
			return err
		}
		probe := probeLatency(api, base, ms[0], 15*time.Second)
		threads := make(chan int, 1)
		go func() { // the most OS threads the server made while streams came back
			most := 0
			for range 60 {
				if st := getStats(base, false); st != nil {
					most = max(most, st.Threads)
				}
				if int(streams.connected.Load()) >= len(streams.all) {
					break
				}
				time.Sleep(500 * time.Millisecond)
			}
			threads <- most
		}()
		ok := streams.wait(len(streams.all), 120*time.Second)
		back := streams.reconnects(down)
		s := &stormStats{Refused503: streams.refused.Load(), ProbeP95MS: pct(<-probe, 95), Missing: len(streams.all) - int(streams.connected.Load()), Threads: <-threads}
		if len(back) > 0 {
			s.BackAllSeconds = back[len(back)-1]
			s.Back95Seconds = back[int(math.Ceil(float64(len(back))*0.95))-1]
			per := map[int]int{}
			for _, b := range back {
				per[int(b)]++
			}
			for _, n := range per {
				s.PeakPerSecond = max(s.PeakPerSecond, n)
			}
		}
		if !ok {
			fmt.Fprintf(os.Stderr, "%d streams did not come back\n", s.Missing)
		}
		res.Restart = s
	}
	streams.close()

	report(res)
	if *out != "" {
		b, _ := json.MarshalIndent(res, "", "  ")
		return os.WriteFile(*out, b, 0o644)
	}
	return nil
}

func call(c *http.Client, base string, m *member, method, path string, body, out any) int {
	var rd io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = bytes.NewReader(b)
	}
	return do(c, base, m, method, path, rd, "application/json", out)
}

func do(c *http.Client, base string, m *member, method, path string, rd io.Reader, ctype string, out any) int {
	req, _ := http.NewRequest(method, base+path, rd)
	req.Header.Set("Content-Type", ctype)
	req.Header.Set("X-Akkoord", "1")
	req.Header.Set("X-Akkoord-Client", "load")
	req.AddCookie(&http.Cookie{Name: "ak_s", Value: m.token})
	res, err := c.Do(req)
	if err != nil {
		return 0
	}
	defer res.Body.Close()
	if out != nil {
		json.NewDecoder(res.Body).Decode(out)
	} else {
		io.Copy(io.Discard, res.Body)
	}
	return res.StatusCode
}

func getStats(base string, gc bool) *serverStats {
	u := base + "/__load/stats"
	if gc {
		u += "?gc=1"
	}
	res, err := http.Get(u)
	if err != nil {
		return nil
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return nil // a server started elsewhere has no stats
	}
	var s serverStats
	if json.NewDecoder(res.Body).Decode(&s) != nil {
		return nil
	}
	return &s
}

// watch prints both processes' memory every five seconds, so a run that is
// killed for memory shows which side grew.
func watch(base *string, s *streams) {
	for {
		time.Sleep(5 * time.Second)
		var m runtime.MemStats
		runtime.ReadMemStats(&m)
		line := fmt.Sprintf("  [%s] streams %d · load sys %d MiB", time.Now().Format("15:04:05"), s.connected.Load(), m.Sys>>20)
		if st := getStats(*base, false); st != nil {
			line += fmt.Sprintf(" · server sys %d MiB, heap %d MiB, %d goroutines, %d threads", st.Sys>>20, st.Heap>>20, st.Goroutines, st.Threads)
		}
		fmt.Fprintln(os.Stderr, line)
	}
}

// ---------- live streams, as EventSource and live.ts use them ----------

type stream struct {
	m       *member
	id      string
	retry   time.Duration
	fails   int
	up      bool
	back    time.Time // when it came back after the restart mark
	waiting bool      // marked: down since the restart
}

type streams struct {
	c          *http.Client
	base       string
	all        []*stream
	mu         sync.Mutex
	lat        []float64
	connected  atomic.Int64
	refused    atomic.Int64
	deliveries atomic.Int64
	ctx        context.Context
	cancel     context.CancelFunc
	wg         sync.WaitGroup
}

func newStreams(c *http.Client, base string, ms []*member, per int) *streams {
	ctx, cancel := context.WithCancel(context.Background())
	s := &streams{c: c, base: base, ctx: ctx, cancel: cancel}
	for _, m := range ms {
		for d := range per {
			s.all = append(s.all, &stream{m: m, id: fmt.Sprintf("load%d-%d", m.song, d), retry: 3 * time.Second})
		}
	}
	return s
}

func (s *streams) start() {
	for _, st := range s.all {
		s.wg.Add(1)
		go s.loop(st)
	}
}

func (s *streams) close() { s.cancel(); s.wg.Wait() }

// loop keeps one stream open: after an end or a network error it waits the
// delay the server asked for (EventSource); after a refusal (503) it backs
// off with a spread delay, doubling to a minute (live.ts, retryDelay).
func (s *streams) loop(st *stream) {
	defer s.wg.Done()
	for s.ctx.Err() == nil {
		code := s.once(st)
		wait := st.retry
		if code != 0 && code != 200 {
			if code == http.StatusServiceUnavailable {
				s.refused.Add(1)
			}
			wait = time.Duration(min(60_000, 2000*math.Pow(2, float64(st.fails)))*(0.5+rand.Float64())) * time.Millisecond
			st.fails++
		}
		select {
		case <-time.After(wait):
		case <-s.ctx.Done():
			return
		}
	}
}

func (s *streams) once(st *stream) int {
	req, _ := http.NewRequestWithContext(s.ctx, "GET", s.base+"/api/live?client="+st.id+"&where=/liedjes", nil)
	req.AddCookie(&http.Cookie{Name: "ak_s", Value: st.m.token})
	res, err := s.c.Do(req)
	if err != nil {
		return 0
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		io.Copy(io.Discard, res.Body)
		return res.StatusCode
	}
	st.fails = 0
	s.mu.Lock()
	st.up = true
	if st.waiting {
		st.waiting, st.back = false, time.Now()
	}
	s.mu.Unlock()
	s.connected.Add(1)
	defer func() {
		s.mu.Lock()
		st.up = false
		s.mu.Unlock()
		s.connected.Add(-1)
	}()
	rd := bufio.NewReaderSize(res.Body, 4096)
	for {
		line, err := rd.ReadString('\n')
		if err != nil {
			return 200
		}
		line = strings.TrimRight(line, "\n")
		if v, ok := strings.CutPrefix(line, "retry: "); ok {
			if ms, err := strconv.Atoi(v); err == nil {
				st.retry = time.Duration(ms) * time.Millisecond
			}
			continue
		}
		d, ok := strings.CutPrefix(line, "data: ")
		if !ok || !strings.Contains(d, `"relay"`) {
			continue
		}
		var ev struct{ Data struct{ T int64 } }
		if json.Unmarshal([]byte(d), &ev) == nil && ev.Data.T > 0 {
			s.deliveries.Add(1)
			ms := float64(time.Now().UnixNano()-ev.Data.T) / 1e6
			s.mu.Lock()
			s.lat = append(s.lat, ms)
			s.mu.Unlock()
		}
	}
}

func (s *streams) wait(n int, limit time.Duration) bool {
	end := time.Now().Add(limit)
	for time.Now().Before(end) {
		if int(s.connected.Load()) >= n {
			return true
		}
		time.Sleep(20 * time.Millisecond)
	}
	return false
}

func (s *streams) latencies() []float64 {
	s.mu.Lock()
	defer s.mu.Unlock()
	return slices.Clone(s.lat)
}

// marks every stream as waiting to come back (before a restart).
func (s *streams) marks() {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, st := range s.all {
		st.waiting, st.back = true, time.Time{}
	}
}

// reconnects: seconds after t at which each stream came back, sorted.
func (s *streams) reconnects(t time.Time) []float64 {
	s.mu.Lock()
	defer s.mu.Unlock()
	var out []float64
	for _, st := range s.all {
		if !st.back.IsZero() {
			out = append(out, st.back.Sub(t).Seconds())
		}
	}
	slices.Sort(out)
	return out
}

// ---------- the API mix ----------

type recorder struct {
	mu  sync.Mutex
	lat map[string][]float64
	cod map[string]map[string]int
}

func newRecorder() *recorder {
	return &recorder{lat: map[string][]float64{}, cod: map[string]map[string]int{}}
}

func (r *recorder) add(op string, d time.Duration, code int) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.lat[op] = append(r.lat[op], float64(d.Microseconds())/1000)
	if r.cod[op] == nil {
		r.cod[op] = map[string]int{}
	}
	r.cod[op][strconv.Itoa(code)]++
}

func (r *recorder) summary() map[string]opStats {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := map[string]opStats{}
	for op, l := range r.lat {
		out[op] = opStats{N: len(l), P50MS: pct(l, 50), P95MS: pct(l, 95), P99MS: pct(l, 99), Codes: r.cod[op]}
	}
	return out
}

// mix: one member's calls, a random one after a random pause.
func mix(c *http.Client, base string, m *member, r *recorder, stop <-chan struct{}) {
	audio := make([]byte, 64<<10)
	copy(audio, "ID3\x04\x00\x00\x00\x00\x00\x00")
	n := 0
	for {
		select {
		case <-stop:
			return
		case <-time.After(time.Duration(rand.ExpFloat64() * float64(*think))):
		}
		n++
		t := time.Now()
		var op string
		var code int
		switch p := rand.IntN(100); {
		case p < 30:
			op, code = "songs.list", call(c, base, m, "GET", "/api/songs", nil, nil)
		case p < 45:
			op, code = "songs.get", call(c, base, m, "GET", "/api/songs/"+strconv.FormatInt(m.song, 10), nil, nil)
		case p < 60:
			var d struct{ Rev int64 }
			op, code = "songs.save", call(c, base, m, "PUT", "/api/songs/"+strconv.FormatInt(m.song, 10), map[string]any{"body": fmt.Sprintf("Title: Oefenlied\n\n[Couplet]\nC G\nla la la %d\n", n), "base": m.rev}, &d)
			if code == 200 && d.Rev != 0 {
				m.rev = d.Rev
			}
		case p < 72:
			op, code = "chat.post", call(c, base, m, "POST", "/api/convs/"+strconv.FormatInt(m.conv, 10)+"/messages", map[string]any{"text": fmt.Sprintf("bericht %d", n)}, nil)
		case p < 80:
			op, code = "chat.read", call(c, base, m, "GET", "/api/convs/"+strconv.FormatInt(m.conv, 10)+"/messages", nil, nil)
		case p < 95:
			where := []string{"/liedjes", "/planner", "/setlijsten", "/overleg"}[rand.IntN(4)]
			op, code = "presence", call(c, base, m, "POST", "/api/live", map[string]any{"where": where}, nil)
		default:
			op = "upload"
			var rec struct{ ID int64 }
			code = call(c, base, m, "POST", "/api/recordings", map[string]any{"name": "Repetitie", "day": "2026-12-12", "part": "avond", "size": len(audio), "type": "audio/mpeg"}, &rec)
			if code == 201 {
				path := "/api/recordings/" + strconv.FormatInt(rec.ID, 10)
				if code = do(c, base, m, "PUT", path+"/chunk?offset=0", bytes.NewReader(audio), "application/octet-stream", nil); code == 200 {
					code = call(c, base, m, "POST", path+"/complete", nil, nil)
				}
			}
		}
		r.add(op, time.Since(t), code)
	}
}

// probeWriter times a write transaction (BEGIN IMMEDIATE) every 50 ms: how
// long a writer waits for SQLite's write lock while the server is busy.
// The database is opened with _txlock=immediate, so BeginTx is BEGIN IMMEDIATE.
func probeWriter(conn *sql.DB, stop <-chan struct{}, wg *sync.WaitGroup) *[]float64 {
	var waits []float64
	wg.Add(1)
	go func() {
		defer wg.Done()
		for {
			select {
			case <-stop:
				return
			case <-time.After(50 * time.Millisecond):
			}
			t := time.Now()
			tx, err := conn.BeginTx(context.Background(), nil)
			if err != nil {
				continue
			}
			waits = append(waits, float64(time.Since(t).Microseconds())/1000)
			tx.Rollback()
		}
	}()
	return &waits
}

// probeLatency calls GET /api/me every 100 ms for d (during the storm).
func probeLatency(c *http.Client, base string, m *member, d time.Duration) <-chan []float64 {
	ch := make(chan []float64, 1)
	go func() {
		var l []float64
		end := time.Now().Add(d)
		for time.Now().Before(end) {
			t := time.Now()
			if call(c, base, m, "GET", "/api/me", nil, nil) == 200 {
				l = append(l, float64(time.Since(t).Microseconds())/1000)
			}
			time.Sleep(100 * time.Millisecond)
		}
		ch <- l
	}()
	return ch
}

func pct(v []float64, p float64) float64 {
	if len(v) == 0 {
		return 0
	}
	s := slices.Clone(v)
	slices.Sort(s)
	i := int(math.Ceil(p/100*float64(len(s)))) - 1
	return math.Round(s[max(0, i)]*100) / 100
}

func report(r results) {
	fmt.Printf("\n%s: %d bands, %d members, %d streams (%d connected, %d refused with 503)\n", cmp(r.Label, "load"), r.Bands, r.Members, r.Streams, r.Connected, r.Refused503)
	fmt.Printf("  connect all:          %.1f s\n", r.ConnectSeconds)
	fmt.Printf("  memory per stream:    %.1f KiB heap+stack, %.1f goroutines\n", r.BytesPerStream/1024, r.GoroutinesPer)
	fmt.Printf("  CPU per event:        %.0f µs (relay POST + fan-out), %d deliveries, band hears it p50 %.1f ms, p95 %.1f ms\n", r.CPUPerEventUS, r.Deliveries, r.EventP50MS, r.EventP95MS)
	fmt.Printf("  SQLite writer wait:   p50 %.1f ms, p95 %.1f ms, max %.1f ms\n", r.WriterWaitP50MS, r.WriterWaitP95MS, r.WriterWaitMaxMS)
	fmt.Printf("  API CPU per request:  %.0f µs\n", r.APICPUPerReqUS)
	ops := slices.Sorted(func(yield func(string) bool) {
		for k := range r.API {
			if !yield(k) {
				return
			}
		}
	})
	for _, k := range ops {
		v := r.API[k]
		fmt.Printf("  %-12s n=%-6d p50 %7.1f ms  p95 %7.1f ms  p99 %7.1f ms  %v\n", k, v.N, v.P50MS, v.P95MS, v.P99MS, v.Codes)
	}
	if s := r.Restart; s != nil {
		fmt.Printf("  restart: all back in %.1f s (95%% in %.1f s), peak %d reconnects/s, %d refused, /api/me p95 %.1f ms, %d missing, %d server threads\n", s.BackAllSeconds, s.Back95Seconds, s.PeakPerSecond, s.Refused503, s.ProbeP95MS, s.Missing, s.Threads)
	}
}

func cmp(a, b string) string {
	if a != "" {
		return a
	}
	return b
}

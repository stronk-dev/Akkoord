//go:build linux || darwin

package procworker

import (
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/stronk-dev/akkoord/internal/mediaproc"
	"github.com/stronk-dev/akkoord/internal/stemload"
)

func TestKindAndSlotFlags(t *testing.T) {
	if parts, audio, err := parseKinds("parts"); err != nil || !parts || len(audio) != 0 {
		t.Fatal("default must stay Partijen only", parts, audio, err)
	}
	if parts, audio, err := parseKinds("peaks, proxy,peaks,rlow"); err != nil || parts || strings.Join(audio, ",") != "peaks,proxy,rlow" {
		t.Fatal(parts, audio, err)
	}
	if _, audio, err := parseKinds("parts,short,chapter,publish,mstream,align"); err != nil || strings.Join(audio, ",") != "short,chapter,publish,mstream,align" {
		t.Fatal(audio, err)
	}
	for _, bad := range []string{"", "mclean", "probe", "peaks,../x"} {
		if _, _, err := parseKinds(bad); err == nil {
			t.Errorf("accepted %q", bad)
		}
	}
	if s, err := parseSlots("audio=2"); err != nil || s["audio"] != 2 || s["parts"] != 1 {
		t.Fatal(s, err)
	}
	for _, bad := range []string{"audio=9", "gpu=1", "audio"} {
		if _, err := parseSlots(bad); err == nil {
			t.Errorf("accepted %q", bad)
		}
	}
}

// A reply from an app that predates derivation jobs carries no kind: it
// is Partijen. Such an app is never asked for derivations.
func TestOldAppReplies(t *testing.T) {
	if !(claim{}).parts() || !(claim{Kind: "parts"}).parts() || (claim{Kind: "peaks"}).parts() {
		t.Fatal("kind mapping")
	}
	var claims atomic.Int32
	r, _ := fixture(t, "", func(w http.ResponseWriter, req *http.Request) {
		switch req.URL.Path {
		case "/ready":
			io.WriteString(w, `{"workspace":0,"connected":true}`)
		case "/claim":
			claims.Add(1)
			w.WriteHeader(204)
		default:
			w.WriteHeader(204)
		}
	})
	if r.appJobs(t.Context()) {
		t.Fatal("an old app was taken for a jobs app")
	}
	if claims.Load() != 0 {
		t.Fatal("claimed")
	}
}

func wavFixture() []byte {
	b := make([]byte, 44+64000)
	le := binary.LittleEndian
	copy(b, "RIFF")
	le.PutUint32(b[4:], uint32(len(b)-8))
	copy(b[8:], "WAVEfmt ")
	le.PutUint32(b[16:], 16)
	le.PutUint16(b[20:], 1)
	le.PutUint16(b[22:], 2)
	le.PutUint32(b[24:], 16000)
	le.PutUint32(b[28:], 64000)
	le.PutUint16(b[32:], 4)
	le.PutUint16(b[34:], 16)
	copy(b[36:], "data")
	le.PutUint32(b[40:], uint32(len(b)-44))
	for k := 44; k < len(b); k += 2 {
		le.PutUint16(b[k:], uint16(k*7))
	}
	return b
}

// A full derivation against a fake app: claim, source, outputs, manifest.
func TestDeriveRoundTrip(t *testing.T) {
	ff, err := exec.LookPath("ffmpeg")
	if err != nil {
		t.Skip("no ffmpeg on PATH")
	}
	src := wavFixture()
	var mu sync.Mutex
	uploaded := map[string][]byte{}
	var manifest struct {
		Outputs []struct {
			Name, SHA256 string
			Size         int64
		}
		Meta struct{ Samples int64 }
	}
	r, _ := fixture(t, "", func(w http.ResponseWriter, req *http.Request) {
		switch {
		case req.URL.Path == "/source":
			w.Write(src)
		case strings.HasPrefix(req.URL.Path, "/output/"):
			data, _ := io.ReadAll(req.Body)
			mu.Lock()
			uploaded[strings.TrimPrefix(req.URL.Path, "/output/")] = data
			mu.Unlock()
			w.WriteHeader(204)
		case req.URL.Path == "/complete":
			json.NewDecoder(req.Body).Decode(&manifest)
			w.WriteHeader(204)
		case req.URL.Path == "/fail":
			t.Error("failed")
			w.WriteHeader(204)
		default:
			w.WriteHeader(204)
		}
	})
	r.jobs = &jobs{kinds: []string{"peaks"}, tools: mediaproc.Tools{FFmpeg: ff}, slots: map[string]int{"audio": 1}}
	r.derive(t.Context(), claim{Lease: "lease", Kind: "peaks", Key: strings.Repeat("ab", 32), Size: int64(len(src)), Duration: 1, DeadlineS: 60})
	if manifest.Meta.Samples != 16000 || len(manifest.Outputs) != 3 {
		t.Fatalf("manifest %+v", manifest)
	}
	for _, o := range manifest.Outputs {
		sum := sha256.Sum256(uploaded[o.Name])
		if hex.EncodeToString(sum[:]) != o.SHA256 || int64(len(uploaded[o.Name])) != o.Size {
			t.Fatalf("output %s does not match its manifest", o.Name)
		}
	}
	if entries, _ := os.ReadDir(r.state); len(entries) != 0 {
		t.Fatalf("scratch left: %v", entries)
	}
}

// 410 on a heartbeat (the recording was deleted) stops the job without
// reporting a failure, and the scratch directory is wiped.
func TestDeriveGone(t *testing.T) {
	var failed atomic.Int32
	r, _ := fixture(t, "", func(w http.ResponseWriter, req *http.Request) {
		switch req.URL.Path {
		case "/source":
			w.WriteHeader(410)
		case "/fail":
			failed.Add(1)
			w.WriteHeader(204)
		default:
			w.WriteHeader(204)
		}
	})
	r.jobs = &jobs{kinds: []string{"peaks"}, tools: mediaproc.Tools{FFmpeg: "/nonexistent"}, slots: map[string]int{"audio": 1}}
	r.derive(t.Context(), claim{Lease: "lease", Kind: "peaks", Key: strings.Repeat("cd", 32), Size: 10, Duration: 1, DeadlineS: 60})
	if failed.Load() != 0 {
		t.Fatal("reported a failure for a deleted recording")
	}
	if entries, _ := os.ReadDir(r.state); len(entries) != 0 {
		t.Fatalf("scratch left: %v", entries)
	}
}

// A real ffmpeg failure reports a reason code.
func TestDeriveFailureReason(t *testing.T) {
	var reason string
	r, _ := fixture(t, "", func(w http.ResponseWriter, req *http.Request) {
		switch req.URL.Path {
		case "/source":
			io.WriteString(w, "0123456789")
		case "/fail":
			var v struct{ Reason string }
			json.NewDecoder(req.Body).Decode(&v)
			reason = v.Reason
			w.WriteHeader(204)
		default:
			w.WriteHeader(204)
		}
	})
	r.jobs = &jobs{kinds: []string{"proxy"}, tools: mediaproc.Tools{FFmpeg: "/nonexistent"}, slots: map[string]int{"audio": 1}}
	r.derive(t.Context(), claim{Lease: "lease", Kind: "proxy", Key: strings.Repeat("ef", 32), Size: 10, Duration: 1, DeadlineS: 60})
	if reason != "encode" {
		t.Fatalf("reason %q", reason)
	}
}

// A source transfer that breaks off resumes with a Range from the bytes
// already written; the result is the whole original.
func TestSourceResumes(t *testing.T) {
	src := wavFixture()
	var ranges []string
	r, _ := fixture(t, "", func(w http.ResponseWriter, req *http.Request) {
		if req.URL.Path != "/source" {
			w.WriteHeader(204)
			return
		}
		rg := req.Header.Get("Range")
		ranges = append(ranges, rg)
		if rg == "" {
			// Announce everything, send a third, then drop the connection.
			w.Header().Set("Content-Length", strconv.Itoa(len(src)))
			w.Write(src[:len(src)/3])
			w.(http.Flusher).Flush()
			conn, _, _ := w.(http.Hijacker).Hijack()
			conn.Close()
			return
		}
		from, _ := strconv.Atoi(strings.TrimSuffix(strings.TrimPrefix(rg, "bytes="), "-"))
		w.Header().Set("Content-Range", fmt.Sprintf("bytes %d-%d/%d", from, len(src)-1, len(src)))
		w.Header().Set("Content-Length", strconv.Itoa(len(src)-from))
		w.WriteHeader(206)
		w.Write(src[from:])
	})
	path := r.state + "/in"
	j := claim{Lease: "lease", Kind: "proxy", Key: strings.Repeat("ab", 32), Size: int64(len(src))}
	if _, err := r.source(t.Context(), j, path); err != nil {
		t.Fatal(err)
	}
	got, _ := os.ReadFile(path)
	if string(got) != string(src) {
		t.Fatal("resumed source differs")
	}
	if len(ranges) != 2 || ranges[1] != "bytes="+strconv.Itoa(len(src)/3)+"-" {
		t.Fatalf("ranges %q", ranges)
	}
	// Partijen keep the single request: a broken transfer fails.
	ranges = nil
	j.Kind = "parts"
	if _, err := r.source(t.Context(), j, r.state+"/parts"); err == nil || len(ranges) != 1 {
		t.Fatalf("parts resumed: %v %q", err, ranges)
	}
}

// A publish job renders each take, installs it with its own part and
// ends with a plain completion. A recipe it will not run fails as input.
func TestPublishParts(t *testing.T) {
	ff, err := exec.LookPath("ffmpeg")
	if err != nil {
		t.Skip("no ffmpeg on PATH")
	}
	src := wavFixture()
	var mu sync.Mutex
	var calls []string
	var reason string
	r, _ := fixture(t, "", func(w http.ResponseWriter, req *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		switch {
		case req.URL.Path == "/source":
			w.Write(src)
		case strings.HasPrefix(req.URL.Path, "/output/"):
			data, _ := io.ReadAll(req.Body)
			if len(data) < 4 || string(data[:4]) != "\x1a\x45\xdf\xa3" {
				t.Error("not webm")
			}
			calls = append(calls, "put "+strings.TrimPrefix(req.URL.Path, "/output/"))
			w.WriteHeader(204)
		case req.URL.Path == "/complete":
			var m struct{ Outputs []struct{ Name string } }
			json.NewDecoder(req.Body).Decode(&m)
			calls = append(calls, fmt.Sprintf("complete %s %d", req.URL.Query().Get("part"), len(m.Outputs)))
			w.WriteHeader(204)
		case req.URL.Path == "/fail":
			var v struct{ Reason string }
			json.NewDecoder(req.Body).Decode(&v)
			reason = v.Reason
			w.WriteHeader(204)
		default:
			w.WriteHeader(204)
		}
	})
	r.jobs = &jobs{kinds: []string{"publish"}, tools: mediaproc.Tools{FFmpeg: ff}, slots: map[string]int{"audio": 1}}
	j := claim{Lease: "lease", Kind: "publish", Key: strings.Repeat("ab", 32), Size: int64(len(src)), Duration: 2, DeadlineS: 60}
	j.Recipe.Takes = []struct {
		Chapter string
		Render  mediaproc.RenderRecipe
	}{
		{"aa1", mediaproc.RenderRecipe{Keeps: []mediaproc.Span{{Start: 0.1, End: 0.8}}, Duration: 2, Bitrate: "160k"}},
		{"bb2", mediaproc.RenderRecipe{Keeps: []mediaproc.Span{{Start: 1, End: 1.9}}, Gains: []mediaproc.Gain{{Start: 1, End: 1.9, Gain: -3}}, Duration: 2, Bitrate: "160k"}},
	}
	r.derive(t.Context(), j)
	if strings.Join(calls, ",") != "put take-aa1.webm,complete aa1 1,put take-bb2.webm,complete bb2 1,complete  0" || reason != "" {
		t.Fatalf("calls %q reason %q", calls, reason)
	}
	if entries, _ := os.ReadDir(r.state); len(entries) != 0 {
		t.Fatalf("scratch left: %v", entries)
	}
	// A chapter id that is not an opaque id, or a bitrate off the list.
	for _, bad := range []func(*claim){
		func(c *claim) { c.Recipe.Takes[0].Chapter = "../x" },
		func(c *claim) { c.Recipe.Takes[0].Render.Bitrate = "1k -y /tmp/x" },
		func(c *claim) { c.Recipe.Takes[0].Render.Keeps = []mediaproc.Span{{Start: 1, End: 0.5}} },
	} {
		calls, reason = nil, ""
		c := j
		c.Recipe.Takes = append(c.Recipe.Takes[:0:0], j.Recipe.Takes...)
		bad(&c)
		r.derive(t.Context(), c)
		if reason != "input" || len(calls) != 0 {
			t.Fatalf("bad recipe: reason %q calls %q", reason, calls)
		}
	}
}

// A busy CPU blocks derivations whatever veto the monitor names first.
func TestCPUFreeSeesEveryVeto(t *testing.T) {
	for _, d := range []stemload.Device{
		{ID: "cpu", Reason: "memory", Vetoes: []string{"memory", "busy"}},
		{ID: "cpu", Reason: "disabled", Vetoes: []string{"busy"}},
		{ID: "cpu", Reason: "busy", Vetoes: []string{"busy"}},
	} {
		if cpuFree(stemload.Status{Devices: []stemload.Device{d}}) {
			t.Errorf("%+v: a busy CPU must wait", d)
		}
	}
	if !cpuFree(stemload.Status{Devices: []stemload.Device{{ID: "cpu", Reason: "memory", Vetoes: []string{"memory"}}}}) {
		t.Error("low memory alone does not stop ffmpeg derivations")
	}
}

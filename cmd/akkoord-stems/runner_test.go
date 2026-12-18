//go:build linux || darwin

package main

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/stemload"
)

const credential = "fake-token-for-an-isolated-loopback-host"

func TestPrivateTransport(t *testing.T) {
	for _, addr := range []string{"127.0.0.1:0", "localhost:8080", "0.0.0.0:123", "[::]:443", "https://127.0.0.1:9000", "127.0.0.1:90@external:80"} {
		if _, err := newClient(addr, credential); err == nil {
			t.Errorf("accepted %q", addr)
		}
	}
	var redirected atomic.Bool
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/private" {
			redirected.Store(true)
		}
		http.Redirect(w, r, "/private", 307)
	}))
	defer srv.Close()
	c, err := newClient(srv.Listener.Addr().String(), credential)
	if err != nil {
		t.Fatal(err)
	}
	if err = c.post(t.Context(), "/status", "", nil, nil); err == nil || redirected.Load() {
		t.Fatal("followed redirect or accepted redirect response")
	}
}

type fakeMonitor struct {
	calls, veto int
	active      string
}

func (m *fakeMonitor) Status() stemload.Status                  { return stemload.Status{Device: "cpu"} }
func (m *fakeMonitor) UUID(string) string                       { return "GPU-fixture" }
func (m *fakeMonitor) Active(s string)                          { m.active = s }
func (m *fakeMonitor) Allow(context.Context, string, bool) bool { m.calls++; return m.calls != m.veto }

func fixture(t *testing.T, script string, handler http.HandlerFunc) (*runner, *fakeMonitor) {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+credential {
			t.Error("wrong credential")
		}
		if r.URL.Path != "/claim" && r.URL.Path != "/status" && r.URL.Path != "/ready" && r.Header.Get("X-Lease") != "lease" {
			t.Error("missing lease")
		}
		handler(w, r)
	}))
	t.Cleanup(srv.Close)
	c, err := newClient(srv.Listener.Addr().String(), credential)
	if err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(t.TempDir(), "separator.sh")
	if err = os.WriteFile(file, []byte("set -eu\n"+script), 0600); err != nil {
		t.Fatal(err)
	}
	m := &fakeMonitor{}
	return &runner{client: c, state: t.TempDir(), monitor: m, python: "/bin/sh", script: file, beat: time.Second}, m
}

func TestClaimYieldResume(t *testing.T) {
	var complete, yield, download atomic.Int32
	r, m := fixture(t, `
 while [ "$#" -gt 0 ]; do
  case "$1" in
  --work) dest=$2 ;;
  --device) [ "$2" = "cuda:0" ] ;;
  --input) [ "$(cat "$2")" = "test" ] ;;
  esac
  shift 2
 done
 [ "$CUDA_VISIBLE_DEVICES" = GPU-fixture ]
 if [ ! -e "$dest/first" ]; then
  touch "$dest/first"
  echo 'progress 0.5'
  read -r line || exit 75
  exit 1
 fi
 echo 'progress 0.9'
 read -r line
 [ "$line" = "continue" ]
 for name in vocals drums bass rest no-vocals no-drums no-bass no-rest; do
  printf '%s' "$name" >"$dest/$name.m4a"
 done
 `, func(w http.ResponseWriter, req *http.Request) {
		switch req.URL.Path {
		case "/claim":
			var spec struct{ Short bool }
			if req.Header.Get("X-Model") != "mel-ht-v1" || json.NewDecoder(req.Body).Decode(&spec) != nil || !spec.Short {
				t.Error("missing short or model filter")
			}
			fmt.Fprintf(w, `{"lease":"lease","size":4,"duration":2,"key":"%s"}`, strings.Repeat("a", 64))
			return
		case "/source":
			download.Add(1)
			io.WriteString(w, "test")
			return
		case "/yield":
			yield.Add(1)
		case "/complete":
			complete.Add(1)
			data, _ := io.ReadAll(req.Body)
			want := "vocalsdrumsbassrestno-vocalsno-drumsno-bassno-rest"
			if string(data) != want || req.ContentLength != int64(len(want)) || req.Header.Get("X-Sizes") != "6,5,4,4,9,8,7,7" || req.Header.Get("X-SHA256") != fmt.Sprintf("%x", sha256.Sum256(data)) {
				t.Error("unexpected bundle")
			}
		default:
			t.Errorf("unexpected path %s", req.URL.Path)
		}
		w.WriteHeader(204)
	})
	m.veto = 2
	for range 2 {
		var j claim
		if err := r.post(t.Context(), "/claim", "", map[string]bool{"short": true}, &j); err != nil {
			t.Fatal(err)
		}
		r.execute(t.Context(), j, "cuda:2")
		if m.active != "" {
			t.Fatal("device still active")
		}
		if _, err := os.Stat(filepath.Join(r.state, "source")); !os.IsNotExist(err) {
			t.Fatal("retained source")
		}
	}
	entries, err := os.ReadDir(r.state)
	if err != nil || len(entries) != 0 || yield.Load() != 1 || complete.Load() != 1 || download.Load() != 2 {
		t.Fatal("expected one yield, one complete and no retained files")
	}
}

func TestLeaseLossStopsSubprocess(t *testing.T) {
	var beats atomic.Int32
	r, _ := fixture(t, "echo 'progress 0.7'; read -r line; sleep 40", func(w http.ResponseWriter, req *http.Request) {
		switch req.URL.Path {
		case "/source":
			io.WriteString(w, "test")
		case "/heartbeat":
			var beat struct{ Progress float64 }
			if json.NewDecoder(req.Body).Decode(&beat) != nil {
				t.Error("missing progress")
			}
			if beat.Progress == 0 {
				w.WriteHeader(204)
				return
			}
			if beat.Progress != .7 {
				t.Error("wrong progress")
			}
			beats.Add(1)
			w.WriteHeader(409)
		default:
			t.Errorf("unexpected request %q after loss", req.URL.Path)
		}
	})
	r.beat = 25 * time.Millisecond
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	r.execute(ctx, claim{Lease: "lease", Size: 4}, "cpu")
	files, err := os.ReadDir(r.state)
	if ctx.Err() != nil || beats.Load() != 1 || err != nil || len(files) != 0 {
		t.Fatal("did not stop and clean after revocation")
	}
}

func TestAbandonedCheckpoints(t *testing.T) {
	state := t.TempDir()
	path := filepath.Join(state, "job-"+strings.Repeat("a", 64))
	if err := os.Mkdir(path, 0700); err != nil {
		t.Fatal(err)
	}
	if err := sweep(state, time.Now().Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(path); err != nil {
		t.Fatal("early cleanup")
	}
	if err := sweep(state, time.Now().Add(25*time.Hour)); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatal("retained expired checkpoint")
	}
}

func TestWorkerFailureModes(t *testing.T) {
	for _, tc := range []struct {
		name, script, source, finish string
		saved                        bool
	}{
		{"disk pressure", "exit 75", "test", "/yield", true},
		{"truncated source", "exit 75", "bad", "/fail", false},
		{"invalid progress", "echo 'progress NaN'; read -r line", "test", "/fail", false},
		{"missing outputs", "exit 0", "test", "/fail", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var finished atomic.Int32
			r, _ := fixture(t, tc.script, func(w http.ResponseWriter, req *http.Request) {
				switch req.URL.Path {
				case "/source":
					io.WriteString(w, tc.source)
				case tc.finish:
					finished.Add(1)
					w.WriteHeader(204)
				default:
					t.Errorf("unexpected request %q", req.URL.Path)
				}
			})
			ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
			defer cancel()
			r.execute(ctx, claim{Lease: "lease", Size: 4}, "cpu")
			files, err := os.ReadDir(r.state)
			if err != nil || finished.Load() != 1 || ctx.Err() != nil {
				t.Fatal("lease unresolved")
			}
			if tc.saved {
				if len(files) != 1 || !files[0].IsDir() {
					t.Fatal("missing checkpoint directory")
				}
			} else if len(files) != 0 {
				t.Fatal("files left after failure")
			}
		})
	}
}

func TestCannotResumeAcrossSourceChange(t *testing.T) {
	var version atomic.Int32
	r, _ := fixture(t, "exit 75", func(w http.ResponseWriter, req *http.Request) {
		switch req.URL.Path {
		case "/source":
			fmt.Fprintf(w, "test%d", version.Load())
		case "/yield":
			w.WriteHeader(204)
		default:
			t.Errorf("unexpected request %q", req.URL.Path)
		}
	})
	j := claim{Lease: "lease", Size: 5, Key: strings.Repeat("b", 64)}
	r.execute(t.Context(), j, "cpu")
	version.Add(1)
	r.execute(t.Context(), j, "cpu")
	j.Key = strings.Repeat("c", 64)
	r.execute(t.Context(), j, "cpu")
	files, err := os.ReadDir(r.state)
	if err != nil || len(files) != 3 {
		t.Fatal("checkpoints shared after source change")
	}
}

func TestPinnedWorkspace(t *testing.T) {
	for _, tc := range []struct {
		name          string
		scope         int64
		ready, echo   string
		wantClaim, ok bool
	}{
		{"band", 7, `{"workspace":7,"connected":false}`, "7", true, true},
		{"all", 0, `{"workspace":0,"connected":true}`, "0", true, true},
		{"missing", 0, `{}`, "", false, false},
		{"null", 0, `{"workspace":null}`, "", false, false},
		{"widened", 7, `{"workspace":0}`, "", false, false},
		{"different", 7, `{"workspace":9}`, "", false, false},
		{"restart", 7, `{"workspace":7}`, "0", true, false},
		{"downgrade", 7, `{"workspace":7}`, "", true, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var ready, claimed atomic.Bool
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Header.Get("Authorization") != "Bearer "+credential {
					t.Error("missing authentication")
				}
				switch r.Method + " " + r.URL.Path {
				case "GET /ready":
					ready.Store(true)
					io.WriteString(w, tc.ready)
				case "POST /claim":
					claimed.Store(true)
					if !ready.Load() || r.Header.Get("X-Workspace") != fmt.Sprint(tc.scope) {
						t.Error("missing scope preflight or pin")
					}
					if tc.echo != "" {
						w.Header().Set("X-Workspace", tc.echo)
					}
					w.WriteHeader(204)
				default:
					t.Error("unexpected request")
				}
			}))
			defer srv.Close()
			c, err := newClient(srv.Listener.Addr().String(), credential)
			if err != nil {
				t.Fatal(err)
			}
			c.workspace = &tc.scope
			err = c.post(t.Context(), "/claim", "", map[string]bool{"short": true}, &claim{})
			if !ready.Load() || claimed.Load() != tc.wantClaim || (err == nil) != tc.ok {
				t.Fatal(ready.Load(), claimed.Load(), err)
			}
		})
	}
}

func TestMissingModelsAreReportedBeforeExit(t *testing.T) {
	t.Setenv("AKKOORD_WORKER_VERSION", "v2026.12.17.3-2-gabcdef0")
	var sent atomic.Int32
	r, _ := fixture(t, "exit 1", func(w http.ResponseWriter, req *http.Request) {
		var st stemload.Status
		if req.URL.Path != "/status" || json.NewDecoder(req.Body).Decode(&st) != nil || st.Version != "v2026.12.17.3-2-gabcdef0" || st.Model != "missing" {
			t.Errorf("unexpected report %s: %v", req.URL.Path, st)
		}
		sent.Add(1)
		w.WriteHeader(204)
	})
	r.models = t.TempDir()
	if err := r.run(t.Context()); err == nil {
		t.Fatal("failed preflight must stop the runner")
	}
	r.reportOnce(t.Context(), "")
	if sent.Load() != 1 {
		t.Fatalf("want one final status and no lease, got %d calls", sent.Load())
	}
}

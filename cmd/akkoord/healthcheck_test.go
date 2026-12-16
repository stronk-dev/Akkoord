package main

import (
	"net/http"
	"net/http/httptest"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestHealthURL(t *testing.T) {
	for addr, want := range map[string]string{
		"0.0.0.0:8080":   "http://127.0.0.1:8080/healthz",
		":9000":          "http://127.0.0.1:9000/healthz",
		"[::]:8080":      "http://127.0.0.1:8080/healthz",
		"127.0.0.1:8080": "http://127.0.0.1:8080/healthz",
		"10.0.0.5:8081":  "http://10.0.0.5:8081/healthz",
		"[::1]:8080":     "http://[::1]:8080/healthz",
	} {
		if got, err := healthURL(addr); err != nil || got != want {
			t.Errorf("healthURL(%q) = %q, %v; want %q", addr, got, err, want)
		}
	}
	for _, bad := range []string{"8080", "localhost", "127.0.0.1:"} {
		if _, err := healthURL(bad); err == nil {
			t.Errorf("healthURL(%q): no error", bad)
		}
	}
}

func TestCheckHealth(t *testing.T) {
	ok := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/healthz" {
			http.NotFound(w, r)
			return
		}
		w.Write([]byte("ok dev\n"))
	}))
	defer ok.Close()
	if err := checkHealth(ok.URL+"/healthz", 3*time.Second); err != nil {
		t.Fatalf("healthy server: %v", err)
	}
	down := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "db unavailable", http.StatusServiceUnavailable)
	}))
	defer down.Close()
	if err := checkHealth(down.URL+"/healthz", 3*time.Second); err == nil || !strings.Contains(err.Error(), "503") {
		t.Fatalf("503: %v", err)
	}
	slow := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		time.Sleep(time.Second)
	}))
	defer slow.Close()
	if err := checkHealth(slow.URL+"/healthz", 100*time.Millisecond); err == nil {
		t.Fatal("slow server: no timeout")
	}
	closed := httptest.NewServer(http.NotFoundHandler())
	u := closed.URL
	closed.Close()
	if err := checkHealth(u+"/healthz", time.Second); err == nil {
		t.Fatal("nothing listening: no error")
	}
}

// The subcommand exits 0 against a healthy server and 1 when nothing listens.
func TestHealthcheckExitCode(t *testing.T) {
	if testing.Short() {
		t.Skip("builds a binary")
	}
	bin := filepath.Join(t.TempDir(), "akkoord")
	build := exec.Command("go", "build", "-o", bin, ".")
	build.Env = append(build.Environ(), "CGO_ENABLED=0")
	if out, err := build.CombinedOutput(); err != nil {
		t.Fatalf("build: %v\n%s", err, out)
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte("ok dev\n"))
	}))
	addr := strings.TrimPrefix(srv.URL, "http://")
	if out, err := exec.Command(bin, "healthcheck", "-addr", addr).CombinedOutput(); err != nil {
		t.Fatalf("healthy: %v\n%s", err, out)
	}
	srv.Close()
	err := exec.Command(bin, "healthcheck", "-addr", addr).Run()
	if ee, ok := err.(*exec.ExitError); !ok || ee.ExitCode() != 1 {
		t.Fatalf("down: want exit 1, got %v", err)
	}
}

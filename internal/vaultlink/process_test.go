//go:build linux || darwin

package vaultlink

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/recstore"
	"github.com/stronk-dev/akkoord/internal/vaultdisk"
)

func processCheck(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func processWait(t *testing.T, what string, ok func() bool) {
	t.Helper()
	for end := time.Now().Add(12 * time.Second); time.Now().Before(end); time.Sleep(20 * time.Millisecond) {
		if ok() {
			return
		}
	}
	t.Fatalf("timed out waiting for %s", what)
}

const testTarget = "m_testmachine"

// hubServer is the machine listener in miniature: one TLS server whose
// hub can be replaced, as an app restart replaces it.
type hubServer struct {
	ts  *httptest.Server
	hub atomic.Pointer[Hub]
}

func newHubServer(t *testing.T) *hubServer {
	hs := &hubServer{}
	hs.ts = httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { hs.hub.Load().ServeHTTP(w, r) }))
	t.Cleanup(hs.ts.Close)
	hs.restart(t)
	return hs
}

func (hs *hubServer) restart(t *testing.T) *Hub {
	if old := hs.hub.Load(); old != nil {
		old.Close()
	}
	h := NewHub(testTarget)
	hs.hub.Store(h)
	t.Cleanup(h.Close)
	return h
}

// link is the worker's view, for the in-process worker or a child that
// trusts the server's certificate from a file.
func (hs *hubServer) link() Link {
	return Link{Base: hs.ts.URL, Target: testTarget, Client: func() *http.Client {
		c := hs.ts.Client()
		c.Timeout = 25 * time.Second
		return c
	}}
}

func childLink(t *testing.T, dir string) Link {
	pemData, err := os.ReadFile(filepath.Join(dir, "server.pem"))
	processCheck(t, err)
	roots := x509.NewCertPool()
	roots.AppendCertsFromPEM(pemData)
	base, err := os.ReadFile(filepath.Join(dir, "base"))
	processCheck(t, err)
	return Link{Base: string(base), Target: testTarget, Client: func() *http.Client {
		return &http.Client{Transport: &http.Transport{TLSClientConfig: &tls.Config{RootCAs: roots}, ForceAttemptHTTP2: true}, Timeout: 25 * time.Second}
	}}
}

// TestVaultChild runs only in the isolated worker process. The two fault modes
// use the real poll, operation and reply paths but stop at a precise boundary
// so the parent can terminate the process before the chosen acknowledgement.
func TestVaultChild(t *testing.T) {
	dir := os.Getenv("AKKOORD_TEST_VAULT_DIR")
	if dir == "" {
		t.Skip("worker subprocess")
	}
	link := childLink(t, dir)
	cfg := vaultdisk.Config{Root: filepath.Join(dir, "fixture"), ID: testVault, Budget: 8 << 20}
	mode := os.Getenv("AKKOORD_TEST_VAULT_MODE")
	if mode == "write" {
		processCheck(t, vaultdisk.Init(cfg))
	}
	disk, err := vaultdisk.Open(cfg)
	processCheck(t, err)
	ctx, cancel := context.WithTimeout(t.Context(), time.Minute)
	defer cancel()
	if mode == "run" {
		processCheck(t, Run(ctx, link, disk, nil))
		return
	}
	w := &worker{link: link, boot: rand.Text(), disk: disk}
	client := link.Client()
	free, used, err := disk.Status()
	processCheck(t, err)
	_, err = w.post(ctx, client, "status", "status", frame{Free: free, Used: used})
	processCheck(t, err)
	for ctx.Err() == nil {
		cmd, err := w.post(ctx, client, bulk, "poll", frame{})
		processCheck(t, err)
		if cmd.Token == "" {
			continue
		}
		if mode == "legacy" && len(cmd.Data) > blockSize {
			t.Fatal("oversized write sent without negotiation")
		}
		reply := w.apply(ctx, bulk, cmd)
		if mode == "legacy" {
			reply.WriteMax = 0 // 1 MiB peer omits the write_max field
		}
		if reply.Code != "" {
			t.Fatalf("%s failed: %s", cmd.Op, reply.Code)
		}
		if cmd.Op == mode {
			processCheck(t, os.WriteFile(filepath.Join(dir, "held-"+mode), nil, 0600))
			<-ctx.Done()
			t.Fatal("parent did not interrupt the worker")
		}
		reply.Token = cmd.Token
		_, err = w.post(ctx, client, bulk, "reply", reply)
		processCheck(t, err)
	}
}

func startChild(t *testing.T, dir, mode string) func() {
	t.Helper()
	cmd := exec.CommandContext(t.Context(), os.Args[0], "-test.run=^TestVaultChild$", "-test.count=1")
	cmd.Env = append(os.Environ(), "AKKOORD_TEST_VAULT_DIR="+dir, "AKKOORD_TEST_VAULT_MODE="+mode)
	cmd.Stdout, cmd.Stderr = os.Stderr, os.Stderr
	processCheck(t, cmd.Start())
	stop := func() {
		if cmd.ProcessState != nil {
			return
		}
		if err := cmd.Process.Kill(); err != nil {
			t.Errorf("worker exited prematurely: %v", err)
		}
		_ = cmd.Wait()
	}
	t.Cleanup(stop)
	return stop
}

// Run only this fixture with go test -p 1 ./internal/vaultlink -run '^TestVaultProcesses$'.
func TestVaultProcesses(t *testing.T) {
	t.Setenv("AKKOORD_WORKER_VERSION", "v2026.01.01")
	ctx, cancel := context.WithTimeout(t.Context(), 50*time.Second)
	defer cancel()
	hs := newHubServer(t)
	workerDir := t.TempDir()
	processCheck(t, os.WriteFile(filepath.Join(workerDir, "server.pem"), pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: hs.ts.Certificate().Raw}), 0600))
	processCheck(t, os.WriteFile(filepath.Join(workerDir, "base"), []byte(hs.ts.URL), 0600))
	root := filepath.Join(workerDir, "fixture")
	processCheck(t, os.Mkdir(root, 0700))
	const budget = 8 << 20
	start := func() *Hub { return hs.restart(t) }
	h := hs.hub.Load()
	healthy := func() bool { return h.Status().Healthy }
	call := func(f frame) frame {
		t.Helper()
		v, err := h.call(ctx, bulk, f)
		processCheck(t, err)
		return v
	}
	// The command remains outstanding until either a new worker boot or
	// server shutdown invalidates it. No sleep races against a fast fsync.
	lost := func(f frame) <-chan error {
		t.Helper()
		done := make(chan error, 1)
		go func(h *Hub) {
			_, err := h.call(ctx, bulk, f)
			done <- err
		}(h)
		processWait(t, "durable "+f.Op, func() bool {
			_, err := os.Stat(filepath.Join(workerDir, "held-"+f.Op))
			return err == nil
		})
		return done
	}
	expectOutage := func(err error) {
		t.Helper()
		if !errors.Is(err, recstore.ErrUnavailable) {
			t.Fatalf("expected temporary unavailability, got %v", err)
		}
	}
	pattern := []byte("synthetic-vault")
	data := bytes.Repeat(pattern, blockSize/len(pattern)+32)
	key := rand.Text()
	f := frame{Key: key, Op: "begin", Size: int64(len(data)), Digest: fmt.Sprintf("%x", sha256.Sum256(data))}
	stop := startChild(t, workerDir, "write")
	processWait(t, "first connection", healthy)
	if v := call(f); v.Offset != 0 || v.WriteMax != writeSize {
		t.Fatal("unexpected initial offset", v.Offset)
	}
	disconnected := lost(frame{Op: "write", Key: key, Data: data[:blockSize]})
	stop()
	stop = startChild(t, workerDir, "commit")
	expectOutage(<-disconnected)
	if v := call(f); v.Offset != blockSize {
		t.Fatal("worker lost durable prefix", v.Offset)
	}
	if v := call(frame{Op: "write", Key: key, Offset: blockSize, Data: data[blockSize:]}); v.Offset != f.Size {
		t.Fatal("wrong resumed offset", v.Offset)
	}
	f.Op = "commit"
	disconnected = lost(f)
	h.Close()
	expectOutage(<-disconnected)
	stop()

	// Both processes restart. The worker must recognize the installed object
	// without asking for more input, even though no commit receipt arrived.
	h = start()
	stop = startChild(t, workerDir, "run")
	processWait(t, "both processes back online", healthy)
	if h.Status().Version != "v2026.01.01" {
		t.Fatal("missing authenticated storage worker release")
	}
	processCheck(t, h.Put(ctx, key, bytes.NewReader(nil), f.Size, f.Digest))
	src, err := h.Get(ctx, key)
	processCheck(t, err)
	_, err = src.Seek(blockSize-9, io.SeekStart)
	processCheck(t, err)
	got, err := io.ReadAll(src)
	processCheck(t, err)
	processCheck(t, src.Close())
	if !bytes.Equal(got, data[blockSize-9:]) {
		t.Fatal("resumed range differs")
	}
	if err := h.Put(ctx, key, bytes.NewReader(data), f.Size, strings.Repeat("0", 64)); !errors.Is(err, ErrIntegrity) {
		t.Fatal("changed digest accepted", err)
	}
	expectOutage(h.Put(ctx, rand.Text(), bytes.NewReader(nil), budget, f.Digest))
	if _, err := h.Stat(ctx, "../"+key); !errors.Is(err, os.ErrInvalid) {
		t.Fatal("accepted a path", err)
	}

	// Simulate a missing pool marker. The missing storage must not look like
	// a missing object, even before the next periodic heartbeat.
	marker := filepath.Join(root, ".akkoord-vault")
	processCheck(t, os.Rename(marker, marker+".away"))
	_, err = h.Stat(ctx, key)
	expectOutage(err)
	stop()
	stop = startChild(t, workerDir, "run")
	processWait(t, "connected worker reporting unavailable mount", func() bool {
		s := h.Status()
		return s.Connected && !s.Healthy
	})
	expectOutage(h.Delete(ctx, key))
	h.Close()
	processCheck(t, os.Rename(marker+".away", marker))
	h = start() // this time the worker is already running and must reconnect
	processWait(t, "worker redial after server restart", healthy)

	// A pending deletion is retried only after the new boot's inventory.
	expectOutage(h.Delete(ctx, key))
	inventory := make(chan []string, 1)
	go h.Reconcile(ctx, func(_ context.Context, keys []string) (int, int, error) {
		select {
		case inventory <- keys:
		default:
		}
		return 0, 0, nil
	})
	processWait(t, "current inventory", func() bool { return h.Status().Ready })
	if keys := <-inventory; !slices.Equal(keys, []string{key}) {
		t.Fatalf("unexpected objects: %v", keys)
	}
	processCheck(t, h.Delete(ctx, key))
	processCheck(t, h.Delete(ctx, key))
	if _, err := h.Stat(ctx, key); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("deleted object returned", err)
	}
	// Exceed the legacy write limit and cross the new frame boundary.
	large := bytes.Repeat(pattern, writeSize/len(pattern)+1)
	fresh := rand.Text()
	processCheck(t, h.Put(ctx, fresh, bytes.NewReader(large), int64(len(large)), fmt.Sprintf("%x", sha256.Sum256(large))))
	stream, e := h.Get(ctx, fresh)
	processCheck(t, e)
	_, e = stream.Seek(writeSize-1, io.SeekStart)
	processCheck(t, e)
	tail, e := io.ReadAll(stream)
	processCheck(t, e)
	processCheck(t, stream.Close())
	if !bytes.Equal(tail, large[writeSize-1:]) {
		t.Fatal("multi-frame tail differs")
	}
	processCheck(t, h.Delete(ctx, fresh))
	stop()

	// Emulate the old receiver after a new one. The sender must negotiate
	// each transfer independently, including after a worker downgrade.
	h.Close()
	h = start()
	stop = startChild(t, workerDir, "legacy")
	processWait(t, "legacy connection", healthy)
	processCheck(t, h.Put(ctx, rand.Text(), bytes.NewReader(large), int64(len(large)), fmt.Sprintf("%x", sha256.Sum256(large))))
	stop()

	// Another machine's lanes are not this hub's: the target must match.
	w := worker{link: Link{Base: hs.ts.URL, Target: "m_someoneelse", Client: hs.link().Client}, boot: rand.Text()}
	if _, err := w.post(ctx, hs.ts.Client(), "status", "status", frame{}); err == nil {
		t.Fatal("a status frame for another target was accepted")
	}
	// A closed hub (the machine lost its duty or was revoked) refuses all.
	h.Close()
	w.link.Target = testTarget
	if _, err := w.post(ctx, hs.ts.Client(), "status", "status", frame{}); err == nil || h.Status().Connected {
		t.Fatal("closed hub accepted a worker")
	}
}

const testVault = "0123456789abcdef0123456789abcdef"

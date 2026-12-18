package main

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/vaultlink"
)

// The worker never links the app's database, store or HTTP server, also now
// that it carries the catalogue.
func TestWorkerDependencies(t *testing.T) {
	cmd := exec.Command(filepath.Join(runtime.GOROOT(), "bin", "go"), "list", "-deps", ".")
	cmd.Env = append(os.Environ(), "CGO_ENABLED=0")
	out, err := cmd.Output()
	if err != nil {
		t.Fatal(err)
	}
	deps := strings.Fields(string(out))
	for _, banned := range []string{"store", "server", "db", "webauthn"} {
		if slices.Contains(deps, "github.com/stronk-dev/akkoord/internal/"+banned) {
			t.Fatal("storage worker links", banned)
		}
	}
	if !slices.Contains(deps, "github.com/stronk-dev/akkoord/internal/catalogue") {
		t.Fatal("catalogue missing from the worker")
	}
}

// The catalogue is the host's own opt-in: its directory sits outside the
// object root, with a budget of its own.
func TestCatalogueOptIn(t *testing.T) {
	dir := t.TempDir()
	write := func(extra map[string]any) error {
		c := map[string]any{"id": "0123456789abcdef0123456789abcdef", "server": "127.0.0.1:9", "root": "/srv/objects", "budget_mib": 8}
		for k, v := range extra {
			c[k] = v
		}
		b, _ := json.Marshal(c)
		if err := os.WriteFile(filepath.Join(dir, "config.json"), b, 0600); err != nil {
			t.Fatal(err)
		}
		_, err := vaultlink.ReadWorker(dir)
		return err
	}
	if err := write(nil); err != nil {
		t.Fatal("objects-only worker", err)
	}
	if err := write(map[string]any{"catalogue_dir": "/srv/catalogue"}); err != nil {
		t.Fatal("catalogue opt-in", err)
	}
	c, _ := vaultlink.ReadWorker(dir)
	if c.CatalogueBudgetMiB != vaultlink.DefaultCatalogueBudgetMiB {
		t.Fatal("default catalogue budget", c.CatalogueBudgetMiB)
	}
	for _, bad := range []map[string]any{
		{"catalogue_dir": "/srv/objects/catalogue"},
		{"catalogue_dir": "/srv"},
		{"catalogue_dir": "relative"},
		{"catalogue_budget_mib": 2048},
		{"catalogue_dir": "/srv/catalogue", "catalogue_budget_mib": 10},
	} {
		if err := write(bad); err == nil {
			t.Fatal("accepted", bad)
		}
	}
}
